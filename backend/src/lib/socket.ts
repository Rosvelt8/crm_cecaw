import { Server as SocketServer } from 'socket.io';

let _io: SocketServer | null = null;

export function setIO(io: SocketServer) {
  _io = io;
}

export function getIO() {
  return _io;
}

/** Salle personnelle d'un compte : sert à couper ses sessions temps réel. */
export const userRoom = (utilisateurId: number) => `user:${utilisateurId}`;

/** Postes de supervision d'une agence : reçoivent les positions de ses agents. */
export const agenceRoom = (agenceId: number) => `agence:${agenceId}`;

/** Postes à portée globale : reçoivent les positions de tout le réseau. */
export const terrainGlobalRoom = () => 'terrain:global';

/** Diffuse un événement terrain à l'agence concernée et aux postes à portée globale. */
export function emettreTerrain(agenceId: number | null | undefined, evenement: string, donnees: unknown) {
  const io = _io;
  if (!io) return;
  const cibles = [terrainGlobalRoom(), ...(agenceId ? [agenceRoom(agenceId)] : [])];
  io.to(cibles).emit(evenement, donnees);
}
