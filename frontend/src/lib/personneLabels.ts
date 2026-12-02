import type { StatutClient, StatutProspect } from '@/types/personne';

/** Libellés et couleurs des statuts, partagés par les listes, les fiches et les formulaires. */
export const STATUT_CLIENT: Record<StatutClient, { label: string; color: string }> = {
  actif: { label: 'Actif', color: 'bg-emerald-100 text-emerald-700' },
  inactif: { label: 'Inactif', color: 'bg-slate-100 text-slate-600' },
  blackliste: { label: 'Blacklisté', color: 'bg-red-100 text-red-700' },
};

export const STATUT_PROSPECT: Record<StatutProspect, { label: string; color: string }> = {
  nouveau: { label: 'Nouveau', color: 'bg-slate-100 text-slate-700' },
  contacte: { label: 'Contacté', color: 'bg-blue-100 text-blue-700' },
  interesse: { label: 'Intéressé', color: 'bg-violet-100 text-violet-700' },
  negocie: { label: 'Négocié', color: 'bg-amber-100 text-amber-700' },
  converti: { label: 'Converti', color: 'bg-emerald-100 text-emerald-700' },
  perdu: { label: 'Perdu', color: 'bg-red-100 text-red-700' },
};

export const SITUATION_FAMILIALE: Record<string, string> = { celibataire: 'Célibataire', marie: 'Marié(e)', divorce: 'Divorcé(e)', veuf: 'Veuf / Veuve' };

export const VILLES_CAMEROUN = ['Douala', 'Yaoundé', 'Bafoussam', 'Garoua', 'Maroua', 'Bamenda', 'Ngaoundéré', 'Bertoua', 'Kribi', 'Limbe'];
export const SECTEURS_ACTIVITE = ['Agriculture', 'Commerce', 'Artisanat', 'Éducation', 'Santé', 'Transport', 'BTP', 'Administration', 'Industrie', 'Autre'];
export const TRANCHES_REVENUS = ['< 50 000 FCFA', '50 000 – 100 000 FCFA', '100 000 – 200 000 FCFA', '200 000 – 500 000 FCFA', '> 500 000 FCFA'];
export const TRANCHES_CA = ['< 5 000 000 FCFA', '5 000 000 – 20 000 000 FCFA', '20 000 000 – 50 000 000 FCFA', '50 000 000 – 100 000 000 FCFA', '> 100 000 000 FCFA'];
export const FORMES_JURIDIQUES = ['SA', 'SARL', 'SARLU', 'GIC', 'Coopérative', 'Établissement', 'ONG', 'Association', 'Autre'];

/** Nom affiché d'une personne physique ou morale. */
export const nomPersonne = (p: { typePersonne?: string; nom: string; prenom?: string | null }) => (p.typePersonne === 'morale' ? p.nom : `${p.prenom ?? ''} ${p.nom}`.trim());
export const initialesPersonne = (p: { typePersonne?: string; nom: string; prenom?: string | null }) => (p.typePersonne === 'morale' ? (p.nom?.[0] ?? '?') : `${p.prenom?.[0] ?? ''}${p.nom?.[0] ?? ''}`).toUpperCase();
