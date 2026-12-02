import { createServer } from 'http';
import { Server as SocketServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import app from './app';
import { env } from './config/env';
import prisma from './lib/prisma';
import { agenceRoom, setIO, terrainGlobalRoom, userRoom } from './lib/socket';
import { profilUtilisateur, synchroniserReferentiel } from './lib/rbac';
import { portee, Portee } from './lib/portee';
import { synchroniserPlanComptable } from './lib/compta';
import { synchroniserDeclencheurs } from './lib/notifier';
import { rattraperDonnees } from './lib/montants';
import { rattraperLocalisations } from './modules/localisation/localisation.service';
import { rattraperImputations } from './modules/credit/credit.service';
import { demarrerPlanificateur } from './lib/planificateur';
import { AuthJwtPayload } from './middleware/auth';

const httpServer = createServer(app);

const io = new SocketServer(httpServer, {
  cors: { origin: env.isDev ? '*' : env.CORS_ORIGINS, credentials: true },
});
setIO(io);

/** Salles des postes de supervision : par agence, ou tout le reseau pour une portee globale (lib/socket.ts). */
const TERRAIN_GLOBAL = terrainGlobalRoom();

/** Salle propre a un agent, permettant de lui adresser une demande de position. */
const agentRoom = (agentId: number) => `agent:${agentId}`;

/** Verifie la forme du jeton plutot que de forcer le type a l'aveugle. */
function isAuthPayload(value: unknown): value is AuthJwtPayload {
  const p = value as Partial<AuthJwtPayload> | null;
  return (
    typeof p === 'object' &&
    p !== null &&
    typeof p.sub === 'number' &&
    typeof p.email === 'string' &&
    typeof p.role === 'string'
  );
}

function verify(token?: string): AuthJwtPayload | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    return isAuthPayload(payload) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Authentification en intergiciel, et non apres coup.
 *
 * Un `socket.disconnect()` cote serveur produit la raison « io server
 * disconnect », pour laquelle socket.io ne retente jamais : un jeton expire
 * condamnait donc la session jusqu'au rechargement de la page. Un refus ici
 * remonte en `connect_error`, que le client rejoue automatiquement, en
 * redemandant un jeton frais grace au rappel `auth`.
 */
io.use((socket, next) => {
  // `auth` est reevalue a chaque tentative de reconnexion, contrairement a
  // `query`, conserve en repli pour les clients plus anciens.
  const jeton =
    (socket.handshake.auth?.token as string | undefined) ??
    (socket.handshake.query.token as string | undefined);

  const user = verify(jeton);
  if (!user) return next(new Error('Jeton invalide ou expire'));

  socket.data.user = user;
  return next();
});

io.on('connection', async (socket: Socket) => {
  const user = socket.data.user as AuthJwtPayload;

  // Le jeton prouve l'identite ; le compte et son perimetre sont relus en base, comme pour l'API.
  const profil = await profilUtilisateur(user.sub).catch(() => null);
  if (!profil || !profil.actif) { socket.emit('session:refused', { motif: 'Compte suspendu' }); socket.disconnect(true); return; }
  const p = await portee({ ...user, role: profil.role, agenceId: profil.agenceId, equipeId: profil.equipeId }).catch(() => null);
  if (!p) { socket.disconnect(true); return; }
  socket.data.portee = p;

  // Confirmation explicite : cote client, l'evenement `connect` est emis avant
  // que le serveur n'ait pu refuser le jeton. Sans cet accuse, l'interface
  // affichait « temps reel » sur une session en fait rejetee.
  socket.emit('session:ready', { role: profil.role, niveau: p.niveau });

  // Salle personnelle : permet de couper les sessions d'un compte suspendu.
  socket.join(userRoom(user.sub));

  // Un telephone d'agent annonce la fiche a laquelle il correspond, afin de pouvoir
  // recevoir une demande de position immediate ; seule sa propre fiche est acceptee.
  const agentAnnonce = Number(socket.handshake.auth?.agent_id ?? socket.handshake.query.agent_id);
  if (Number.isFinite(agentAnnonce) && p.agentId === agentAnnonce) socket.join(agentRoom(agentAnnonce));

  // Postes de supervision : les positions circulent par agence, le reseau entier pour une portee globale.
  if (p.niveau === 'global') socket.join(TERRAIN_GLOBAL);
  else if (p.niveau !== 'propre' && p.agenceId) socket.join(agenceRoom(p.agenceId));

  /**
   * Le back-office demande la position instantanee d'un agent.
   * Le serveur ne fait que relayer : c'est le telephone qui repond, en
   * appelant `PATCH /agents/:id/position` comme lors d'un releve ordinaire.
   */
  socket.on('agent:position:request', (payload: { agent_id?: number }) => {
    if ((socket.data.portee as Portee | undefined)?.niveau === 'propre') return;
    const agentId = Number(payload?.agent_id);
    if (!Number.isFinite(agentId)) return;

    const room = io.sockets.adapter.rooms.get(agentRoom(agentId));
    const joignable = Boolean(room && room.size > 0);

    if (joignable) io.to(agentRoom(agentId)).emit('position:request');

    // Reponse immediate au demandeur : sans cela l'interface attendrait
    // indefiniment une position qu'aucun telephone connecte ne peut fournir.
    socket.emit('agent:position:requested', { agent_id: agentId, joignable });
  });
});

async function start() {
  await prisma.$connect();
  // Un échec ici ne doit pas empêcher le démarrage : les anciens rôles restent
  // fonctionnels grâce au repli sur la matrice du code.
  await synchroniserReferentiel().catch((err) => console.error('[rbac] synchronisation du référentiel impossible :', err));
  // Amorçage idempotent des données de référence ; un échec est signalé sans empêcher le démarrage.
  await synchroniserPlanComptable().catch((err) => console.error('[compta] plan comptable :', err));
  await synchroniserDeclencheurs().catch((err) => console.error('[notifications] déclencheurs :', err));
  await rattraperDonnees().then((r) => { if (r.revenus || r.zones || r.telephones) console.log(`[rattrapage] ${r.revenus} revenu(s) converti(s), ${r.zones} rattachement(s) de zone, ${r.telephones} téléphone(s) normalisé(s)`); }).catch((err) => console.error('[rattrapage]', err));
  await rattraperLocalisations().then((n) => { if (n) console.log(`[rattrapage] ${n} localisation(s) reprise(s) des colonnes historiques`); }).catch((err) => console.error('[rattrapage localisations]', err));
  await rattraperImputations().then((n) => { if (n) console.log(`[rattrapage] ${n} imputation(s) reconstituée(s) sur les remboursements anciens`); }).catch((err) => console.error('[rattrapage imputations]', err));
  httpServer.listen(env.PORT, () => {
    console.log(`[cecaw] Backend running on port ${env.PORT} (${env.NODE_ENV})`);
    demarrerPlanificateur();
  });
}

start().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
