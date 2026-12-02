/* eslint-disable @typescript-eslint/no-explicit-any -- réponses d'API volumineuses : typées à l'usage dans chaque page */
import apiClient from '@/lib/axios';
import { donnees } from '@/lib/apiHelpers';

type Q = Record<string, unknown>;
const get = async <T = any>(url: string, params?: Q) => donnees<T>(await apiClient.get(url, { params }));
const post = async <T = any>(url: string, body?: unknown) => donnees<T>(await apiClient.post(url, body));
const put = async <T = any>(url: string, body?: unknown) => donnees<T>(await apiClient.put(url, body));
const del = async (url: string) => { await apiClient.delete(url); };
/** Listes paginées : renvoie aussi `meta`. */
const liste = async <T = any>(url: string, params?: Q) => {
  const { data: b } = await apiClient.get(url, { params });
  return { items: (b.data ?? []) as T[], meta: (b.meta ?? {}) as { page?: number; per_page?: number; total?: number; non_lues?: number } };
};

// ── Recouvrement ────────────────────────────────────────────────────────────
export const recouvrementApi = {
  tableau: (agence_id?: number) => get('/recouvrement/tableau-de-bord', { agence_id }),
  lister: (p: Q) => liste('/recouvrement', p),
  obtenir: (id: number | string) => get(`/recouvrement/${id}`),
  detecter: () => post('/recouvrement/detection'),
  assigner: (id: number, agent_id: number) => put(`/recouvrement/${id}/agent`, { agent_id }),
  relancer: (id: number, b: Q) => post(`/recouvrement/${id}/relances`, b),
  promesse: (id: number, b: Q) => post(`/recouvrement/${id}/promesses`, b),
  traiterPromesse: (id: number, pid: number, b: Q) => put(`/recouvrement/${id}/promesses/${pid}`, b),
  plan: (id: number, b: Q) => post(`/recouvrement/${id}/plans`, b),
  validerPlan: (id: number, planId: number) => post(`/recouvrement/${id}/plans/${planId}/valider`),
  escalade: (id: number, b: Q) => post(`/recouvrement/${id}/escalade`, b),
  localiser: (id: number, latitude: number, longitude: number) => put(`/recouvrement/${id}/localisation`, { latitude, longitude }),
  // Encaissements (remboursement ou avance) depuis le dossier, aperçu avant confirmation, historique.
  simulerEncaissement: (id: number, b: Q) => post(`/recouvrement/${id}/encaissements?simuler=true`, b),
  encaisser: (id: number, b: Q) => post(`/recouvrement/${id}/encaissements`, b),
  historique: (id: number, p: Q) => liste(`/recouvrement/${id}/historique`, p),
  encaissements: (p: Q) => liste('/recouvrement/encaissements', p) as Promise<{ items: any[]; meta: { page?: number; per_page?: number; total?: number; total_montant?: number } }>,
};

// ── Tournées et terrain ─────────────────────────────────────────────────────
export const tourneesApi = {
  lister: (p: Q) => get('/tournees', p),
  obtenir: (id: number | string) => get(`/tournees/${id}`),
  comparaison: (id: number | string) => get(`/tournees/${id}/comparaison`),
  generer: (b: Q) => post('/tournees/generer', b),
  planifier: (b: Q) => post('/tournees', b),
  optimiser: (id: number) => post(`/tournees/${id}/optimiser`),
  annuler: (id: number, motif: string) => post(`/tournees/${id}/annuler`, { motif }),
  arbitrer: (visiteId: number, choix: 'serveur' | 'appareil') => post(`/tournees/visites/${visiteId}/arbitrage`, { choix }),
  arrets: (agent_id: number, date: string) => get('/tournees/suivi/arrets', { agent_id, date }),
  horsZone: () => get('/tournees/suivi/hors-zone'),
};

// ── Collecte ────────────────────────────────────────────────────────────────
export const collecteApi = {
  journees: (p: Q) => liste('/collecte/journees', p),
  journee: (id: number | string) => get(`/collecte/journees/${id}`),
  cloturer: (id: number, motif?: string) => post(`/collecte/journees/${id}/cloturer`, { motif }),
  controler: (id: number, decision: 'controlee' | 'rejetee', commentaire?: string) => post(`/collecte/journees/${id}/controle`, { decision, commentaire }),
  rouvrir: (id: number) => post(`/collecte/journees/${id}/rouvrir`),
  rapprocher: (id: number, montant_verse: number) => post(`/collecte/journees/${id}/rapprochement`, { montant_verse }),
  portefeuille: (agentId: number) => get(`/collecte/portefeuilles/${agentId}`),
  definirPortefeuille: (agentId: number, client_ids: number[]) => put(`/collecte/portefeuilles/${agentId}`, { client_ids }),
};

// ── SIG et territoire ───────────────────────────────────────────────────────
export interface FiltresPoints {
  types: string[];
  agence_id?: number; zone_id?: number; agent_id?: number; utilisateur_id?: number; client_id?: number;
  search?: string; statut?: string; kyc?: 'valide' | 'en_cours' | 'rejete' | 'absent'; retard_min?: number; actif?: boolean;
  date_debut?: string; date_fin?: string;
}
export interface MetaPoints { seuil_actif_min: number; par_type: Record<string, number>; tronques: string[]; agence_id: number | null; niveau: 'global' | 'agence' | 'equipe' | 'propre' }

export const sigApi = {
  /** Collection GeoJSON unifiée et filtrée (Lot 4) ; `meta` porte le seuil « actif » et les comptes par type. */
  points: async (f: FiltresPoints) => {
    const { types, ...reste } = f;
    const params: Q = { types: types.join(',') };
    for (const [k, v] of Object.entries(reste)) if (v !== undefined && v !== null && v !== '') params[k] = v;
    const { data: b } = await apiClient.get('/sig/points', { params });
    return { collection: b.data as { type: 'FeatureCollection'; features: any[] }, meta: b.meta as MetaPoints };
  },
  couches: (couches: string[], agence_id?: number) => get('/sig/couches', { couches: couches.join(','), agence_id }),
  analyse: (agence_id?: number) => get('/sig/territoire/analyse', { agence_id }),
  couverture: (agence_id?: number) => get('/sig/territoire/couverture-agences', { agence_id }),
  decoupage: (b: Q) => post('/sig/territoire/decoupage', b),
};

// ── Notifications et communication ──────────────────────────────────────────
export const notificationsApi = {
  lister: (p: Q) => liste('/notifications', p),
  nonLues: async () => (await get<{ non_lues: number }>('/notifications/non-lues')).non_lues,
  lire: (id: number) => post(`/notifications/${id}/lu`),
  toutLire: () => post('/notifications/lues'),
  supprimer: (id: number) => del(`/notifications/${id}`),
};
export const communicationApi = {
  declencheurs: () => get('/communication/declencheurs'),
  modifierDeclencheur: (id: number, b: Q) => put(`/communication/declencheurs/${id}`, b),
  sms: (statut?: string) => get('/communication/sms', { statut }),
  traiterSms: () => post('/communication/sms/traiter'),
  renvoyerSms: (id: number) => post(`/communication/sms/${id}/renvoyer`),
  basculerWhatsapp: (actif: boolean) => put('/communication/whatsapp', { actif }),
};
export const calendrierApi = {
  lister: (p?: { type?: string; annee?: number }) => get<any[]>('/calendrier', p),
  creer: (b: Q) => post('/calendrier', b),
  modifier: (id: number, b: Q) => put(`/calendrier/${id}`, b),
  supprimer: (id: number) => del(`/calendrier/${id}`),
};
export const campagnesApi = {
  lister: (statut?: string, p: Q = {}) => get<any[]>('/campagnes', { statut, ...p }),
  obtenir: (id: number | string) => get(`/campagnes/${id}`),
  creer: (b: Q) => post('/campagnes', b),
  modifier: (id: number | string, b: Q) => put(`/campagnes/${id}`, b),
  supprimer: (id: number | string) => del(`/campagnes/${id}`),
  lancer: (id: number | string) => post(`/campagnes/${id}/lancer`),
  cloturer: (id: number | string) => post(`/campagnes/${id}/cloturer`),
  annuler: (id: number | string) => post(`/campagnes/${id}/annuler`),
  apercuCibles: (criteres: Q) => post<{ nb_cibles_estime: number }>('/campagnes/apercu-cibles', { criteres }),
  personnel: (search: string) => get<any[]>('/campagnes/personnel', { search }),
  /** Entonnoir de conversion (Lot 15) : ciblés → atteints → prospects créés → convertis → demandes → accordées. */
  funnel: (id: number | string) => get<{ cibles: number; atteints: number; prospects_crees: number; convertis: number; demandes_creees: number; accordees: number }>(`/campagnes/${id}/funnel`),
  evolution: (id: number | string) => get<{ semaine: string; envois: number; prospects: number; demandes: number; montant_decaisse: number }[]>(`/campagnes/${id}/evolution`),
  evaluation: (p: Q) => get<{ campagnes: any[]; totaux: any }>('/campagnes/evaluation', p),
  cibles: (id: number | string, p: Q) => liste(`/campagnes/${id}/cibles`, p),
  ajouterCibles: (id: number | string, b: { client_ids?: number[]; prospect_ids?: number[]; note?: string }) => post(`/campagnes/${id}/cibles`, b),
  retirerCible: (id: number | string, cibleId: number) => del(`/campagnes/${id}/cibles/${cibleId}`),
  membres: (id: number | string, membres: { utilisateur_id: number; role: string }[]) => put(`/campagnes/${id}/membres`, { membres }),
  lierObjectifs: (id: number | string, objectif_ids: number[]) => post(`/campagnes/${id}/objectifs`, { objectif_ids }),
  delierObjectif: (id: number | string, objectifId: number) => del(`/campagnes/${id}/objectifs/${objectifId}`),
};

// ── Calendrier des opérations (agrégé depuis les modules) ───────────────────
export interface ElementAgenda { id: string; source: string; titre: string; debut: string; fin?: string | null; details?: string; lien?: string; statut?: string }
export const agendaApi = {
  sources: () => get<string[]>('/agenda/sources'),
  lister: (debut: string, fin: string, sources?: string[]) => get<ElementAgenda[]>('/agenda', { debut, fin, sources: sources?.join(',') }),
};
export const integrationApi = {
  webhooks: () => get('/integration/webhooks'),
  creerWebhook: (b: Q) => post('/integration/webhooks', b),
  modifierWebhook: (id: number, b: Q) => put(`/integration/webhooks/${id}`, b),
  supprimerWebhook: (id: number) => del(`/integration/webhooks/${id}`),
  testerWebhook: (id: number) => post(`/integration/webhooks/${id}/test`),
  journal: (p: Q) => liste('/integration/journal-echanges', p),
};

// ── Synchronisation core banking (Lot 6) ────────────────────────────────────
export interface ChampDictionnaire { nom: string; type: string; obligatoire: boolean; description: string; exemple: string; valeurs?: string[]; cible: string }
export interface TableDictionnaire { table: string; libelle: string; modele: string; cle: string; description: string; champs: ChampDictionnaire[] }
export interface Dictionnaire {
  ordre_import: string[]; format: Record<string, string>;
  periodicites_crm: { code: string; libelle: string }[]; correspondances_periodicite: Record<string, string>; tables: TableDictionnaire[];
}
export const synchroApi = {
  dictionnaire: () => get<Dictionnaire>('/synchro/dictionnaire'),
  templates: () => get<{ table: string; libelle: string; fichier: string; nb_champs: number; cle: string }[]>('/synchro/templates'),
  /** Chemins à passer à `telecharger()` (fichiers protégés par le jeton). */
  cheminTemplate: (table: string) => `/synchro/templates/${table}.csv`,
  cheminDictionnaireCsv: () => '/synchro/dictionnaire.csv',
  importer: (source: string, table: string, fichier: File) => { const fd = new FormData(); fd.append('source', source); fd.append('table', table); fd.append('fichier', fichier); return post<ImportSynchro>('/synchro/imports', fd); },
  imports: () => get<ImportSynchro[]>('/synchro/imports'),
  import: (id: number) => get<ImportSynchro>(`/synchro/imports/${id}`),
  executer: (dossier?: string) => post('/synchro/executer', dossier ? { dossier } : {}),
};
export interface RapportImport {
  lues: number; importees: number; creees: number; mises_a_jour: number; rattachees: number; rejetees: number;
  rejets: { ligne: number; id: string | null; raison: string }[]; jointures_manquantes: Record<string, number>; avertissements: Record<string, number>; colonnes_inconnues: string[]; erreur?: string;
}
export interface ImportSynchro {
  id: number; source: string; table: string; fichier: string; statut: 'en_cours' | 'termine' | 'echec';
  lignesLues: number; lignesImportees: number; lignesRejetees: number; rapport?: RapportImport | null; createdAt: string; termineAt: string | null; lancePar?: { prenom: string; nom: string } | null;
}

// ── Comptabilité ────────────────────────────────────────────────────────────
export const comptaApi = {
  plan: () => get('/comptabilite/plan'),
  journal: (p: Q) => liste('/comptabilite/journal', p),
  balance: (p: Q) => get('/comptabilite/balance', p),
  grandLivre: (compte: string, p: Q) => get('/comptabilite/grand-livre', { compte, ...p }),
  etats: (p: Q) => get('/comptabilite/etats', p),
  ecriture: (b: Q) => post('/comptabilite/ecritures', b),
  annulerEcriture: (id: number, motif: string) => post(`/comptabilite/ecritures/${id}/annuler`, { motif }),
  periodes: () => get('/comptabilite/periodes'),
  cloturer: (periode: string) => post(`/comptabilite/periodes/${periode}/cloturer`),
  rouvrir: (periode: string, motif: string) => post(`/comptabilite/periodes/${periode}/rouvrir`, { motif }),
  pousser: () => post('/comptabilite/export/pousser'),
  importerReleve: (b: Q) => post('/comptabilite/releves', b),
  releves: () => get('/comptabilite/releves'),
  releve: (id: number | string) => get(`/comptabilite/releves/${id}`),
  rapprocher: (id: number) => post(`/comptabilite/releves/${id}/rapprocher`),
  lierLigne: (id: number, b: Q) => put(`/comptabilite/releves/lignes/${id}`, b),
};

// ── Conformité ──────────────────────────────────────────────────────────────
export const conformiteApi = {
  resume: () => get('/conformite/resume'),
  alertes: (p: Q) => liste('/conformite/alertes', p),
  traiter: (id: number, b: Q) => post(`/conformite/alertes/${id}/traiter`, b),
  analyser: () => post('/conformite/analyse'),
  listes: (p: Q) => liste('/conformite/listes', p),
  ajouterEntree: (b: Q) => post('/conformite/listes', b),
  supprimerEntree: (id: number) => del(`/conformite/listes/${id}`),
  importer: (csv: string) => post('/conformite/listes/import', { csv }),
  verifier: (b: Q) => post('/conformite/verification', b),
};

// ── Administration, sécurité, analytique ────────────────────────────────────
export const administrationApi = {
  parametres: () => get('/administration/parametres'),
  definir: (cle: string, valeur: unknown) => put(`/administration/parametres/${cle}`, { valeur }),
  reinitialiser: (cle: string) => del(`/administration/parametres/${cle}`),
  taches: () => get('/administration/taches'),
  executerTache: (nom: string) => post(`/administration/taches/${nom}/executer`),
};
export const securiteApi = {
  etat: () => get('/securite/etat'),
  utilisateurs: () => get('/securite/utilisateurs'),
  debloquer: (id: number) => post(`/securite/utilisateurs/${id}/debloquer`),
  reinitialiserMfa: (id: number) => post(`/securite/utilisateurs/${id}/reinitialiser-mfa`),
  sauvegardes: () => get('/securite/sauvegardes'),
  verifierSauvegardes: () => post('/securite/sauvegardes/verifier'),
  sauvegarder: () => post('/securite/sauvegardes'),
};
export const analytiqueApi = {
  credit: (p: Q) => get('/analytique/credit', p),
  recouvrement: (p: Q) => get('/analytique/recouvrement', p),
  zones: (p: Q) => get('/analytique/zones', p),
  agences: (p: Q) => get('/analytique/agences', p),
  produits: (p: Q) => get('/analytique/produits', p),
};
export const objectifsApi = {
  recalculer: () => post('/objectifs/recalculer'),
  /** Projection de tendance et cible réajustée suggérée (compléments stratégiques, point 14). */
  projection: (id: number) => get<{ jours_ecoules: number; jours_totaux: number; rythme_journalier: number; projection_fin_periode: number; ecart_projete_pct: number | null; cible_suggeree: number | null }>(`/objectifs/${id}/projection`),
};
