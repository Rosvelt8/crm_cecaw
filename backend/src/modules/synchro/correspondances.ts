import { parametre } from '../../lib/parametres';
import { PERIODICITES, type Periodicite } from '../../lib/finance/amortissement';

/**
 * Correspondances entre les vocabulaires des core bankings et ceux du CRM : périodicités, statuts,
 * modes de règlement. Les périodicités sont paramétrables (`synchro.periodicites`) car Cloudbank et
 * Auxobank emploient des libellés différents (« mensuelle », « Business_Libelle_* ») à compléter avec CECAW.
 */

const normaliser = (v: string | null | undefined) => (v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Périodicité CRM pour un libellé du core banking ; null si inconnue (la ligne est alors rejetée avec raison). */
export async function convertirPeriodicite(valeur: string | null | undefined): Promise<Periodicite | null> {
  const v = normaliser(valeur);
  if (!v) return null;
  if ((PERIODICITES as readonly string[]).includes(v)) return v as Periodicite;
  const table = await parametre<Record<string, string>>('synchro.periodicites').catch(() => ({} as Record<string, string>));
  const cible = Object.entries(table).find(([k]) => normaliser(k) === v)?.[1];
  return cible && (PERIODICITES as readonly string[]).includes(cible) ? (cible as Periodicite) : null;
}

export type StatutClientCrm = 'actif' | 'inactif' | 'blackliste';
export function convertirStatutClient(statut: string | null | undefined, bloque: boolean | null): StatutClientCrm {
  if (bloque) return 'blackliste';
  const v = normaliser(statut);
  if (['inactif', 'clos', 'ferme', 'closed', 'inactive'].includes(v)) return 'inactif';
  if (['bloque', 'blackliste', 'blacklist', 'blocked'].includes(v)) return 'blackliste';
  return 'actif';
}

export type StatutCompteCrm = 'actif' | 'suspendu' | 'clos';
export function convertirStatutCompte(statut: string | null | undefined): StatutCompteCrm {
  const v = normaliser(statut);
  if (['clos', 'cloture', 'ferme', 'closed'].includes(v)) return 'clos';
  if (['suspendu', 'bloque', 'gele', 'suspended', 'blocked', 'dormant'].includes(v)) return 'suspendu';
  return 'actif';
}

export type StatutContratCrm = 'approuvee' | 'decaissee' | 'cloturee' | 'annulee';
/** `en_attente` = approuvé non décaissé ; `en_cours`/`contentieux` = décaissé ; `solde` = clôturé. */
export function convertirStatutContrat(statut: string | null | undefined, dateDecaissement: Date | null): StatutContratCrm {
  const v = normaliser(statut);
  if (['solde', 'rembourse', 'cloture', 'clos', 'termine', 'closed', 'paid'].includes(v)) return 'cloturee';
  if (['annule', 'rejete', 'cancelled', 'canceled'].includes(v)) return 'annulee';
  if (['en_attente', 'attente', 'approuve', 'accorde', 'pending'].includes(v) && !dateDecaissement) return 'approuvee';
  return 'decaissee';
}

export type StatutEcheanceCrm = 'a_echoir' | 'payee' | 'partiellement_payee' | 'en_retard' | 'impayee';
export function convertirStatutEcheance(statut: string | null | undefined, montantPaye: number | null, montantTotal: number | null, dateEcheance: Date | null): StatutEcheanceCrm {
  const v = normaliser(statut);
  if (['paye', 'payee', 'solde', 'regle', 'paid'].includes(v)) return 'payee';
  if (['partiel', 'partielle', 'partiellement_paye', 'partiellement_payee', 'partial'].includes(v)) return 'partiellement_payee';
  if (['impaye', 'impayee', 'unpaid', 'defaut'].includes(v)) return 'impayee';
  if (['en_retard', 'retard', 'late', 'overdue'].includes(v)) return 'en_retard';
  // Statut vide ou inconnu : on déduit des montants et de la date.
  if (montantTotal !== null && montantPaye !== null) {
    if (montantPaye >= montantTotal && montantTotal > 0) return 'payee';
    if (montantPaye > 0) return 'partiellement_payee';
  }
  if (dateEcheance && dateEcheance.getTime() < Date.now()) return 'en_retard';
  return 'a_echoir';
}

export type ModeReglementCrm = 'especes' | 'virement' | 'compte' | 'cheque';
/** Renvoie aussi `annulation` : un règlement négatif ou en mode `cancellation` annule un règlement antérieur. */
export function convertirModeReglement(mode: string | null | undefined, montant: number | null): { mode: ModeReglementCrm; annulation: boolean } {
  const v = normaliser(mode);
  const annulation = (montant !== null && montant < 0) || ['cancellation', 'annulation', 'extourne', 'reversal'].includes(v);
  if (['virement', 'transfer', 'transfert', 'mobile_money', 'momo', 'om'].includes(v)) return { mode: 'virement', annulation };
  if (['compte', 'prelevement', 'debit_compte', 'account'].includes(v)) return { mode: 'compte', annulation };
  if (['cheque', 'check'].includes(v)) return { mode: 'cheque', annulation };
  return { mode: 'especes', annulation };
}

export type TypeTransactionCrm = 'credit' | 'debit';
export function convertirTypeTransaction(type: string | null | undefined, montant: number | null): { type: TypeTransactionCrm; annulation: boolean } | null {
  const v = normaliser(type);
  const annulation = montant !== null && montant < 0;
  if (['credit', 'depot', 'versement', 'c', 'cr', 'deposit'].includes(v)) return { type: 'credit', annulation };
  if (['debit', 'retrait', 'd', 'db', 'withdrawal'].includes(v)) return { type: 'debit', annulation };
  return null;
}

/** Taux du core banking : fraction (0.18) ou pourcentage (18) → pourcentage CRM. */
export function convertirTaux(taux: number | null): number | null {
  if (taux === null) return null;
  return taux <= 1 ? Math.round(taux * 100 * 1000) / 1000 : taux;
}
