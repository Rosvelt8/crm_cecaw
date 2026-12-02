/* eslint-disable @typescript-eslint/no-explicit-any -- propriétés GeoJSON hétérogènes, typées à l'usage */
import type { CartePoint, CartePolygone, IconeCarte, IconeInfo, InfoCarte, PopupCarte, TonCarte } from '@/components/map/types';
import { fcfa } from '@/components/ui/kpi';
import { formatDate, formatDateTime } from '@/lib/utils';

/**
 * Référentiel unique des marqueurs : un pictogramme et une couleur de base par type de point, une couleur
 * et un libellé par état. Utilisé par la carte, la légende et les filtres : ce qui est affiché est ce qui
 * est expliqué dans la légende.
 */

export type TypePoint =
  | 'agences' | 'points_collecte' | 'marches' | 'zones'
  | 'clients' | 'domiciles' | 'activites' | 'prospects' | 'localisations' | 'garanties'
  | 'credits' | 'impayes' | 'agents'
  | 'visites' | 'arrivees' | 'relances' | 'photos';

export interface DefinitionType {
  id: TypePoint;
  label: string;
  groupe: 'reseau' | 'clientele' | 'portefeuille' | 'terrain';
  couleur: string;
  icone: IconeCarte;
  /** Affiché par défaut sur la carte générale. */
  defaut?: boolean;
  /** Droit nécessaire pour proposer la couche (au-delà de `sig:VIEW`). */
  droit?: string;
}

export const TYPES: DefinitionType[] = [
  { id: 'agences', label: 'Agences', groupe: 'reseau', couleur: '#111827', icone: 'agence', defaut: true },
  { id: 'points_collecte', label: 'Points de collecte', groupe: 'reseau', couleur: '#0ea5e9', icone: 'collecte' },
  { id: 'marches', label: 'Marchés', groupe: 'reseau', couleur: '#d97706', icone: 'marche' },
  { id: 'zones', label: 'Zones et secteurs', groupe: 'reseau', couleur: '#6366f1', icone: 'zone', defaut: true },
  { id: 'clients', label: 'Clients', groupe: 'clientele', couleur: '#10b981', icone: 'client', defaut: true },
  { id: 'domiciles', label: 'Domiciles des clients', groupe: 'clientele', couleur: '#22c55e', icone: 'domicile' },
  { id: 'activites', label: 'Lieux d\'activité', groupe: 'clientele', couleur: '#8b5cf6', icone: 'activite' },
  { id: 'prospects', label: 'Prospects', groupe: 'clientele', couleur: '#f59e0b', icone: 'prospect' },
  { id: 'localisations', label: 'Autres localisations', groupe: 'clientele', couleur: '#14b8a6', icone: 'localisation' },
  { id: 'credits', label: 'Crédits en cours', groupe: 'portefeuille', couleur: '#3b82f6', icone: 'credit', droit: 'credit:VIEW' },
  { id: 'garanties', label: 'Garanties', groupe: 'portefeuille', couleur: '#0f766e', icone: 'garantie', droit: 'credit:VIEW' },
  { id: 'impayes', label: 'Impayés', groupe: 'portefeuille', couleur: '#ef4444', icone: 'impaye', droit: 'recouvrement:VIEW' },
  { id: 'agents', label: 'Agents', groupe: 'terrain', couleur: '#ec4899', icone: 'agent', defaut: true, droit: 'tracking:VIEW' },
  { id: 'visites', label: 'Visites de crédit', groupe: 'terrain', couleur: '#7c3aed', icone: 'visite', droit: 'credit:VIEW' },
  { id: 'arrivees', label: 'Passages de tournée', groupe: 'terrain', couleur: '#0891b2', icone: 'arrivee', droit: 'tournees:VIEW' },
  { id: 'relances', label: 'Visites de recouvrement', groupe: 'terrain', couleur: '#b91c1c', icone: 'relance', droit: 'recouvrement:VIEW' },
  { id: 'photos', label: 'Photos géolocalisées', groupe: 'terrain', couleur: '#64748b', icone: 'photo' },
];

export const GROUPES: Record<DefinitionType['groupe'], string> = { reseau: 'Réseau', clientele: 'Clientèle', portefeuille: 'Portefeuille', terrain: 'Terrain' };
export const TYPES_PAR_DEFAUT: TypePoint[] = TYPES.filter((t) => t.defaut).map((t) => t.id);
export const definitionType = (id: string) => TYPES.find((t) => t.id === id);

/** Couleur et libellé d'un état : la couleur de l'état prime sur celle du type (un client blacklisté est rouge, pas vert). */
export interface DefinitionEtat { label: string; couleur?: string; ton: TonCarte }
const ETATS: Record<string, DefinitionEtat> = {
  // Clients
  kyc_valide: { label: 'KYC validé', ton: 'bon' },
  kyc_en_cours: { label: 'KYC en cours', couleur: '#f59e0b', ton: 'alerte' },
  kyc_rejete: { label: 'KYC rejeté', couleur: '#ef4444', ton: 'mauvais' },
  kyc_absent: { label: 'Sans KYC', couleur: '#94a3b8', ton: 'neutre' },
  actif: { label: 'Actif', ton: 'bon' },
  inactif: { label: 'Inactif', couleur: '#94a3b8', ton: 'neutre' },
  blackliste: { label: 'Blacklisté', couleur: '#ef4444', ton: 'mauvais' },
  // Prospects
  nouveau: { label: 'Nouveau', ton: 'info' },
  contacte: { label: 'Contacté', couleur: '#fbbf24', ton: 'info' },
  interesse: { label: 'Intéressé', couleur: '#f97316', ton: 'bon' },
  negocie: { label: 'En négociation', couleur: '#ea580c', ton: 'alerte' },
  converti: { label: 'Converti', couleur: '#10b981', ton: 'bon' },
  perdu: { label: 'Perdu', couleur: '#94a3b8', ton: 'neutre' },
  // Crédits
  decaissee: { label: 'Décaissé, à jour', ton: 'bon' },
  en_analyse: { label: 'En analyse', couleur: '#f59e0b', ton: 'alerte' },
  soumise: { label: 'Soumise', couleur: '#f59e0b', ton: 'info' },
  approuvee: { label: 'Approuvée', couleur: '#22c55e', ton: 'bon' },
  cloturee: { label: 'Clôturé', couleur: '#94a3b8', ton: 'neutre' },
  retard_r1_30: { label: 'Retard 1–30 j', couleur: '#f59e0b', ton: 'alerte' },
  retard_r31_60: { label: 'Retard 31–60 j', couleur: '#f97316', ton: 'alerte' },
  retard_r61_90: { label: 'Retard 61–90 j', couleur: '#ef4444', ton: 'mauvais' },
  retard_r91_180: { label: 'Retard 91–180 j', couleur: '#b91c1c', ton: 'mauvais' },
  retard_r180_plus: { label: 'Retard > 180 j', couleur: '#7f1d1d', ton: 'mauvais' },
  // Impayés (classe de retard)
  r1_30: { label: '1–30 j', couleur: '#f59e0b', ton: 'alerte' },
  r31_60: { label: '31–60 j', couleur: '#f97316', ton: 'alerte' },
  r61_90: { label: '61–90 j', couleur: '#ef4444', ton: 'mauvais' },
  r91_180: { label: '91–180 j', couleur: '#b91c1c', ton: 'mauvais' },
  r180_plus: { label: '> 180 j', couleur: '#7f1d1d', ton: 'mauvais' },
  // Agents
  en_ligne: { label: 'En ligne', ton: 'bon' },
  hors_ligne: { label: 'Hors ligne', couleur: '#94a3b8', ton: 'neutre' },
  // Passages de tournée
  validee: { label: 'Présence validée', ton: 'bon' },
  non_validee: { label: 'Présence non validée', couleur: '#f59e0b', ton: 'alerte' },
  // Relances
  niveau_1: { label: 'Relance amiable', couleur: '#f59e0b', ton: 'alerte' },
  niveau_2: { label: 'Rappel formel', couleur: '#f97316', ton: 'alerte' },
  niveau_3: { label: 'Second avis', couleur: '#ef4444', ton: 'mauvais' },
  niveau_4: { label: 'Mise en demeure', couleur: '#7f1d1d', ton: 'mauvais' },
  // Localisations / garanties
  domicile: { label: 'Domicile', ton: 'info' },
  activite: { label: 'Activité', couleur: '#8b5cf6', ton: 'info' },
  garantie: { label: 'Garantie', couleur: '#0f766e', ton: 'info' },
  marche: { label: 'Marché', couleur: '#d97706', ton: 'info' },
  autre: { label: 'Autre', couleur: '#64748b', ton: 'neutre' },
  salaire: { label: 'Salaire', ton: 'info' }, immobilier: { label: 'Immobilier', ton: 'info' }, materiel: { label: 'Matériel', ton: 'info' },
  nantissement: { label: 'Nantissement', ton: 'info' }, depot_garantie: { label: 'Dépôt de garantie', ton: 'info' }, tiers_garant: { label: 'Tiers garant', ton: 'info' },
  // Marchés / zones
  grand: { label: 'Grand marché', ton: 'info' }, moyen: { label: 'Marché moyen', ton: 'info' }, petit: { label: 'Petit marché', ton: 'info' },
  zone: { label: 'Zone', ton: 'info' }, secteur: { label: 'Secteur', couleur: '#a855f7', ton: 'info' },
  image: { label: 'Photo', ton: 'neutre' }, document: { label: 'Document', ton: 'neutre' },
  visite: { label: 'Visite', ton: 'info' },
};
export const definitionEtat = (etat?: string): DefinitionEtat => (etat && ETATS[etat]) || { label: etat ? etat.replace(/_/g, ' ') : '', ton: 'neutre' };

/** Couleur effective d'un point : celle de son état si elle est définie, sinon celle de son type. */
export function couleurPoint(type: string, etat?: string): string {
  return definitionEtat(etat).couleur ?? definitionType(type)?.couleur ?? '#64748b';
}

/** États possibles d'un type, pour la légende (dans l'ordre où ils sont affichés). */
export const ETATS_PAR_TYPE: Partial<Record<TypePoint, string[]>> = {
  clients: ['kyc_valide', 'kyc_en_cours', 'kyc_rejete', 'kyc_absent', 'inactif', 'blackliste'],
  domiciles: ['kyc_valide', 'kyc_en_cours', 'kyc_absent', 'inactif', 'blackliste'],
  activites: ['kyc_valide', 'kyc_en_cours', 'kyc_absent', 'inactif', 'blackliste'],
  prospects: ['nouveau', 'contacte', 'interesse', 'negocie'],
  credits: ['decaissee', 'retard_r1_30', 'retard_r31_60', 'retard_r61_90', 'retard_r91_180', 'retard_r180_plus'],
  impayes: ['r1_30', 'r31_60', 'r61_90', 'r91_180', 'r180_plus'],
  agents: ['en_ligne', 'hors_ligne'],
  arrivees: ['validee', 'non_validee'],
  relances: ['niveau_1', 'niveau_2', 'niveau_3', 'niveau_4'],
  localisations: ['domicile', 'activite', 'garantie', 'marche', 'autre'],
  zones: ['zone', 'secteur'],
};

// ─── Construction des éléments de carte à partir des features GeoJSON ─────────

export interface FeaturePoint { type: 'Feature'; geometry: { type: string; coordinates: any }; properties: Record<string, any> & { type: TypePoint; id: number; etat?: string; libelle?: string; lien?: string | null } }

const itineraire = (lat: number, lng: number) => ({ label: 'Itinéraire', href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, externe: true, icone: 'itineraire' as const });
const appeler = (t?: string | null) => (t ? [{ label: 'Appeler', href: `tel:${String(t).replace(/\s+/g, '')}`, icone: 'appeler' as const }] : []);
const info = (icone: IconeInfo, label: string, valeur?: unknown): InfoCarte[] =>
  valeur === undefined || valeur === null || valeur === '' ? [] : [{ icone, label, valeur: String(valeur) }];

/** Fenêtre d'information d'un point, selon son type. */
export function popupDe(f: FeaturePoint, lat: number, lng: number): PopupCarte {
  const p = f.properties;
  const def = definitionType(p.type);
  const etat = definitionEtat(p.etat);
  const voir = (label: string) => (p.lien ? [{ label, href: p.lien, icone: 'voir' as const, principale: true }] : []);
  const base: PopupCarte = { titre: p.libelle ?? def?.label ?? '', sousTitre: def?.label, badges: etat.label ? [{ label: etat.label, ton: etat.ton }] : [], infos: [], actions: [] };
  switch (p.type) {
    case 'agences': return { ...base, infos: info('adresse', 'Ville', p.ville), actions: [...voir('Voir les agences'), itineraire(lat, lng)] };
    case 'points_collecte': return { ...base, infos: [...info('document', 'Code', p.code), ...info('agence', 'Agence', p.agence)], actions: [...voir("Voir l'organisation"), itineraire(lat, lng)] };
    case 'marches': return { ...base, infos: [...info('personne', 'Clients', p.nb_clients), ...info('personne', 'Collecteurs', p.nb_collecteurs)], actions: [...voir('Gérer les marchés'), itineraire(lat, lng)] };
    case 'clients': case 'domiciles': case 'activites':
      return {
        ...base, sousTitre: p.type === 'domiciles' ? 'Domicile du client' : p.type === 'activites' ? "Lieu d'activité" : 'Client',
        badges: [...base.badges!, ...(p.statut && p.statut !== 'actif' ? [{ label: definitionEtat(p.statut).label, ton: definitionEtat(p.statut).ton }] : [])],
        infos: [...info('telephone', 'Téléphone', p.telephone), ...info('adresse', 'Quartier', p.quartier), ...info('zone', 'Zone', p.zone), ...info('personne', 'Commercial', p.commercial), ...info('activite', 'Activité', p.activite), ...info('montant', 'Comptes / crédits', `${p.nb_comptes ?? 0} / ${p.nb_credits ?? 0}`)],
        actions: [...voir('Voir le client'), ...appeler(p.telephone), itineraire(lat, lng)],
      };
    case 'prospects': return { ...base, infos: [...info('telephone', 'Téléphone', p.telephone), ...info('adresse', 'Quartier', p.quartier), ...info('personne', 'Commercial', p.commercial)], actions: [...voir('Voir le prospect'), ...appeler(p.telephone), itineraire(lat, lng)] };
    case 'localisations': case 'garanties':
      return { ...base, sousTitre: p.garantie_id ? 'Garantie de crédit' : 'Localisation', infos: [...info('adresse', 'Adresse', p.adresse), ...info('document', 'Référence', p.reference), ...info('document', 'Description', p.description), ...info('heure', 'Relevée le', p.releve_at ? formatDate(p.releve_at) : undefined), ...(p.principale ? info('priorite', 'Principale', 'oui') : [])], actions: [...voir(p.garantie_id ? 'Voir le crédit' : 'Voir la fiche'), itineraire(lat, lng)] };
    case 'credits': return { ...base, infos: [...info('personne', 'Client', p.client), ...info('montant', 'Montant', p.montant ? fcfa(p.montant) : undefined), ...(p.jours_retard ? info('heure', 'Retard', `${p.jours_retard} j`) : [])], actions: [...voir('Voir le crédit'), ...(p.dossier_id ? [{ label: 'Dossier de recouvrement', href: `/dashboard/recouvrement/${p.dossier_id}`, icone: 'fiche' as const }] : []), itineraire(lat, lng)] };
    case 'impayes':
      return { ...base, badges: [{ label: `${p.jours_retard ?? 0} j de retard`, ton: etat.ton }, ...(p.statut ? [{ label: String(p.statut).replace(/_/g, ' '), ton: 'neutre' as const }] : [])], infos: [...info('personne', 'Client', p.client), ...info('montant', 'Impayé + pénalités', p.montant ? fcfa(p.montant) : undefined), ...info('personne', 'Chargé de recouvrement', p.agent), ...info('telephone', 'Téléphone', p.telephone)], actions: [...voir('Voir le dossier'), ...appeler(p.telephone), itineraire(lat, lng)] };
    case 'agents':
      return { ...base, sousTitre: `Agent ${p.matricule ?? ''}`.trim(), infos: [...info('activite', 'Type', p.type_agent), ...info('zone', 'Secteur', p.secteur), ...info('personne', 'Équipe', p.equipe), ...info('agence', 'Agence', p.agence), ...(p.derniere_position ? info('heure', 'Dernière position', p.minutes_depuis_position !== null && p.minutes_depuis_position < 60 ? `il y a ${p.minutes_depuis_position} min` : formatDateTime(p.derniere_position)) : [])], actions: [...voir("Fiche de l'agent"), { label: 'Suivi terrain', href: `/dashboard/collecte/terrain?agent=${p.id}`, icone: 'tournee' as const }, itineraire(lat, lng)] };
    case 'visites': return { ...base, infos: [...info('heure', 'Date', p.date ? formatDate(p.date) : undefined), ...info('personne', 'Par', p.par), ...info('photo', 'Photos', p.nb_photos), ...info('document', 'Compte rendu', p.compte_rendu)], actions: [...voir('Voir le crédit'), itineraire(lat, lng)] };
    case 'arrivees': return { ...base, infos: [...info('heure', 'Arrivée', p.arrivee_at ? formatDateTime(p.arrivee_at) : undefined), ...info('document', 'Tournée', p.tournee), ...info('document', 'Statut', p.statut)], actions: [...voir('Voir la tournée'), itineraire(lat, lng)] };
    case 'relances': return { ...base, infos: [...info('heure', 'Date', p.date ? formatDateTime(p.date) : undefined), ...info('personne', 'Par', p.par), ...info('document', 'Canal', p.canal), ...info('document', 'Résultat', p.resultat)], actions: [...voir('Voir le dossier'), itineraire(lat, lng)] };
    case 'photos': return { ...base, infos: [...info('heure', 'Prise le', p.pris_at ? formatDateTime(p.pris_at) : undefined), ...info('document', 'Catégorie', p.categorie)], actions: [...voir('Voir la fiche'), itineraire(lat, lng)] };
    default: return { ...base, actions: [...voir('Voir'), itineraire(lat, lng)] };
  }
}

export const idPoint = (type: string, id: number | string) => `${type}:${id}`;

/** Transforme la collection GeoJSON de `/sig/points` en points et polygones pour `Carte`. */
export function versElementsCarte(features: FeaturePoint[]): { points: CartePoint[]; polygones: CartePolygone[] } {
  const points: CartePoint[] = [];
  const polygones: CartePolygone[] = [];
  for (const f of features) {
    const p = f.properties;
    const def = definitionType(p.type);
    if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') {
      const polys: number[][][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const poly of polys) {
        polygones.push({
          anneau: poly[0].map(([lng, lat]) => [lat, lng] as [number, number]), couleur: couleurPoint(p.type, p.etat), titre: p.libelle,
          popup: { titre: p.libelle ?? '', sousTitre: definitionEtat(p.etat).label || def?.label, infos: [...info('personne', 'Clients', p.nb_clients), ...info('personne', 'Agents', p.nb_agents)], actions: p.lien ? [{ label: 'Gérer les zones', href: p.lien, icone: 'voir', principale: true }] : [] },
        });
      }
      continue;
    }
    if (f.geometry.type !== 'Point') continue;
    const [lng, lat] = f.geometry.coordinates as [number, number];
    points.push({
      id: idPoint(p.type, p.id), lat, lng, couleur: couleurPoint(p.type, p.etat), icone: def?.icone, groupe: p.type,
      texte: p.type === 'agents' ? p.initiales : undefined, pulse: p.type === 'agents' && p.etat === 'en_ligne',
      titre: p.libelle, popup: popupDe(f, lat, lng),
    });
  }
  return { points, polygones };
}
