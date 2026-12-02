import { create } from 'zustand';
import * as authApi from '../api/auth';
import { setSessionLostHandler } from '../api/client';
import { findMyAgent, mesDroits } from '../api/agents';
import { DROITS_MOBILE, DEFAULT_LOCK_DELAY_MIN, MAX_PIN_ATTEMPTS } from '../config';
import { definePin, hasPin, verifyPin, bumpAttempts, resetAttempts, getAttempts } from '../lib/pin';
import { getItem, getJson, setItem, setJson, setSecure, wipeAll } from '../lib/storage';
import { resumeTracking, stopTracking } from '../tracking';
import { connectLiveLink, disconnectLiveLink } from '../tracking/liveLink';
import type { Agent, User } from '../types';

/**
 * Etapes possibles de la session :
 *  loading   - on relit le disque au demarrage
 *  signedOut - aucun jeton, ecran email / mot de passe
 *  pinSetup  - authentifie mais aucun code PIN defini
 *  locked    - authentifie, code PIN exige (demarrage a froid ou inactivite)
 *  ready     - acces complet
 */
export type SessionStatus = 'loading' | 'signedOut' | 'pinSetup' | 'locked' | 'ready';

interface SessionState {
  status: SessionStatus;
  user: User | null;
  agent: Agent | null;
  /** Droits `domaine:VERBE` calcules par le serveur ; pilotent les onglets et actions affiches. */
  droits: string[];
  can: (...codes: string[]) => boolean;
  /** Delai d'inactivite avant verrouillage, en minutes. */
  lockDelayMin: number;
  /** Essais de code PIN restants avant purge des donnees locales. */
  attemptsLeft: number;
  error: string | null;
  /** Jeton de la seconde etape quand le compte exige un code MFA. */
  mfaToken: string | null;

  bootstrap: () => Promise<void>;
  signIn: (identifiant: string, password: string) => Promise<void>;
  submitMfa: (code: string) => Promise<void>;
  cancelMfa: () => void;
  configurePin: (pin: string, lockDelayMin: number) => Promise<void>;
  setLockDelay: (minutes: number) => Promise<void>;
  unlock: (pin: string) => Promise<boolean>;
  lock: () => void;
  signOut: () => Promise<void>;
  clearError: () => void;
}

/** Purge locale complete : jetons, code PIN, identite, files d'attente, tracking. */
async function purge() {
  disconnectLiveLink();
  await stopTracking().catch(() => undefined);
  await wipeAll();
}

type Setter = (partial: Partial<SessionState>) => void;

/**
 * Ouvre les canaux qui exposent la position et les donnees de l'agent. Appele seulement
 * une fois le telephone deverrouille : un appareil verrouille ne transmet rien de lui-meme.
 */
function demarrerCanaux(agent: Agent | null) {
  if (!agent?.id) return;
  connectLiveLink(agent.id).catch(() => undefined);
  resumeTracking(agent.id).catch(() => undefined);
}

/** Fin de connexion commune (mot de passe seul ou apres la verification MFA). */
async function finishLogin(result: authApi.LoginResult, set: Setter) {
  await setSecure('access', result.accessToken);
  await setSecure('refresh', result.refreshToken);

  // L'application est reservee au travail de terrain : le serveur calcule les droits
  // reels du compte (roles R01..R17), quel que soit son role historique.
  let droits: string[] = [];
  try {
    droits = (await mesDroits()).droits;
  } catch {
    droits = [];
  }
  if (!DROITS_MOBILE.some((d) => droits.includes(d))) {
    await wipeAll();
    set({
      error:
        "Ce compte n'a aucun droit de terrain (collecte, recouvrement, tournees). Utilisez le back-office.",
    });
    return;
  }
  await setJson('user', result.user);
  await setJson('droits', droits);

  // La fiche agent porte l'identifiant attendu par les endpoints position
  // et transaction ; sans elle, ni tracking ni collecte ne sont possibles.
  let agent: Agent | null = null;
  try {
    agent = await findMyAgent();
  } catch {
    agent = null;
  }
  if (agent) await setJson('agentProfile', agent);

  const status: SessionStatus = (await hasPin()) ? 'ready' : 'pinSetup';
  if (status === 'ready') demarrerCanaux(agent);

  set({
    mfaToken: null,
    user: result.user,
    agent,
    droits,
    error: agent
      ? null
      : "Aucune fiche agent n'est rattachee a ce compte. Contactez votre superviseur.",
    status,
  });
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'loading',
  user: null,
  agent: null,
  droits: [],
  can: (...codes) => codes.some((c) => get().droits.includes(c)),
  lockDelayMin: DEFAULT_LOCK_DELAY_MIN,
  attemptsLeft: MAX_PIN_ATTEMPTS,
  error: null,
  mfaToken: null,

  bootstrap: async () => {
    // Une session perdue en cours de route (refresh refuse) ramene a la connexion.
    setSessionLostHandler(() => set({ status: 'signedOut', user: null, agent: null }));

    const [user, agent, droits, delay, attempts, pinSet] = await Promise.all([
      getJson<User>('user'),
      getJson<Agent>('agentProfile'),
      getJson<string[]>('droits'),
      getItem('lockDelay'),
      getAttempts(),
      hasPin(),
    ]);

    const lockDelayMin = delay ? Number(delay) || DEFAULT_LOCK_DELAY_MIN : DEFAULT_LOCK_DELAY_MIN;
    const attemptsLeft = Math.max(0, MAX_PIN_ATTEMPTS - attempts);

    if (!user) {
      set({ status: 'signedOut', lockDelayMin, attemptsLeft });
      return;
    }

    // Les canaux temps reel ne s'ouvrent qu'apres le deverrouillage (voir `unlock`) :
    // un telephone verrouille ne transmet rien de lui-meme. Le service de fond, lui,
    // survit a la fermeture de l'application et n'est pas concerne.
    const pinSetReel = pinSet;
    if (!pinSetReel) demarrerCanaux(agent ?? null);

    set({
      user,
      agent: agent ?? null,
      droits: droits ?? [],
      lockDelayMin,
      attemptsLeft,
      // Demarrage a froid : le code PIN est systematiquement redemande.
      status: pinSet ? 'locked' : 'pinSetup',
    });
  },

  signIn: async (identifiant, password) => {
    set({ error: null });
    try {
      const result = await authApi.login(identifiant.trim(), password);
      if ('mfaRequired' in result) {
        set({ mfaToken: result.mfaToken });
        return;
      }
      await finishLogin(result, set);
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string };
      set({
        error:
          err.message === 'Network Error'
            ? 'Pas de connexion. Verifiez votre reseau.'
            : err.response?.data?.message ?? 'Identifiants incorrects.',
      });
    }
  },

  submitMfa: async (code) => {
    const token = get().mfaToken;
    if (!token) return;
    set({ error: null });
    try {
      const result = await authApi.verifierMfa(token, code.trim());
      await finishLogin(result, set);
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string };
      set({
        error:
          err.message === 'Network Error'
            ? 'Pas de connexion. Verifiez votre reseau.'
            : err.response?.data?.message ?? 'Identifiants incorrects.',
      });
    }
  },

  cancelMfa: () => set({ mfaToken: null, error: null }),

  configurePin: async (pin, lockDelayMin) => {
    await definePin(pin);
    // Copie chiffree cote serveur : permet de retrouver son code apres une
    // reinstallation. Un echec reseau n'empeche pas d'utiliser l'application.
    authApi.enregistrerPinServeur(pin).catch(() => undefined);
    await setItem('lockDelay', String(lockDelayMin));
    demarrerCanaux(get().agent);
    set({ status: 'ready', lockDelayMin, attemptsLeft: MAX_PIN_ATTEMPTS, error: null });
  },

  setLockDelay: async (minutes) => {
    await setItem('lockDelay', String(minutes));
    set({ lockDelayMin: minutes });
  },

  unlock: async (pin) => {
    if (await verifyPin(pin)) {
      await resetAttempts();
      demarrerCanaux(get().agent);
      set({ status: 'ready', attemptsLeft: MAX_PIN_ATTEMPTS, error: null });
      return true;
    }

    const used = await bumpAttempts();
    const left = Math.max(0, MAX_PIN_ATTEMPTS - used);

    // Telephone vole ou perdu : passe le quota, on efface tout sur l'appareil.
    if (left === 0) {
      await purge();
      set({
        status: 'signedOut',
        user: null,
        agent: null,
        attemptsLeft: MAX_PIN_ATTEMPTS,
        error: 'Trop de tentatives. Les donnees locales ont ete effacees.',
      });
      return false;
    }

    set({ attemptsLeft: left, error: `Code incorrect. ${left} essai(s) restant(s).` });
    return false;
  },

  lock: () => {
    if (get().status === 'ready') set({ status: 'locked', error: null });
  },

  signOut: async () => {
    await authApi.logout();
    await purge();
    set({ status: 'signedOut', user: null, agent: null, droits: [], error: null });
  },

  clearError: () => set({ error: null }),
}));
