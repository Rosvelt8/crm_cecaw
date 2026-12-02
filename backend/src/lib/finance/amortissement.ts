import { arrondi } from './grilleAnalyse';

/**
 * Moteur d'échéancier. Fonctions pures, partagées par la simulation (sans
 * persistance), la génération de l'échéancier du contrat et l'import des
 * contrats du core banking.
 */

export type ModeAmortissement = 'constant' | 'degressif' | 'in_fine';
export type Periodicite = 'quotidienne' | 'hebdomadaire' | 'mensuel' | 'bimensuel' | 'trimestriel' | 'semestriel';

/**
 * Pas d'une période : en mois (échéances au même jour du mois) ou en jours (collecte journalière,
 * remboursement hebdomadaire des tontines et petits commerces — périodicités des core bankings CECAW).
 * `parAn` sert au taux périodique et à la mensualité équivalente.
 */
export const PAS: Record<Periodicite, { mois?: number; jours?: number; parAn: number; libelle: string }> = {
  quotidienne: { jours: 1, parAn: 360, libelle: 'Quotidienne' },
  hebdomadaire: { jours: 7, parAn: 52, libelle: 'Hebdomadaire' },
  mensuel: { mois: 1, parAn: 12, libelle: 'Mensuelle' },
  bimensuel: { mois: 2, parAn: 6, libelle: 'Bimestrielle' },
  trimestriel: { mois: 3, parAn: 4, libelle: 'Trimestrielle' },
  semestriel: { mois: 6, parAn: 2, libelle: 'Semestrielle' },
};
export const PERIODICITES = Object.keys(PAS) as [Periodicite, ...Periodicite[]];
export const LIBELLE_PERIODICITE: Record<Periodicite, string> = Object.fromEntries(PERIODICITES.map((p) => [p, PAS[p].libelle])) as Record<Periodicite, string>;

/** Un mois commercial de 30 jours : convention pour convertir une durée en mois en nombre d'échéances journalières ou hebdomadaires. */
const JOURS_PAR_MOIS = 30;

/**
 * Nombre d'échéances d'un crédit. En mois : la durée divisée par le pas. En jours : la durée en mois
 * convertie en jours commerciaux, arrondie au nombre entier de périodes (au moins une). Un nombre
 * d'échéances imposé (contrat importé du core banking) l'emporte toujours.
 */
export function nombreEcheances(dureeMois: number, periodicite: Periodicite, nbEcheances?: number): number {
  if (nbEcheances && nbEcheances > 0) return Math.round(nbEcheances);
  const pas = PAS[periodicite];
  if (pas.mois) return Math.round(dureeMois / pas.mois);
  return Math.max(1, Math.round((dureeMois * JOURS_PAR_MOIS) / (pas.jours as number)));
}

export interface ParametresEcheancier {
  montant: number;
  /** Taux annuel en pourcentage (ex. 18 pour 18 %). */
  tauxAnnuel: number;
  dureeMois: number;
  periodicite: Periodicite;
  mode: ModeAmortissement;
  /** Nombre d'échéances imposé (import core banking) ; déduit de la durée sinon. */
  nbEcheances?: number;
  /** Nombre de mois de différé : seuls les intérêts sont dus. */
  differeMois?: number;
  /** Frais de dossier, en montant, perçus au décaissement (hors échéancier). */
  fraisDossier?: number;
  /** TVA en pourcentage (ex. 19,25) ; absent ou 0 = aucune TVA. */
  tauxTva?: number;
  /** La TVA porte sur les intérêts de chaque échéance (défaut : oui). */
  tvaSurInterets?: boolean;
  /** La TVA porte sur les frais de dossier, prélevée au décaissement (défaut : oui). */
  tvaSurFrais?: boolean;
  dateDebut: Date;
}

export interface LigneEcheance {
  numero: number;
  dateEcheance: Date;
  capital: number;
  interet: number;
  /** TVA sur les intérêts de l'échéance (comprise dans `montantTotal`). */
  tva: number;
  /** Capital + intérêts + TVA : ce que le client règle. */
  montantTotal: number;
  capitalRestantDu: number;
}

export interface Echeancier {
  lignes: LigneEcheance[];
  totalInterets: number;
  /** TVA totale des échéances. */
  totalTva: number;
  /** TVA sur les frais de dossier, prélevée au décaissement. */
  tvaFraisDossier: number;
  totalARembourser: number;
  premiereEcheance: number;
  /** Coût total du crédit : intérêts + frais de dossier + TVA. */
  coutTotal: number;
  /** Taux effectif annuel approché, en pourcentage. */
  teg: number;
}

function ajouterMois(date: Date, mois: number): Date {
  const d = new Date(date.getTime());
  const jour = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + mois);
  // Ramène au dernier jour du mois quand le jour d'origine n'existe pas (31 → 30, 29 février).
  const dernier = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(jour, dernier));
  return d;
}

function ajouterJours(date: Date, jours: number): Date {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + jours);
  return d;
}

/** Date de la n-ième échéance après `dateDebut`. */
export function dateEcheance(dateDebut: Date, n: number, periodicite: Periodicite): Date {
  const pas = PAS[periodicite];
  return pas.mois ? ajouterMois(dateDebut, n * pas.mois) : ajouterJours(dateDebut, n * (pas.jours as number));
}

/** Nombre de périodes couvertes par un différé exprimé en mois. */
function periodesDeDiffere(differeMois: number, periodicite: Periodicite): number {
  const pas = PAS[periodicite];
  return pas.mois ? differeMois / pas.mois : Math.round((differeMois * JOURS_PAR_MOIS) / (pas.jours as number));
}

export function validerParametres(p: ParametresEcheancier): string[] {
  const erreurs: string[] = [];
  if (!(p.montant > 0)) erreurs.push('Le montant doit être strictement positif.');
  if (p.tauxAnnuel < 0) erreurs.push('Le taux ne peut pas être négatif.');
  if (!Number.isInteger(p.dureeMois) || p.dureeMois < 1) erreurs.push('La durée doit être un nombre entier de mois.');
  const pas = PAS[p.periodicite];
  if (!pas) { erreurs.push(`Périodicité inconnue : ${p.periodicite}.`); return erreurs; }
  if (pas.mois && !p.nbEcheances && p.dureeMois % pas.mois !== 0) erreurs.push(`La durée doit être un multiple de ${pas.mois} mois pour une périodicité ${pas.libelle.toLowerCase()}.`);
  if (p.nbEcheances !== undefined && (!Number.isInteger(p.nbEcheances) || p.nbEcheances < 1)) erreurs.push("Le nombre d'échéances doit être un entier positif.");
  const differe = p.differeMois ?? 0;
  if (differe < 0 || differe >= p.dureeMois) erreurs.push('Le différé doit être inférieur à la durée.');
  if (pas.mois && differe % pas.mois !== 0) erreurs.push(`Le différé doit être un multiple de ${pas.mois} mois.`);
  return erreurs;
}

export function genererEcheancier(p: ParametresEcheancier): Echeancier {
  const erreurs = validerParametres(p);
  if (erreurs.length > 0) throw new Error(erreurs.join(' '));

  const pas = PAS[p.periodicite];
  const nbPeriodes = nombreEcheances(p.dureeMois, p.periodicite, p.nbEcheances);
  const nbDiffere = Math.min(periodesDeDiffere(p.differeMois ?? 0, p.periodicite), nbPeriodes - 1);
  const nbAmortissement = nbPeriodes - nbDiffere;
  const tauxPeriode = p.tauxAnnuel / 100 / pas.parAn;
  const tauxTva = Math.max(0, p.tauxTva ?? 0) / 100;
  const tvaInterets = tauxTva > 0 && (p.tvaSurInterets ?? true);

  const lignes: LigneEcheance[] = [];
  let restant = p.montant;

  // Annuité constante : a = C·i / (1 − (1+i)^−n). Sans intérêt, capital réparti à parts égales.
  const annuite =
    p.mode === 'constant'
      ? tauxPeriode === 0
        ? p.montant / nbAmortissement
        : (p.montant * tauxPeriode) / (1 - Math.pow(1 + tauxPeriode, -nbAmortissement))
      : 0;

  for (let n = 1; n <= nbPeriodes; n++) {
    const interet = arrondi(restant * tauxPeriode);
    let capital: number;

    if (n <= nbDiffere) {
      capital = 0;
    } else if (p.mode === 'in_fine') {
      capital = n === nbPeriodes ? restant : 0;
    } else if (p.mode === 'degressif') {
      capital = n === nbPeriodes ? restant : arrondi(p.montant / nbAmortissement);
    } else {
      capital = n === nbPeriodes ? restant : arrondi(annuite - interet);
    }

    // La dernière ligne absorbe le cumul des arrondis : le capital remboursé
    // vaut exactement le montant décaissé.
    if (n === nbPeriodes) capital = arrondi(restant);
    capital = Math.min(capital, restant);
    restant = arrondi(restant - capital);

    const tva = tvaInterets ? arrondi(interet * tauxTva) : 0;
    lignes.push({
      numero: n,
      dateEcheance: dateEcheance(p.dateDebut, n, p.periodicite),
      capital: arrondi(capital),
      interet,
      tva,
      montantTotal: arrondi(capital + interet + tva),
      capitalRestantDu: restant,
    });
  }

  const totalInterets = arrondi(lignes.reduce((s, l) => s + l.interet, 0));
  const frais = p.fraisDossier ?? 0;
  const totalTva = arrondi(lignes.reduce((s, l) => s + l.tva, 0));
  const tvaFraisDossier = tauxTva > 0 && (p.tvaSurFrais ?? true) ? arrondi(frais * tauxTva) : 0;
  const coutTotal = arrondi(totalInterets + frais + totalTva + tvaFraisDossier);

  // Approximation du TEG : coût total rapporté au capital moyen immobilisé, annualisé sur la durée réelle.
  const dureeAnnees = nbPeriodes / pas.parAn;
  const capitalMoyen = lignes.reduce((s, l, i) => s + (i === 0 ? p.montant : lignes[i - 1].capitalRestantDu), 0) / lignes.length;
  const teg = capitalMoyen > 0 && dureeAnnees > 0 ? arrondi((coutTotal / capitalMoyen / dureeAnnees) * 100) : 0;

  return {
    lignes,
    totalInterets,
    totalTva,
    tvaFraisDossier,
    totalARembourser: arrondi(p.montant + totalInterets + totalTva),
    premiereEcheance: lignes[0].montantTotal,
    coutTotal,
    teg,
  };
}

/**
 * Mensualité de référence servant aux ratios de la grille d'analyse : la
 * première échéance hors différé, ramenée au mois pour rester comparable à la
 * capacité de remboursement mensuelle.
 */
export function mensualiteEquivalente(e: Echeancier, periodicite: Periodicite): number {
  const pas = PAS[periodicite];
  const premiereAmortie = e.lignes.find((l) => l.capital > 0) ?? e.lignes[0];
  return arrondi(premiereAmortie.montantTotal * (pas.parAn / 12));
}
