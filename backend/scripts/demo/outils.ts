import http from 'http';
import bcrypt from 'bcryptjs';
import prisma from '../../src/lib/prisma';
import app from '../../src/app';
import { viderCacheDroits } from '../../src/lib/rbac';

/**
 * Aides du jeu de données de démonstration. L'application est démarrée dans ce processus (sans écouter de port
 * public) et le scénario passe par ses vraies routes : comptabilité, échéanciers, droits, notifications et
 * journal d'audit sont donc produits par le code métier lui-même, pas recopiés dans la base.
 */

export const MDP_DEMO = 'Demo2026!';
let server: http.Server;
export let base = '';

export async function demarrer() {
  await new Promise<void>((r) => { server = http.createServer(app).listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
}

export async function arreter() {
  await new Promise<void>((r) => server.close(() => r()));
  await prisma.$disconnect();
}

export interface Reponse { statut: number; corps: any }

export async function api(token: string | null, methode: string, chemin: string, corps?: unknown): Promise<Reponse> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (corps instanceof FormData) body = corps;
  else if (corps !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(corps); }
  const r = await fetch(`${base}${chemin}`, { method: methode, headers, body });
  const type = r.headers.get('content-type') ?? '';
  return { statut: r.status, corps: type.includes('application/json') ? await r.json() : null };
}

/** Appel dont l'échec arrête le scénario : un jeu de démonstration incomplet ne doit pas passer inaperçu. */
export async function ok(token: string | null, methode: string, chemin: string, corps?: unknown, attendu: number[] = [200, 201]): Promise<any> {
  const r = await api(token, methode, chemin, corps);
  if (!attendu.includes(r.statut)) throw new Error(`${methode} ${chemin} -> ${r.statut} ${JSON.stringify(r.corps)?.slice(0, 400)}`);
  return r.corps?.data;
}

/** Appel tolérant : renvoie null en cas d'échec et le signale, sans interrompre le reste. */
export async function essayer(token: string | null, methode: string, chemin: string, corps?: unknown): Promise<any | null> {
  const r = await api(token, methode, chemin, corps);
  if (r.statut >= 400) { console.log(`    ! ${methode} ${chemin} -> ${r.statut} ${JSON.stringify(r.corps)?.slice(0, 160)}`); return null; }
  return r.corps?.data ?? null;
}

export interface Acteur { id: number; token: string; email: string; agentId?: number; nom: string }

export async function utilisateur(o: {
  prenom: string; nom: string; email: string; roleHistorique: 'admin' | 'manager' | 'backoffice' | 'agent'; codesRoles: string[];
  agenceId: number; equipeId?: number | null; fonction: string; agent?: { matricule: string; type: 'commercial' | 'collecteur' | 'recouvrement' | 'mixte'; secteur?: string; lat: number; lng: number };
}): Promise<Acteur> {
  const hash = await bcrypt.hash(MDP_DEMO, 10);
  const u = await prisma.utilisateur.upsert({
    where: { email: o.email },
    create: { nom: o.nom, prenom: o.prenom, email: o.email, password: hash, role: o.roleHistorique, fonction: o.fonction, agenceId: o.agenceId, equipeId: o.equipeId ?? null, actif: true },
    update: { password: hash, role: o.roleHistorique, fonction: o.fonction, agenceId: o.agenceId, equipeId: o.equipeId ?? null, actif: true, tentativesEchouees: 0, bloqueJusquA: null, mfaActif: false, mfaSecret: null },
  });
  await prisma.utilisateurRole.deleteMany({ where: { utilisateurId: u.id } });
  const roles = await prisma.role.findMany({ where: { code: { in: o.codesRoles } } });
  await prisma.utilisateurRole.createMany({ data: roles.map((r) => ({ utilisateurId: u.id, roleId: r.id })) });
  viderCacheDroits(u.id);
  let agentId: number | undefined;
  if (o.agent) {
    const a = await prisma.agent.upsert({
      where: { utilisateurId: u.id },
      create: { utilisateurId: u.id, matricule: o.agent.matricule, type: o.agent.type, secteur: o.agent.secteur ?? null, latitude: o.agent.lat, longitude: o.agent.lng, dernierePositionAt: new Date() },
      update: { matricule: o.agent.matricule, type: o.agent.type, secteur: o.agent.secteur ?? null, latitude: o.agent.lat, longitude: o.agent.lng, dernierePositionAt: new Date() },
    });
    agentId = a.id;
  }
  const r = await api(null, 'POST', '/auth/login', { identifiant: o.email, password: MDP_DEMO });
  if (r.statut !== 200) throw new Error(`Connexion de ${o.email} impossible : ${JSON.stringify(r.corps)}`);
  return { id: u.id, token: r.corps.data.access_token, email: o.email, agentId, nom: `${o.prenom} ${o.nom}` };
}

/** Générateur pseudo-aléatoire déterministe : le jeu de données est identique à chaque exécution. */
export function aleatoire(graine: number) {
  let a = graine >>> 0;
  const suivant = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    suivant,
    entre: (min: number, max: number) => min + suivant() * (max - min),
    entier: (min: number, max: number) => Math.floor(min + suivant() * (max - min + 1)),
    choix: <T,>(l: readonly T[]) => l[Math.floor(suivant() * l.length)],
  };
}

export const jourIso = (decalageJours = 0) => new Date(Date.now() + decalageJours * 86_400_000).toISOString().slice(0, 10);
export const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** PNG 640 x 400 sans dépendance : image de pièce d'identité fictive pour les justificatifs. */
export function pngFictif(): Buffer {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const zlib = require('zlib') as typeof import('zlib');
  const W = 320, H = 200;
  const lignes: Buffer[] = [];
  for (let y = 0; y < H; y++) {
    const r = Buffer.alloc(1 + W * 3);
    for (let x = 0; x < W; x++) {
      const bord = x < 5 || x >= W - 5 || y < 5 || y >= H - 5;
      const bandeau = y > 30 && y < 55;
      const [R, G, B] = bord ? [20, 60, 30] : bandeau ? [190, 150, 20] : [238, 242, 232];
      r[1 + x * 3] = R; r[2 + x * 3] = G; r[3 + x * 3] = B;
    }
    lignes.push(r);
  }
  const crc = (buf: Buffer) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const bloc = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloc('IHDR', ihdr), bloc('IDAT', zlib.deflateSync(Buffer.concat(lignes))), bloc('IEND', Buffer.alloc(0))]);
}

export function fichier(nom: string, contenu: Buffer, type: string): Blob & { name?: string } {
  const b = new Blob([contenu], { type });
  return Object.assign(b, { name: nom });
}
