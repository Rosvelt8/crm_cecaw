import bcrypt from 'bcryptjs';
import prisma from '../../lib/prisma';
import { createLog } from '../../lib/logger';
import { JwtPayload } from '../../middleware/auth';
import { env } from '../../config/env';
import { parsePagination, paginationMeta } from '../../lib/pagination';
import { sendBienvenue, sendResetPassword } from '../../lib/mailer';
import { ErreurMetier, viderCacheDroits } from '../../lib/rbac';
import { getIO } from '../../lib/socket';

/** Coupe les connexions temps réel d'un compte suspendu ou supprimé. */
function deconnecter(utilisateurId: number) {
  try { getIO()?.in(`user:${utilisateurId}`).disconnectSockets(true); } catch { /* socket optionnel */ }
}
import { assertVisible, portee, whereUtilisateurs } from '../../lib/portee';

/**
 * Retire les champs secrets d'une ligne utilisateur avant de la renvoyer : empreintes du mot de
 * passe et du PIN, secret MFA et compteurs de sécurité ne doivent jamais quitter le serveur.
 */
export function sansSecrets<T extends Record<string, unknown>>(u: T) {
  const { password, pinHash, mfaSecret, mfaDernierPas, tentativesEchouees, ...propre } = u as T & Record<string, unknown>;
  void password; void pinHash; void mfaSecret; void mfaDernierPas; void tentativesEchouees;
  return propre as Omit<T, 'password' | 'pinHash' | 'mfaSecret' | 'mfaDernierPas' | 'tentativesEchouees'>;
}

const include = {
  agence: { select: { id: true, nom: true } },
  equipe: { select: { id: true, nom: true } },
  agent: { select: { id: true, matricule: true, secteur: true } },
  // Rôles RBAC (R01-R17) réellement affectés, distincts du rôle historique `role` (repli de
  // permissions). Sans ligne ici, `droitsEffectifs` retombe sur le rôle historique (lib/rbac.ts).
  roles: { where: { role: { actif: true } }, select: { role: { select: { code: true, nom: true } } } },
} as const;

export async function list(actor: JwtPayload, query: Record<string, unknown>) {
  const { skip, take, page, perPage } = parsePagination(query);
  const where: Record<string, unknown> = {};

  const p = await portee(actor);
  Object.assign(where, whereUtilisateurs(p));
  if (query.agence_id && p.niveau === 'global') where.agenceId = parseInt(query.agence_id as string, 10);
  if (query.equipe_id) where.equipeId = parseInt(query.equipe_id as string, 10);
  if (query.role) where.role = query.role;
  if (query.search) {
    where.OR = [
      { nom: { contains: query.search as string, mode: 'insensitive' } },
      { prenom: { contains: query.search as string, mode: 'insensitive' } },
      { email: { contains: query.search as string, mode: 'insensitive' } },
    ];
  }
  if (query.fonction) where.fonction = { contains: query.fonction as string, mode: 'insensitive' };

  const [items, total] = await Promise.all([
    prisma.utilisateur.findMany({ where, include, skip, take, orderBy: { nom: 'asc' } }),
    prisma.utilisateur.count({ where }),
  ]);
  return { items: items.map(sansSecrets), meta: paginationMeta(page, perPage, total) };
}

export async function getOne(id: number, actor?: JwtPayload) {
  if (actor) await assertVisible(actor, 'utilisateur', id);
  return sansSecrets(await prisma.utilisateur.findUniqueOrThrow({ where: { id }, include }));
}

/** Rôle historique dérivé des rôles RBAC, pour les écrans et jetons qui l'affichent encore. */
function roleHistoriqueDepuis(codes: string[]): 'admin' | 'manager' | 'backoffice' | 'agent' {
  if (codes.some((c) => c === 'R01' || c === 'R02')) return 'admin';
  if (codes.some((c) => c === 'R03' || c === 'R04')) return 'manager';
  if (codes.some((c) => c === 'R05' || c === 'R10' || c === 'R11')) return 'agent';
  return 'backoffice';
}

export async function create(data: {
  nom: string; prenom: string; email: string; role?: string; roles: string[];
  fonction?: string; agence_id: number; equipe_id?: number; actif?: boolean;
}, actor: JwtPayload) {
  // Un compte naît toujours avec au moins un rôle du référentiel : plus aucun repli implicite.
  const roles = await prisma.role.findMany({ where: { code: { in: data.roles }, actif: true }, select: { id: true, code: true } });
  const inconnus = data.roles.filter((c) => !roles.some((r) => r.code === c));
  if (data.roles.length === 0 || inconnus.length > 0) throw new ErreurMetier(`Rôles inconnus ou inactifs : ${inconnus.join(', ') || 'aucun rôle fourni'}`, 422);
  const hash = await bcrypt.hash(env.DEFAULT_PASSWORD, 10);
  const u = await prisma.utilisateur.create({
    data: {
      nom: data.nom, prenom: data.prenom, email: data.email,
      password: hash, role: (data.role ?? roleHistoriqueDepuis(data.roles)) as never,
      fonction: data.fonction, agenceId: data.agence_id,
      equipeId: data.equipe_id, actif: data.actif ?? true,
      roles: { create: roles.map((r) => ({ roleId: r.id, assigneParId: actor.sub })) },
    },
    include,
  });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'parametres', action: 'CREATE_UTILISATEUR', entiteType: 'utilisateur', entiteId: u.id, description: `Création de l'utilisateur ${u.prenom} ${u.nom}`, impact: '+1 utilisateur' });
  sendBienvenue({ to: u.email, prenom: u.prenom, nom: u.nom, email: u.email, motDePasse: env.DEFAULT_PASSWORD, role: u.role }).catch(() => {});
  return { user: sansSecrets(u), mot_de_passe_initial: env.DEFAULT_PASSWORD };
}

export async function update(id: number, data: Partial<{
  nom: string; prenom: string; email: string; role: string;
  fonction: string; agence_id: number; equipe_id: number; actif: boolean;
}>, actor: JwtPayload) {
  const p = await assertVisible(actor, 'utilisateur', id);
  const u = await prisma.utilisateur.update({
    where: { id },
    data: {
      ...(data.nom !== undefined && { nom: data.nom }),
      ...(data.prenom !== undefined && { prenom: data.prenom }),
      ...(data.email !== undefined && { email: data.email }),
      ...(data.role !== undefined && p.droits.has('securite:CONFIGURE') && { role: data.role as never }),
      ...(data.fonction !== undefined && { fonction: data.fonction }),
      ...(data.agence_id !== undefined && { agenceId: data.agence_id }),
      ...(data.equipe_id !== undefined && { equipeId: data.equipe_id }),
      ...(data.actif !== undefined && { actif: data.actif }),
    },
    include,
  });
  viderCacheDroits(id);
  if (data.actif === false) deconnecter(id);
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'parametres', action: 'UPDATE_UTILISATEUR', entiteType: 'utilisateur', entiteId: id, description: `Modification de l'utilisateur ${u.prenom} ${u.nom}` });
  return sansSecrets(u);
}

export async function toggle(id: number, actor: JwtPayload) {
  await assertVisible(actor, 'utilisateur', id);
  if (id === actor.sub) throw new ErreurMetier('Vous ne pouvez pas suspendre votre propre compte.', 403);
  const current = await prisma.utilisateur.findUniqueOrThrow({ where: { id } });
  const u = await prisma.utilisateur.update({ where: { id }, data: { actif: !current.actif } });
  // Prise en compte immédiate : cache des droits purgé et sessions temps réel coupées.
  viderCacheDroits(id);
  if (!u.actif) deconnecter(id);
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'parametres', action: 'UPDATE_UTILISATEUR', entiteType: 'utilisateur', entiteId: id, description: `Utilisateur ${u.prenom} ${u.nom} → ${u.actif ? 'activé' : 'suspendu'}` });
  return { id: u.id, actif: u.actif };
}

export async function resetPassword(id: number, actor: JwtPayload) {
  await assertVisible(actor, 'utilisateur', id);
  const hash = await bcrypt.hash(env.DEFAULT_PASSWORD, 10);
  const u = await prisma.utilisateur.update({ where: { id }, data: { password: hash } });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'parametres', action: 'RESET_PASSWORD', entiteType: 'utilisateur', entiteId: id, description: `Réinitialisation du mot de passe de ${u.prenom} ${u.nom}` });
  sendResetPassword({ to: u.email, prenom: u.prenom, nom: u.nom, motDePasse: env.DEFAULT_PASSWORD }).catch(() => {});
  return env.DEFAULT_PASSWORD;
}

export async function changePassword(id: number, newPassword: string, actor: JwtPayload) {
  await assertVisible(actor, 'utilisateur', id);
  const hash = await bcrypt.hash(newPassword, 10);
  const u = await prisma.utilisateur.update({ where: { id }, data: { password: hash } });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'parametres', action: 'CHANGE_PASSWORD', entiteType: 'utilisateur', entiteId: id, description: `Changement de mot de passe de ${u.prenom} ${u.nom} par admin` });
}

export async function remove(id: number, actor: JwtPayload) {
  await assertVisible(actor, 'utilisateur', id);
  const u = await prisma.utilisateur.findUniqueOrThrow({
    where: { id },
    include: { _count: { select: { prospects: true, clients: true } } },
  });
  if (u._count.prospects > 0 || u._count.clients > 0) throw Object.assign(new Error('Impossible de supprimer : utilisateur lié à des prospects ou clients. Désactivez-le plutôt.'), { status: 409 });
  await prisma.utilisateur.delete({ where: { id } });
  viderCacheDroits(id);
  deconnecter(id);
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'parametres', action: 'DELETE_UTILISATEUR', entiteType: 'utilisateur', entiteId: id, description: `Suppression de l'utilisateur ${u.prenom} ${u.nom}` });
}
