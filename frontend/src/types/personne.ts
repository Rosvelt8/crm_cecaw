/** Types partagés des personnes (clients et prospects), alignés sur les enums Prisma. */

export type TypePersonne = 'physique' | 'morale';
export type GenrePersonne = 'M' | 'F' | '';
export type SituationFamiliale = 'celibataire' | 'marie' | 'divorce' | 'veuf' | '';
export type StatutClient = 'actif' | 'inactif' | 'blackliste';
export type StatutProspect = 'nouveau' | 'contacte' | 'interesse' | 'negocie' | 'converti' | 'perdu';

export interface PersonneRef { id: number; prenom: string | null; nom: string }

/** Lignes des listes `/clients` et `/prospects` (camelCase Prisma, `_count` inclus par le serveur). */
export interface PersonneListe {
  id: number;
  typePersonne: TypePersonne;
  nom: string;
  prenom: string | null;
  telephone: string;
  email: string | null;
  numeroCni: string | null;
  formeJuridique: string | null;
  quartier: string | null;
  ville: string | null;
  profession: string | null;
  employeur: string | null;
  statut: string;
  createdAt: string;
  agence?: { id: number; nom: string } | null;
  commercial?: PersonneRef | null;
  zone?: { id: number; nom: string } | null;
  marche?: { id: number; nom: string } | null;
  _count?: { comptes?: number; demandesCredit?: number; interactions?: number };
  nb_comptes?: number;
}

/** Statistiques renvoyées par `GET /clients/stats` et `GET /prospects/stats` (périmètre de l'utilisateur). */
export interface StatsPersonnes { total: number; par_statut: Record<string, number> }
