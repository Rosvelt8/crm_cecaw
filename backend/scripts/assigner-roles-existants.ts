/**
 * Backfill ponctuel : affecte à chaque utilisateur existant le rôle RBAC précis (R01-R17)
 * correspondant à sa fonction réelle, au lieu de le laisser au repli du rôle historique
 * (admin/manager/backoffice/agent). Idempotent : remplace les affectations existantes.
 *
 * `--sans-role-uniquement` (utilisé par la migration de production) ne traite que les comptes qui
 * n'ont encore aucun rôle : les habilitations déjà réglées à la main ne sont jamais modifiées.
 * `--conserver-repli` ajoute aux rôles déduits de la fonction ceux que le compte tient aujourd'hui du
 * repli du rôle historique (lib/permissions.ts) : personne ne perd un droit en passant au référentiel
 * (un agent sans rôle garde R05 + R10, collecte comprise). Utilisé par la migration automatique.
 */
import prisma from '../src/lib/prisma';
import { REPLI_ROLE_HISTORIQUE } from '../src/lib/permissions';

/**
 * Fonction telle qu'enregistrée en base → codes des rôles RBAC réels.
 * R01 (administration technique) n'ouvre ni le CRM, ni le crédit, ni le KYC : un administrateur
 * reçoit aussi R02 et R03 pour conserver la portée globale qu'il tenait du repli historique.
 */
const PAR_FONCTION: Record<string, string[]> = {
  'Administrateur système': ['R01', 'R02', 'R03'],
  'Responsable agence': ['R04'],
  'Superviseur collecte': ['R12'],
  'Caissier principal': ['R09'],
  'Guichetière': ['R09'],
  'Agent de collecte': ['R10'],
  'Agent de proximité': ['R05'],
  'Agent terrain': ['R05'],
  'Commercial': ['R05'],
  'Gestionnaire de credit classique': ['R05'],
  'Gestionnaire prêt collecte': ['R05'],
};

/** Repli si la fonction n'est pas reconnue : par rôle historique. */
const PAR_ROLE_HISTORIQUE: Record<string, string[]> = {
  admin: ['R01', 'R02', 'R03'], manager: ['R04'], backoffice: ['R09'], agent: ['R05'],
};

export async function assignerRoles(opts: { sansRoleUniquement?: boolean; conserverRepli?: boolean } = {}): Promise<{ affectations: number; utilisateurs: number }> {
  const roles = await prisma.role.findMany({ select: { id: true, code: true } });
  const idParCode = new Map(roles.map((r) => [r.code, r.id]));

  const utilisateurs = await prisma.utilisateur.findMany({
    where: opts.sansRoleUniquement ? { roles: { none: {} } } : undefined,
    select: { id: true, role: true, fonction: true, nom: true, prenom: true },
  });

  const parCode = new Map<string, number[]>();
  for (const u of utilisateurs) {
    const parFonction = (u.fonction && PAR_FONCTION[u.fonction]) || PAR_ROLE_HISTORIQUE[u.role] || [];
    const repli = REPLI_ROLE_HISTORIQUE[u.role as keyof typeof REPLI_ROLE_HISTORIQUE];
    // Un administrateur sans rôle tient TOUS les droits du repli : aucun jeu de rôles ne l'égale sans
    // en retirer. Pour ne rien lui faire perdre, il reste sur le repli complet.
    if (opts.conserverRepli && repli === '*') {
      console.log(`#${u.id} ${u.prenom} ${u.nom} (administrateur) : laissé sur l'accès complet du repli`);
      continue;
    }
    const codes = opts.conserverRepli ? [...new Set([...parFonction, ...(repli ?? [])])] : parFonction;
    const connus = codes.filter((c) => idParCode.has(c));
    if (connus.length === 0) {
      console.warn(`Aucun rôle RBAC déterminé pour #${u.id} ${u.prenom} ${u.nom} (rôle=${u.role}, fonction=${u.fonction ?? '—'})`);
      continue;
    }
    for (const code of connus) parCode.set(code, [...(parCode.get(code) ?? []), u.id]);
  }

  let total = 0;
  for (const [code, ids] of parCode) {
    const roleId = idParCode.get(code)!;
    await prisma.$transaction([
      prisma.utilisateurRole.deleteMany({ where: { utilisateurId: { in: ids }, roleId } }),
      prisma.utilisateurRole.createMany({ data: ids.map((utilisateurId) => ({ utilisateurId, roleId })) }),
    ]);
    console.log(`${code} → ${ids.length} utilisateur(s)`);
    total += ids.length;
  }
  console.log(`Total affectations : ${total} pour ${utilisateurs.length} utilisateur(s)`);
  return { affectations: total, utilisateurs: utilisateurs.length };
}

if (require.main === module) {
  assignerRoles({ sansRoleUniquement: process.argv.includes('--sans-role-uniquement'), conserverRepli: process.argv.includes('--conserver-repli') })
    .then(() => prisma.$disconnect())
    .catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
}
