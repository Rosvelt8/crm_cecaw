export type Role = 'admin' | 'manager' | 'backoffice' | 'agent';

export interface User {
  id: number;
  nom: string;
  prenom: string;
  email: string;
  role: Role;
  fonction: string | null;
  actif: boolean;
  agence: { id: number; nom: string } | null;
  equipe: { id: number; nom: string } | null;
}

/** Fiche agent terrain, distincte de l'utilisateur : c'est son `id` qu'attend l'API. */
export interface Agent {
  id: number;
  utilisateurId: number;
  matricule: string;
  secteur: string | null;
  latitude: string | number | null;
  longitude: string | number | null;
  dernierePositionAt: string | null;
}

/** Valeurs exactes de l'enum Prisma `StatutProspect`. */
export type StatutProspect =
  | 'nouveau'
  | 'contacte'
  | 'interesse'
  | 'negocie'
  | 'converti'
  | 'perdu';

export type TypePersonne = 'physique' | 'morale';
export type Genre = 'M' | 'F' | '';
export type SituationFamiliale = 'celibataire' | 'marie' | 'divorce' | 'veuf' | '';
export type StatutClient = 'actif' | 'inactif' | 'blackliste';

/**
 * Transitions autorisees par le backend (prospects.service.ts).
 * L'application ne propose que les statuts atteignables, plutot que de laisser
 * l'agent decouvrir le refus apres coup.
 */
export const TRANSITIONS_PROSPECT: Record<StatutProspect, StatutProspect[]> = {
  nouveau: ['contacte', 'interesse', 'negocie', 'converti', 'perdu'],
  contacte: ['interesse', 'negocie', 'converti', 'perdu'],
  interesse: ['negocie', 'converti', 'perdu'],
  negocie: ['converti', 'perdu'],
  converti: [],
  perdu: ['nouveau'],
};

export const LABEL_STATUT_PROSPECT: Record<StatutProspect, string> = {
  nouveau: 'Nouveau',
  contacte: 'Contacté',
  interesse: 'Intéressé',
  negocie: 'En négociation',
  converti: 'Converti',
  perdu: 'Perdu',
};

export interface Prospect {
  id: number;
  typePersonne: TypePersonne;
  nom: string;
  prenom: string | null;
  genre: Genre | null;
  dateNaissance: string | null;
  lieuNaissance: string | null;
  nationalite: string | null;
  numeroCni: string | null;
  nui: string | null;
  sigle: string | null;
  formeJuridique: string | null;
  rccm: string | null;
  capitalSocial: string | null;
  telephone: string;
  telephoneSecondaire: string | null;
  email: string | null;
  adresse: string | null;
  quartier: string | null;
  ville: string | null;
  profession: string | null;
  employeur: string | null;
  secteurActivite: string | null;
  revenuMensuel: string | null;
  situationFamiliale: SituationFamiliale | null;
  nombreEnfants: number | null;
  referentNom: string | null;
  referentTelephone: string | null;
  referentRelation: string | null;
  statut: StatutProspect;
  produitInteretId: number | null;
  produitInteret?: { id: number; nom: string } | null;
  commercialId: number | null;
  notes: string | null;
  latitude: string | number | null;
  longitude: string | number | null;
  createdAt: string;
}

export interface Produit {
  id: number;
  nom: string;
  actif?: boolean;
}

export interface Client {
  id: number;
  typePersonne: TypePersonne;
  nom: string;
  prenom: string | null;
  genre: Genre | null;
  dateNaissance: string | null;
  lieuNaissance: string | null;
  nationalite: string | null;
  numeroCni: string | null;
  nui: string | null;
  sigle: string | null;
  formeJuridique: string | null;
  rccm: string | null;
  capitalSocial: string | null;
  telephone: string;
  telephoneSecondaire: string | null;
  email: string | null;
  adresse: string | null;
  quartier: string | null;
  ville: string | null;
  profession: string | null;
  employeur: string | null;
  secteurActivite: string | null;
  revenuMensuel: string | null;
  situationFamiliale: SituationFamiliale | null;
  nombreEnfants: number | null;
  referentNom: string | null;
  referentTelephone: string | null;
  referentRelation: string | null;
  statut: StatutClient;
  commercialId: number | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  /** Lieu d'activité (boutique, étal, atelier), distinct du domicile. */
  latitudeActivite?: string | number | null;
  longitudeActivite?: string | number | null;
  notes: string | null;
  nb_comptes?: number;
}

export interface Compte {
  id: number;
  numero: string;
  solde: string | number;
  statut: string;
  produit?: { id: number; nom: string } | null;
}

export interface Transaction {
  id: number;
  type: 'credit' | 'debit';
  montant: string | number;
  motif: string | null;
  createdAt: string;
}

export interface Objectif {
  id: number;
  titre: string;
  description: string | null;
  cible: string | number;
  realise: string | number;
  pourcentage: number;
  statut: 'en_cours' | 'atteint' | 'depasse' | 'echec';
  dateDebut: string;
  dateFin: string;
  produit?: { id: number; nom: string } | null;
}

/** Position mise en file quand le reseau manque. */
export interface QueuedPosition {
  latitude: number;
  longitude: number;
  at: string;
}

/** Transaction refusee par le serveur au rejeu : conservee avec son motif pour information de l'agent. */
export interface QueuedTransactionRefusee extends QueuedTransaction {
  message: string;
  statut: number;
  refuseeLe: string;
}

/** Transaction mise en file quand le reseau manque. */
export interface QueuedTransaction {
  compteId: number;
  type: 'credit' | 'debit';
  montant: number;
  motif?: string;
  agentId: number;
  at: string;
  /** Identifiant d'idempotence : un rejeu ne cree jamais de doublon cote serveur. */
  uid?: string;
}

export type TypeTournee = 'commerciale' | 'collecte' | 'recouvrement';

export interface VisiteTournee {
  id: number;
  ordre: number;
  libelle: string;
  adresse: string | null;
  latitude: string | number | null;
  longitude: string | number | null;
  statut: 'prevue' | 'realisee' | 'manquee' | 'annulee' | string;
  priorite: number;
  motifPriorite: string | null;
  arriveeAt: string | null;
  presenceValidee: boolean;
  distanceCibleM: number | null;
  compteRendu: string | null;
  signatureNom: string | null;
  version: number;
  conflitDetecte?: boolean;
  photos: { id: number }[];
}

export interface TourneeJour {
  id: number;
  reference: string;
  type: TypeTournee;
  statut: 'planifiee' | 'en_cours' | 'terminee' | 'annulee' | string;
  distancePrevueKm: string | number;
  dureePrevueMin: number;
  zone: { id: number; nom: string } | null;
  visites: VisiteTournee[];
}

/** Operation de terrain mise en file : rejouee dans l'ordre, l'arrivee avant la photo et la cloture. */
export type OperationTerrain =
  | { uid: string; kind: 'demarrer'; tourneeId: number }
  | { uid: string; kind: 'terminer'; tourneeId: number }
  | { uid: string; kind: 'arrivee'; visiteId: number; latitude: number; longitude: number; effectueLe: string }
  | { uid: string; kind: 'photo'; visiteId: number; uri: string; latitude?: number; longitude?: number; prisLe: string }
  | { uid: string; kind: 'cloture'; visiteId: number; corps: CorpsCloture }
  | { uid: string; kind: 'encaissement'; dossierId: number; corps: CorpsEncaissement };

/** Encaissement sur un dossier de recouvrement : remboursement (echu + echeance courante) ou avance. */
export interface CorpsEncaissement {
  montant: number;
  mode: 'especes' | 'virement' | 'cheque';
  type: 'echeance' | 'avance';
  imputer_surplus_en_avance?: boolean;
  reference?: string;
  date_paiement: string;
  /** Identifiant d'idempotence : un rejeu ne cree jamais un second paiement. */
  client_uid: string;
  latitude?: number;
  longitude?: number;
}

export interface DossierRecouvrement {
  id: number;
  reference: string;
  statut: string;
  classe: string;
  joursRetard: number;
  nbEcheancesImpayees: number;
  montantImpaye: string | number;
  penalites: string | number;
  montantRecouvre: string | number;
  capitalRestantDu: string | number;
  niveauRequis: number;
  niveauAtteint: number;
  latitude: string | number | null;
  longitude: string | number | null;
  prochaineActionAt: string | null;
  client: { id: number; nom: string; prenom: string | null; telephone: string };
  demande: { id: number; reference: string; produit?: { nom: string } };
  agence: { id: number; nom: string };
  agent: { id: number; prenom: string; nom: string } | null;
  echeances_impayees?: { id: number; numero: number; dateEcheance: string; montantTotal: string | number; montantPaye: string | number; penalite: string | number }[];
  promesses?: { id: number; montant: string | number; datePromise: string; statut: string; montantRecu: string | number | null }[];
}

export interface EntreeHistorique {
  date: string;
  type: string;
  libelle: string;
  montant?: number;
  acteur?: { id: number; prenom: string; nom: string } | null;
}

export interface CorpsCloture {
  resultat: 'realisee' | 'manquee';
  compte_rendu?: string;
  latitude?: number;
  longitude?: number;
  client_uid: string;
  base_version?: number;
  effectue_le: string;
  signature?: { points: number[][][]; nom: string; largeur: number; hauteur: number };
}
