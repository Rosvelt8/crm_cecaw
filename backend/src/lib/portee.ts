import { Prisma } from '@prisma/client';
import prisma from './prisma';
import { JwtPayload } from '../middleware/auth';
import { ErreurMetier, droitsEffectifs, rolesEffectifs } from './rbac';
import { getResponsableEquipeIds } from './teamScope';

/**
 * Périmètre des données d'un acteur : la seule source de vérité pour « quelles lignes il voit ».
 *
 * Le contrôle de l'action reste celui des routes (`can('domaine:VERBE')`). Ici on décide, à partir
 * des rôles réellement exercés (R01..R17, jamais du rôle historique du jeton), jusqu'où s'étend
 * ce que l'acteur peut lire ou modifier :
 *   - global  : tout le réseau (direction, audit, comptabilité, administration) ;
 *   - agence  : son agence (responsable d'agence, superviseurs, caisse, analystes, décideurs) ;
 *   - equipe  : les équipes dont il est responsable (chef d'équipe sans rôle d'agence) ;
 *   - propre  : ses propres clients, dossiers, tournées (commercial, collecteur, recouvreur).
 * Un rôle peut être global pour un seul domaine (R06 conformité sur le KYC, R13 sur le SIG).
 */
export type Niveau = 'global' | 'agence' | 'equipe' | 'propre';

export interface Portee {
  sub: number;
  niveau: Niveau;
  agenceId: number | null;
  equipeId: number | null;
  /** Équipes dont l'acteur est responsable. */
  equipeIds: number[];
  /** Fiche agent de terrain rattachée, s'il en a une. */
  agentId: number | null;
  roles: Set<string>;
  droits: Set<string>;
}

export const ROLES_GLOBAUX = ['R01', 'R02', 'R03', 'R14', 'R15'];
export const ROLES_AGENCE = ['R04', 'R06', 'R07', 'R08', 'R09', 'R12', 'R13', 'R17'];
/** Domaines où un rôle d'agence lit tout le réseau. */
const GLOBAUX_PAR_DOMAINE: Record<string, string[]> = {
  kyc: ['R06'],
  sig: ['R13'], territoire: ['R13'], analytique: ['R13'], tournees: ['R13'], tracking: ['R13'],
};

export async function portee(actor: JwtPayload): Promise<Portee> {
  const [roles, droits, equipeIds, agent] = await Promise.all([
    rolesEffectifs(actor.sub, actor.role),
    droitsEffectifs(actor.sub, actor.role),
    getResponsableEquipeIds(actor.sub),
    prisma.agent.findUnique({ where: { utilisateurId: actor.sub }, select: { id: true } }),
  ]);
  const a = (codes: string[]) => codes.some((c) => roles.has(c));
  const niveau: Niveau = a(ROLES_GLOBAUX) ? 'global' : a(ROLES_AGENCE) ? 'agence' : equipeIds.length > 0 ? 'equipe' : 'propre';
  return { sub: actor.sub, niveau, agenceId: actor.agenceId ?? null, equipeId: actor.equipeId ?? null, equipeIds, agentId: agent?.id ?? null, roles, droits };
}

export function niveauPour(p: Portee, domaine?: string): Niveau {
  if (domaine && GLOBAUX_PAR_DOMAINE[domaine]?.some((r) => p.roles.has(r))) return 'global';
  return p.niveau;
}

export const estGlobal = (p: Portee, domaine?: string) => niveauPour(p, domaine) === 'global';

/** Filtre qui ne renvoie jamais rien : un rôle d'agence sans agence ne voit aucune donnée. */
const RIEN = { id: -1 } as const;

const avertis = new Set<number>();
function agence<T>(p: Portee, construire: (agenceId: number) => T): T | typeof RIEN {
  if (p.agenceId) return construire(p.agenceId);
  if (!avertis.has(p.sub)) { avertis.add(p.sub); console.warn(`[portee] utilisateur #${p.sub} : rôle d'agence sans agence rattachée, aucune donnée visible`); }
  return RIEN;
}

// ─────────────────────────────────────────────────────────────────────────────
// Constructeurs de filtres, un par famille d'entités
// ─────────────────────────────────────────────────────────────────────────────

export function whereClients(p: Portee): Prisma.ClientWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agenceId: id }));
    case 'equipe': return { commercial: { equipeId: { in: p.equipeIds } } };
    default: return { OR: [{ commercialId: p.sub }, { portefeuilles: { some: { actif: true, agent: { utilisateurId: p.sub } } } }] };
  }
}

export function whereProspects(p: Portee): Prisma.ProspectWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ commercial: { agenceId: id } }));
    case 'equipe': return { commercial: { equipeId: { in: p.equipeIds } } };
    default: return { commercialId: p.sub };
  }
}

export const whereComptes = (p: Portee): Prisma.CompteClientWhereInput => (p.niveau === 'global' ? {} : { client: whereClients(p) });

export function whereTransactions(p: Portee): Prisma.TransactionWhereInput {
  if (p.niveau === 'global') return {};
  const parCompte: Prisma.TransactionWhereInput = { compte: { client: whereClients(p) } };
  return p.niveau === 'propre' && p.agentId ? { OR: [parCompte, { agentId: p.agentId }] } : parCompte;
}

export function whereDemandes(p: Portee): Prisma.DemandeCreditWhereInput {
  switch (niveauPour(p, 'credit')) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agenceId: id }));
    case 'equipe': return { OR: [{ monteParId: p.sub }, { montePar: { equipeId: { in: p.equipeIds } } }] };
    default: return { monteParId: p.sub };
  }
}

export function whereDossiersRecouvrement(p: Portee): Prisma.DossierRecouvrementWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agenceId: id }));
    case 'equipe': return { OR: [{ agentId: p.sub }, { agent: { equipeId: { in: p.equipeIds } } }] };
    default: return { agentId: p.sub };
  }
}

export function whereKyc(p: Portee): Prisma.DossierKycWhereInput {
  switch (niveauPour(p, 'kyc')) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ OR: [{ client: { agenceId: id } }, { prospect: { commercial: { agenceId: id } } }] }));
    case 'equipe': return { OR: [{ creeParId: p.sub }, { creePar: { equipeId: { in: p.equipeIds } } }] };
    default: return { creeParId: p.sub };
  }
}

export function whereTournees(p: Portee): Prisma.TourneeWhereInput {
  switch (niveauPour(p, 'tournees')) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agenceId: id }));
    case 'equipe': return { agent: { utilisateur: { equipeId: { in: p.equipeIds } } } };
    default: return { agent: { utilisateurId: p.sub } };
  }
}

export function whereJournees(p: Portee): Prisma.JourneeCollecteWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agent: { utilisateur: { agenceId: id } } }));
    case 'equipe': return { agent: { utilisateur: { equipeId: { in: p.equipeIds } } } };
    default: return { agent: { utilisateurId: p.sub } };
  }
}

export function whereAgents(p: Portee): Prisma.AgentWhereInput {
  switch (niveauPour(p, 'tracking')) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ utilisateur: { agenceId: id } }));
    case 'equipe': return { utilisateur: { equipeId: { in: p.equipeIds } } };
    default: return { utilisateurId: p.sub };
  }
}

export function whereUtilisateurs(p: Portee): Prisma.UtilisateurWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agenceId: id }));
    case 'equipe': return { OR: [{ id: p.sub }, { equipeId: { in: p.equipeIds } }] };
    default: return p.agenceId ? { agenceId: p.agenceId } : { id: p.sub };
  }
}

export const whereAgences = (p: Portee): Prisma.AgenceWhereInput => (p.niveau === 'global' ? {} : p.agenceId ? { id: p.agenceId } : RIEN);

export function whereEquipes(p: Portee): Prisma.EquipeWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ agenceId: id }));
    case 'equipe': return { id: { in: p.equipeIds } };
    default: return p.agenceId ? { agenceId: p.agenceId } : RIEN;
  }
}

export function whereLogs(p: Portee): Prisma.LogWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': case 'equipe': return agence(p, (id) => ({ agenceId: id }));
    default: return { utilisateurId: p.sub };
  }
}

/** Objectifs de l'institution entière : ni agence, ni équipe, ni agents désignés. */
const OBJECTIFS_INSTITUTION: Prisma.ObjectifWhereInput = { AND: [{ agenceId: null }, { equipeId: null }, { agents: { none: {} } }] };

export function whereObjectifs(p: Portee): Prisma.ObjectifWhereInput {
  switch (p.niveau) {
    case 'global': return {};
    case 'agence': return agence(p, (id) => ({ OR: [{ agenceId: id }, { equipe: { agenceId: id } }, { agents: { some: { agent: { utilisateur: { agenceId: id } } } } }, OBJECTIFS_INSTITUTION] }));
    case 'equipe': return { OR: [{ equipeId: { in: p.equipeIds } }, { agents: { some: { agent: { utilisateur: { equipeId: { in: p.equipeIds } } } } } }, ...(p.agenceId ? [{ agenceId: p.agenceId }] : []), OBJECTIFS_INSTITUTION] };
    default:
      // Un agent voit ce qui lui est assigné, plus les objectifs collectifs qui le concernent (son équipe, son agence, l'institution).
      return { OR: [
        ...(p.agentId ? [{ agents: { some: { agentId: p.agentId } } }] : []),
        ...(p.equipeId ? [{ equipeId: p.equipeId }] : []),
        ...(p.agenceId ? [{ agenceId: p.agenceId }] : []),
        OBJECTIFS_INSTITUTION,
      ] };
  }
}

/** Alertes de conformité : par agence (R06 incluse), tout le réseau pour l'audit et la direction. */
export const whereAlertes = (p: Portee): Prisma.AlerteConformiteWhereInput =>
  p.niveau === 'global' ? {} : agence(p, (id) => ({ OR: [{ agenceId: id }, { agenceId: null }] }));

export const whereCampagnes = (p: Portee): Prisma.CampagneWhereInput =>
  p.niveau === 'global' ? {} : agence(p, (id) => ({ OR: [{ agenceId: id }, { agenceId: null }] }));

export const whereInteractions = (p: Portee): Prisma.InteractionWhereInput =>
  p.niveau === 'global' ? {} : { OR: [{ client: whereClients(p) }, { prospect: whereProspects(p) }] };

// ─────────────────────────────────────────────────────────────────────────────
// Fiches : une entité hors périmètre est « introuvable » (404), jamais « interdite »
// ─────────────────────────────────────────────────────────────────────────────

const VISIBILITE = {
  client:      { libelle: 'Client',                 compter: (w: object) => prisma.client.count({ where: w as Prisma.ClientWhereInput }),                       ou: whereClients },
  prospect:    { libelle: 'Prospect',               compter: (w: object) => prisma.prospect.count({ where: w as Prisma.ProspectWhereInput }),                   ou: whereProspects },
  compte:      { libelle: 'Compte',                 compter: (w: object) => prisma.compteClient.count({ where: w as Prisma.CompteClientWhereInput }),           ou: whereComptes },
  transaction: { libelle: 'Transaction',            compter: (w: object) => prisma.transaction.count({ where: w as Prisma.TransactionWhereInput }),             ou: whereTransactions },
  demande:     { libelle: 'Demande de crédit',      compter: (w: object) => prisma.demandeCredit.count({ where: w as Prisma.DemandeCreditWhereInput }),         ou: whereDemandes },
  dossier:     { libelle: 'Dossier de recouvrement', compter: (w: object) => prisma.dossierRecouvrement.count({ where: w as Prisma.DossierRecouvrementWhereInput }), ou: whereDossiersRecouvrement },
  kyc:         { libelle: 'Dossier KYC',            compter: (w: object) => prisma.dossierKyc.count({ where: w as Prisma.DossierKycWhereInput }),               ou: whereKyc },
  tournee:     { libelle: 'Tournée',                compter: (w: object) => prisma.tournee.count({ where: w as Prisma.TourneeWhereInput }),                     ou: whereTournees },
  journee:     { libelle: 'Journée de collecte',    compter: (w: object) => prisma.journeeCollecte.count({ where: w as Prisma.JourneeCollecteWhereInput }),     ou: whereJournees },
  agent:       { libelle: 'Agent',                  compter: (w: object) => prisma.agent.count({ where: w as Prisma.AgentWhereInput }),                         ou: whereAgents },
  utilisateur: { libelle: 'Utilisateur',            compter: (w: object) => prisma.utilisateur.count({ where: w as Prisma.UtilisateurWhereInput }),             ou: whereUtilisateurs },
  agence:      { libelle: 'Agence',                 compter: (w: object) => prisma.agence.count({ where: w as Prisma.AgenceWhereInput }),                       ou: whereAgences },
  equipe:      { libelle: 'Équipe',                 compter: (w: object) => prisma.equipe.count({ where: w as Prisma.EquipeWhereInput }),                       ou: whereEquipes },
  objectif:    { libelle: 'Objectif',               compter: (w: object) => prisma.objectif.count({ where: w as Prisma.ObjectifWhereInput }),                   ou: whereObjectifs },
  campagne:    { libelle: 'Campagne',               compter: (w: object) => prisma.campagne.count({ where: w as Prisma.CampagneWhereInput }),                   ou: whereCampagnes },
} as const;

export type EntiteVisible = keyof typeof VISIBILITE;

/** Vérifie qu'une fiche est dans le périmètre de l'acteur ; sinon 404. Renvoie le périmètre calculé. */
export async function assertVisible(actor: JwtPayload | Portee, type: EntiteVisible, id: number): Promise<Portee> {
  const p = 'niveau' in actor ? actor : await portee(actor);
  const v = VISIBILITE[type];
  const n = await v.compter({ AND: [{ id }, v.ou(p)] });
  if (n === 0) throw new ErreurMetier(`${v.libelle} introuvable`, 404);
  return p;
}
