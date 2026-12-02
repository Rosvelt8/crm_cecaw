/**
 * Dictionnaire des données échangées avec les core bankings (Cloudbank, Auxobank). Source unique :
 * les templates CSV (`GET /synchro/templates/:table.csv`), la documentation remise à la DSI
 * (`GET /synchro/dictionnaire`) et les contrôles de l'import en sont dérivés. L'ordre des tables est
 * l'ordre d'import : chaque table ne référence que des tables qui la précèdent.
 *
 * Même structure que `core-banking-entities.json` à la racine du dépôt (remis à CECAW), aplatie en
 * colonnes : `pieceIdentite.type` devient `pieceIdentiteType`, comme dans les extraits reçus.
 */

export type TypeChamp = 'texte' | 'entier' | 'decimal' | 'date' | 'datetime' | 'booleen' | 'enum';

export interface ChampDictionnaire {
  nom: string;
  type: TypeChamp;
  obligatoire: boolean;
  description: string;
  exemple: string;
  /** Valeurs admises (type `enum`) ; les libellés du core banking sont convertis par `statuts.ts` / `periodicite.ts`. */
  valeurs?: string[];
  /** Colonne CRM alimentée (`Modele.champ`), ou règle de dérivation. */
  cible: string;
}

export interface TableDictionnaire {
  table: TableSynchro;
  libelle: string;
  modele: string;
  /** Colonne du core banking qui identifie la ligne (clé d'upsert). */
  cle: string;
  description: string;
  champs: ChampDictionnaire[];
}

export const TABLES_SYNCHRO = ['produits', 'clients', 'comptes', 'transactions', 'contrats', 'echeances', 'remboursements'] as const;
export type TableSynchro = (typeof TABLES_SYNCHRO)[number];

const id = (prefixe: string, description: string): ChampDictionnaire => ({ nom: 'idCoreBanking', type: 'texte', obligatoire: true, description, exemple: `${prefixe}-000123`, cible: 'idCoreBanking' });

export const DICTIONNAIRE: TableDictionnaire[] = [
  {
    table: 'produits', libelle: 'Produits', modele: 'Produit', cle: 'idCoreBanking',
    description: "Catalogue des produits d'épargne et de crédit. Importé en premier : les comptes et contrats y font référence par `code`.",
    champs: [
      id('CB-PROD', 'Identifiant technique du produit dans le core banking'),
      { nom: 'code', type: 'texte', obligatoire: true, description: 'Code produit tel qu\'il apparaît sur les comptes (`produitCode`)', exemple: 'EP-STANDARD', cible: 'Produit.code' },
      { nom: 'nom', type: 'texte', obligatoire: true, description: 'Libellé commercial', exemple: 'Épargne Standard', cible: 'Produit.nom' },
      { nom: 'type', type: 'enum', obligatoire: true, description: 'Nature du produit', exemple: 'epargne', valeurs: ['epargne', 'credit', 'autre'], cible: 'Produit.type' },
      { nom: 'tauxRemunerationEpargne', type: 'decimal', obligatoire: false, description: 'Taux annuel de rémunération (épargne), en fraction (0.04 = 4 %)', exemple: '0.04', cible: 'ParametrageProduit (informatif)' },
      { nom: 'tauxInteretCredit', type: 'decimal', obligatoire: false, description: "Taux annuel d'intérêt (crédit), en fraction", exemple: '0.18', cible: 'ParametrageProduit.taux' },
      { nom: 'montantMin', type: 'decimal', obligatoire: false, description: 'Montant minimal', exemple: '50000', cible: 'ParametrageProduit.montantMin' },
      { nom: 'montantMax', type: 'decimal', obligatoire: false, description: 'Montant maximal', exemple: '5000000', cible: 'ParametrageProduit.montantMax' },
      { nom: 'fraisDossier', type: 'decimal', obligatoire: false, description: 'Frais de dossier (montant ou fraction)', exemple: '10000', cible: 'ParametrageProduit.fraisDossier' },
      { nom: 'dateEffet', type: 'date', obligatoire: false, description: 'Début de commercialisation', exemple: '2024-01-01', cible: '—' },
      { nom: 'dateFin', type: 'date', obligatoire: false, description: 'Fin de commercialisation (produit inactif au-delà)', exemple: '', cible: 'Produit.actif' },
    ],
  },
  {
    table: 'clients', libelle: 'Clients', modele: 'Client', cle: 'idCoreBanking',
    description: 'Tiers du core banking. Le téléphone normalisé et la pièce d\'identité servent au contrôle des doublons avec les clients déjà saisis dans le CRM.',
    champs: [
      id('CB-CLI', 'Identifiant technique du tiers'),
      { nom: 'numeroTiers', type: 'texte', obligatoire: false, description: 'Numéro de tiers affiché aux guichets', exemple: 'TRS-004521', cible: 'Client.notes (référence)' },
      { nom: 'nom', type: 'texte', obligatoire: true, description: 'Nom (ou raison sociale)', exemple: 'NGONO', cible: 'Client.nom' },
      { nom: 'prenom', type: 'texte', obligatoire: false, description: 'Prénom(s)', exemple: 'Achille', cible: 'Client.prenom' },
      { nom: 'dateNaissance', type: 'date', obligatoire: false, description: 'Date de naissance (ou de création pour une personne morale)', exemple: '1985-02-18', cible: 'Client.dateNaissance' },
      { nom: 'pieceIdentiteType', type: 'texte', obligatoire: false, description: 'Type de pièce (CNI, passeport, récépissé…)', exemple: 'CNI', cible: 'PieceIdentite.type' },
      { nom: 'pieceIdentiteNumero', type: 'texte', obligatoire: false, description: 'Numéro de la pièce', exemple: '123456789', cible: 'Client.numeroCni' },
      { nom: 'pieceIdentiteDateExpiration', type: 'date', obligatoire: false, description: "Date d'expiration de la pièce", exemple: '2029-06-01', cible: 'PieceIdentite.dateExpiration' },
      { nom: 'telephone', type: 'texte', obligatoire: false, description: 'Téléphone principal, format international de préférence', exemple: '+237690112233', cible: 'Client.telephone / telephoneNormalise' },
      { nom: 'statutKyc', type: 'enum', obligatoire: false, description: 'État de l\'identification côté core banking', exemple: 'valide', valeurs: ['valide', 'incomplet', 'expire', 'rejete'], cible: 'DossierKyc (informatif)' },
      { nom: 'statutCompte', type: 'enum', obligatoire: false, description: 'État du tiers', exemple: 'actif', valeurs: ['actif', 'inactif', 'clos'], cible: 'Client.statut' },
      { nom: 'estBloque', type: 'booleen', obligatoire: false, description: 'Tiers bloqué (0/1)', exemple: '0', cible: 'Client.statut = blackliste si 1' },
      { nom: 'blocageMotif', type: 'texte', obligatoire: false, description: 'Motif du blocage', exemple: '', cible: 'Client.notes' },
      { nom: 'dateMiseAJour', type: 'datetime', obligatoire: false, description: 'Dernière modification dans le core banking', exemple: '2026-11-10 00:00:00', cible: 'Client.synchroAt' },
    ],
  },
  {
    table: 'comptes', libelle: 'Comptes', modele: 'CompteClient', cle: 'idCoreBanking',
    description: 'Comptes d\'épargne et de collecte. Le solde est copié tel quel : le CRM ne recalcule jamais un solde du core banking.',
    champs: [
      id('CB-CPT', 'Identifiant technique du compte'),
      { nom: 'numero', type: 'texte', obligatoire: true, description: 'Numéro de compte', exemple: '0012003310019283', cible: 'CompteClient.numero' },
      { nom: 'clientIdCoreBanking', type: 'texte', obligatoire: true, description: 'Référence au client (`clients.idCoreBanking`)', exemple: 'CB-CLI-004521', cible: 'CompteClient.clientId' },
      { nom: 'produitCode', type: 'texte', obligatoire: true, description: 'Référence au produit (`produits.code`)', exemple: 'EP-STANDARD', cible: 'CompteClient.produitId' },
      { nom: 'solde', type: 'decimal', obligatoire: true, description: 'Solde courant', exemple: '125400.00', cible: 'CompteClient.solde (copié)' },
      { nom: 'devise', type: 'texte', obligatoire: false, description: 'Devise ISO', exemple: 'XAF', cible: '— (XAF attendu)' },
      { nom: 'statut', type: 'enum', obligatoire: false, description: 'État du compte', exemple: 'actif', valeurs: ['actif', 'suspendu', 'clos'], cible: 'CompteClient.statut' },
      { nom: 'dateOuverture', type: 'datetime', obligatoire: false, description: "Date d'ouverture", exemple: '2023-04-12 00:00:00', cible: 'CompteClient.dateOuverture' },
      { nom: 'dateDerniereMiseAJour', type: 'datetime', obligatoire: false, description: 'Dernière modification', exemple: '2026-11-12 08:30:00', cible: 'CompteClient.synchroAt' },
    ],
  },
  {
    table: 'transactions', libelle: 'Transactions', modele: 'Transaction', cle: 'idCoreBanking',
    description: "Mouvements sur les comptes. L'agent est retrouvé par `agentCodeCoreBanking` (= `Agent.codeCoreBanking`) ; à défaut, l'agent « système » paramétré.",
    champs: [
      id('CB-TXN', 'Identifiant technique du mouvement'),
      { nom: 'compteIdCoreBanking', type: 'texte', obligatoire: true, description: 'Référence au compte (`comptes.idCoreBanking`)', exemple: 'CB-CPT-00019283', cible: 'Transaction.compteId' },
      { nom: 'type', type: 'enum', obligatoire: true, description: 'Sens du mouvement', exemple: 'credit', valeurs: ['credit', 'debit'], cible: 'Transaction.type' },
      { nom: 'montant', type: 'decimal', obligatoire: true, description: 'Montant (positif ; un montant négatif est lu comme une annulation)', exemple: '5000.00', cible: 'Transaction.montant' },
      { nom: 'soldeAvant', type: 'decimal', obligatoire: false, description: 'Solde avant le mouvement', exemple: '120400.00', cible: 'Transaction.soldeAvant' },
      { nom: 'soldeApres', type: 'decimal', obligatoire: false, description: 'Solde après le mouvement', exemple: '125400.00', cible: 'Transaction.soldeApres' },
      { nom: 'motif', type: 'texte', obligatoire: false, description: 'Libellé du mouvement', exemple: 'depot_collecte', cible: 'Transaction.motif' },
      { nom: 'dateOperation', type: 'datetime', obligatoire: true, description: 'Date et heure du mouvement', exemple: '2026-11-12 08:29:45', cible: 'Transaction.createdAt' },
      { nom: 'agentCodeCoreBanking', type: 'texte', obligatoire: false, description: "Code de l'agent dans le core banking", exemple: 'AG-00231', cible: 'Transaction.agentId (via Agent.codeCoreBanking)' },
      { nom: 'referenceExterne', type: 'texte', obligatoire: false, description: 'Numéro de reçu ou de pièce', exemple: 'RECU-2026-331200', cible: 'Transaction.recuNumero' },
      { nom: 'canal', type: 'texte', obligatoire: false, description: 'Canal (agence, mobile_agent, …)', exemple: 'mobile_agent', cible: '— (informatif)' },
    ],
  },
  {
    table: 'contrats', libelle: 'Contrats de crédit', modele: 'DemandeCredit', cle: 'idCoreBanking',
    description: 'Crédits décaissés ou en cours. Le capital restant dû est copié ; les échéances viennent de la table `echeances` (jamais régénérées).',
    champs: [
      id('CB-CRD', 'Identifiant technique du contrat'),
      { nom: 'reference', type: 'texte', obligatoire: true, description: 'Référence du contrat', exemple: 'CR-2026-003312', cible: 'DemandeCredit.reference' },
      { nom: 'clientIdCoreBanking', type: 'texte', obligatoire: true, description: 'Référence au client', exemple: 'CB-CLI-004521', cible: 'DemandeCredit.clientId' },
      { nom: 'compteDecaissementIdCoreBanking', type: 'texte', obligatoire: false, description: 'Compte sur lequel le crédit a été versé', exemple: 'CB-CPT-00019283', cible: 'DemandeCredit.compteDecaissementId' },
      { nom: 'montantAccorde', type: 'decimal', obligatoire: true, description: 'Montant accordé', exemple: '500000.00', cible: 'DemandeCredit.montantAccorde' },
      { nom: 'tauxInteretAnnuel', type: 'decimal', obligatoire: false, description: 'Taux annuel en fraction (0.18 = 18 %)', exemple: '0.18', cible: 'DemandeCredit.tauxApplique' },
      { nom: 'duree', type: 'entier', obligatoire: true, description: "Durée en nombre d'échéances (ou de mois si la périodicité est mensuelle)", exemple: '12', cible: 'DemandeCredit.dureeMois / nombre d\'échéances' },
      { nom: 'periodicite', type: 'enum', obligatoire: true, description: 'Périodicité des échéances (libellé du core banking, converti par le paramètre `synchro.periodicites`)', exemple: 'mensuelle', valeurs: ['quotidienne', 'hebdomadaire', 'mensuelle', 'bimestrielle', 'trimestrielle', 'semestrielle'], cible: 'DemandeCredit.periodicite' },
      { nom: 'fraisDossier', type: 'decimal', obligatoire: false, description: 'Frais de dossier perçus', exemple: '10000.00', cible: 'ContratCredit (informatif)' },
      { nom: 'tva', type: 'decimal', obligatoire: false, description: 'TVA perçue', exemple: '1800.00', cible: 'ContratCredit (informatif)' },
      { nom: 'dateDecaissement', type: 'date', obligatoire: false, description: 'Date de mise à disposition des fonds', exemple: '2026-05-01', cible: 'DemandeCredit.dateDecaissement' },
      { nom: 'statut', type: 'enum', obligatoire: true, description: 'État du contrat', exemple: 'en_cours', valeurs: ['en_attente', 'en_cours', 'solde', 'annule', 'contentieux'], cible: 'DemandeCredit.statut' },
      { nom: 'capitalRestantDu', type: 'decimal', obligatoire: false, description: 'Capital restant dû (copié)', exemple: '291000.00', cible: 'Echeance.capitalRestantDu (contrôle)' },
    ],
  },
  {
    table: 'echeances', libelle: 'Échéances', modele: 'Echeance', cle: 'idCoreBanking',
    description: "Tableau d'amortissement de chaque contrat, une ligne par échéance. Les montants sont copiés tels quels.",
    champs: [
      id('CB-ECH', "Identifiant technique de l'échéance"),
      { nom: 'contratIdCoreBanking', type: 'texte', obligatoire: true, description: 'Référence au contrat', exemple: 'CB-CRD-003312', cible: 'Echeance.demandeId' },
      { nom: 'numero', type: 'entier', obligatoire: true, description: "Rang de l'échéance", exemple: '7', cible: 'Echeance.numero' },
      { nom: 'dateEcheance', type: 'date', obligatoire: true, description: "Date d'exigibilité", exemple: '2026-12-01', cible: 'Echeance.dateEcheance' },
      { nom: 'capital', type: 'decimal', obligatoire: true, description: 'Part de capital', exemple: '38500.00', cible: 'Echeance.capital' },
      { nom: 'interet', type: 'decimal', obligatoire: true, description: "Part d'intérêts", exemple: '7200.00', cible: 'Echeance.interet' },
      { nom: 'frais', type: 'decimal', obligatoire: false, description: 'Frais', exemple: '0', cible: 'Echeance.frais' },
      { nom: 'tva', type: 'decimal', obligatoire: false, description: 'TVA', exemple: '1296.00', cible: 'Echeance.tva' },
      { nom: 'penalite', type: 'decimal', obligatoire: false, description: 'Pénalités de retard', exemple: '0', cible: 'Echeance.penalite' },
      { nom: 'montantTotal', type: 'decimal', obligatoire: true, description: 'Montant total dû', exemple: '46996.00', cible: 'Echeance.montantTotal' },
      { nom: 'montantPaye', type: 'decimal', obligatoire: false, description: 'Montant déjà réglé', exemple: '0', cible: 'Echeance.montantPaye' },
      { nom: 'capitalRestantDu', type: 'decimal', obligatoire: false, description: "Capital restant dû après l'échéance", exemple: '291000.00', cible: 'Echeance.capitalRestantDu' },
      { nom: 'statut', type: 'enum', obligatoire: true, description: "État de l'échéance", exemple: 'a_echoir', valeurs: ['a_echoir', 'paye', 'partiel', 'impaye', 'en_retard'], cible: 'Echeance.statut' },
    ],
  },
  {
    table: 'remboursements', libelle: 'Remboursements', modele: 'Remboursement', cle: 'idCoreBanking',
    description: 'Règlements reçus sur les crédits. Un montant négatif ou un mode `cancellation` annule un règlement précédent.',
    champs: [
      id('CB-REMB', 'Identifiant technique du règlement'),
      { nom: 'echeanceIdCoreBanking', type: 'texte', obligatoire: false, description: "Échéance imputée (`echeances.idCoreBanking`)", exemple: 'CB-ECH-0033120006', cible: 'Remboursement.echeanceId' },
      { nom: 'contratIdCoreBanking', type: 'texte', obligatoire: true, description: 'Référence au contrat', exemple: 'CB-CRD-003312', cible: 'Remboursement.demandeId' },
      { nom: 'montant', type: 'decimal', obligatoire: true, description: 'Montant réglé', exemple: '46996.00', cible: 'Remboursement.montant' },
      { nom: 'modeReglement', type: 'enum', obligatoire: false, description: 'Mode de règlement', exemple: 'especes', valeurs: ['especes', 'virement', 'compte', 'cheque', 'cancellation'], cible: 'Remboursement.mode' },
      { nom: 'dateReglement', type: 'datetime', obligatoire: true, description: 'Date du règlement', exemple: '2026-11-01 09:15:00', cible: 'Remboursement.datePaiement' },
      { nom: 'agentCodeCoreBanking', type: 'texte', obligatoire: false, description: "Code de l'agent ayant encaissé", exemple: 'AG-00231', cible: 'Remboursement.recuParId (via Agent.codeCoreBanking)' },
      { nom: 'referenceRecu', type: 'texte', obligatoire: false, description: 'Numéro de reçu', exemple: 'RECU-2026-331180', cible: 'Remboursement.reference' },
    ],
  },
];

export const tableDictionnaire = (t: string) => DICTIONNAIRE.find((d) => d.table === t);

/** Contrôle d'un en-tête CSV contre le dictionnaire : colonnes obligatoires absentes, colonnes inconnues. */
export function controlerEntetes(table: TableDictionnaire, entetes: string[]): { manquantes: string[]; inconnues: string[] } {
  const attendus = new Set(table.champs.map((c) => c.nom));
  const presents = new Set(entetes.map((e) => e.trim()));
  return {
    manquantes: table.champs.filter((c) => c.obligatoire && !presents.has(c.nom)).map((c) => c.nom),
    inconnues: entetes.filter((e) => !attendus.has(e.trim())),
  };
}
