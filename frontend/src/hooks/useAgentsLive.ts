'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { agentService } from '@/services/agentService';
import { TOKEN_KEYS } from '@/constants';

/** Agent géolocalisé tel qu'affiché sur l'écran Terrain. */
export type TerrainAgent = {
  id: string;
  lat: number;
  lng: number;
  initials: string;
  nom: string;
  matricule: string;
  secteur: string;
  equipe: string;
  agenceId: string;
  online: boolean;
  minutesAgo: number | null;
  dernierePositionAt: string | null;
};

/** Trajet du jour de l'agent sélectionné, tracé par-dessus la carte. */
export type TrajetPoint = { latitude: number; longitude: number; releve_at: string };

/** Itinéraire complet d'un agent, pour l'affichage multi-agents. */
export type TrajetAgent = { agent_id: number; nom: string; matricule: string; couleur: string; points: TrajetPoint[] };

/** Seuil de repli tant que le serveur n'a pas donné le sien (`meta.seuil_actif_min`). */
const SEUIL_DEFAUT_MIN = 60;

/**
 * Payload émis par le backend sur `agent:position` (agents.service.ts).
 * Il est en snake_case, comme la réponse de `/agents/terrain`.
 */
interface PositionEvent {
  agent_id: number;
  latitude: number;
  longitude: number;
  derniere_position_at: string;
  en_ligne: boolean;
}

export type SocketState = 'connecting' | 'live' | 'offline';

function minutesSince(iso: string | null): number | null {
  if (!iso) return null;
  const diff = Date.now() - new Date(iso).getTime();
  return Number.isFinite(diff) ? Math.round(diff / 60000) : null;
}

/**
 * Source unique des positions d'agents : chargement REST initial (`/agents/terrain`, déjà limité au
 * périmètre de l'utilisateur et portant `en_ligne` calculé avec le seuil unique du serveur), puis mise à
 * jour au fil de l'eau via WebSocket dès que le mobile transmet une position.
 *
 * Le serveur exige un jeton dans la requête de connexion et rattache lui-même le client aux salles de son
 * périmètre (server.ts) : émettre un événement `join` ne sert à rien, et se connecter sans jeton fait
 * déconnecter aussitôt.
 */
export function useAgentsLive() {
  const [agents, setAgents] = useState<TerrainAgent[]>([]);
  const [seuilMin, setSeuilMin] = useState(SEUIL_DEFAUT_MIN);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Calculé au rendu : sans jeton la connexion est vouée à l'échec, autant partir de l'état « hors flux ».
  const [socketState, setSocketState] = useState<SocketState>(() =>
    typeof window !== 'undefined' && localStorage.getItem(TOKEN_KEYS.access) ? 'connecting' : 'offline',
  );
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  /** Positions reçues avant que la liste REST n'arrive, rejouées ensuite. */
  const pending = useRef<Map<string, PositionEvent>>(new Map());
  const socketRef = useRef<Socket | null>(null);
  const seuilRef = useRef(SEUIL_DEFAUT_MIN);
  useEffect(() => { seuilRef.current = seuilMin; }, [seuilMin]);

  const appliquer = (a: TerrainAgent, e: PositionEvent): TerrainAgent => {
    const ago = minutesSince(e.derniere_position_at) ?? 0;
    return { ...a, lat: Number(e.latitude), lng: Number(e.longitude), dernierePositionAt: e.derniere_position_at, minutesAgo: ago, online: e.en_ligne ?? ago < seuilRef.current };
  };

  const applyEvent = useCallback((payload: PositionEvent) => {
    const id = String(payload.agent_id);
    setLastEventAt(new Date().toISOString());
    setAgents((prev) => {
      const index = prev.findIndex((a) => a.id === id);
      if (index === -1) {
        // Agent encore inconnu de la liste : on garde l'événement pour le prochain rafraîchissement.
        pending.current.set(id, payload);
        return prev;
      }
      const next = [...prev];
      next[index] = appliquer(next[index], payload);
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const { data, meta } = await agentService.getTerrainAgents();
      if (meta.seuil_actif_min) setSeuilMin(meta.seuil_actif_min);
      const mapped = data
        .filter((r) => r.latitude !== null && r.longitude !== null)
        .map<TerrainAgent>((r) => ({
          id: String(r.id), lat: Number(r.latitude), lng: Number(r.longitude), initials: (r.initiales || '??').toUpperCase(), nom: r.nom || r.matricule,
          matricule: r.matricule, secteur: r.secteur ?? '', equipe: r.equipe ?? '', agenceId: r.agence_id ? String(r.agence_id) : '',
          online: r.en_ligne, minutesAgo: r.minutes_depuis_position, dernierePositionAt: r.derniere_position_at,
        }));
      // On rejoue les positions arrivées pendant le chargement.
      setAgents(mapped.map((a) => { const q = pending.current.get(a.id); if (!q) return a; pending.current.delete(a.id); return appliquer(a, q); }));
    } catch {
      setError('Impossible de charger les positions des agents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Le statut « en ligne » vieillit entre deux événements : on le recalcule chaque minute avec le seuil du serveur.
  useEffect(() => {
    const t = setInterval(() => setAgents((prev) => prev.map((a) => { const ago = minutesSince(a.dernierePositionAt); return { ...a, minutesAgo: ago, online: ago !== null && ago < seuilRef.current }; })), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_WS_URL ?? 'http://localhost:4000';
    // Sans jeton le serveur ferme la connexion : inutile de la tenter.
    if (typeof window === 'undefined' || !localStorage.getItem(TOKEN_KEYS.access)) return;

    const socket: Socket = io(url, {
      transports: ['websocket'],
      // Fonction et non valeur : socket.io la rappelle à chaque tentative de reconnexion. Le jeton d'accès
      // ne vit que 15 minutes ; figé à la connexion, il condamnait toute reconnexion ultérieure.
      auth: (cb) => cb({ token: localStorage.getItem(TOKEN_KEYS.access) }),
      reconnection: true,
      reconnectionDelay: 2000,
      reconnectionAttempts: Infinity,
    });

    socketRef.current = socket;
    // `connect` arrive avant que le serveur n'ait validé le jeton : on attend sa confirmation pour annoncer le temps réel.
    socket.on('session:ready', () => setSocketState('live'));
    socket.on('connect', () => setSocketState('connecting'));
    socket.on('disconnect', () => setSocketState('offline'));
    socket.on('agent:position', applyEvent);

    // Un refus par l'intergiciel d'authentification (jeton expiré) laisse `socket.active` à false :
    // socket.io ne rejoue alors rien de lui-même. On relance à la main, le rappel `auth` fournira le jeton renouvelé.
    let relance: ReturnType<typeof setTimeout> | null = null;
    socket.on('connect_error', () => {
      setSocketState('offline');
      if (socket.active) return;
      relance = setTimeout(() => socket.connect(), 3000);
    });

    return () => {
      if (relance) clearTimeout(relance);
      socket.off('agent:position', applyEvent);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [applyEvent]);

  /**
   * Demande au téléphone d'un agent sa position immédiate. Le serveur répond aussitôt pour dire si un
   * téléphone est joignable ; la position elle-même arrive ensuite par l'événement `agent:position`.
   */
  const requestPosition = useCallback((agentId: string): Promise<boolean> => {
    const socket = socketRef.current;
    if (!socket?.connected) return Promise.resolve(false);
    const live = socket;
    return new Promise((resolve) => {
      const onAck = (payload: { agent_id: number; joignable: boolean }) => {
        if (String(payload.agent_id) !== agentId) return;
        clearTimeout(timer);
        live.off('agent:position:requested', onAck);
        resolve(Boolean(payload.joignable));
      };
      const timer = setTimeout(() => { live.off('agent:position:requested', onAck); resolve(false); }, 5000);
      live.on('agent:position:requested', onAck);
      live.emit('agent:position:request', { agent_id: Number(agentId) });
    });
  }, []);

  const stats = useMemo(() => {
    const online = agents.filter((a) => a.online).length;
    return { total: agents.length, online, offline: agents.length - online };
  }, [agents]);

  return { agents, stats, seuilMin, loading, error, socketState, lastEventAt, reload: load, requestPosition };
}
