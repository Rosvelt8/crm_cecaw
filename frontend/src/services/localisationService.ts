import apiClient from '@/lib/axios';
import { donnees } from '@/lib/apiHelpers';

/** Localisations multiples d'une entité (Lot 2) : domicile, activité, garantie, marché… */
export type TypeLocalisation = 'domicile' | 'activite' | 'garantie' | 'marche' | 'autre';
export type SourceLocalisation = 'gps_mobile' | 'saisie_web' | 'import' | 'visite';

export type Rattachement =
  | { client_id: number } | { prospect_id: number } | { garantie_id: number } | { point_service_id: number } | { marche_id: number };

export interface Localisation {
  id: number; type: TypeLocalisation; latitude: string | number; longitude: string | number;
  adresse: string | null; libelle: string | null; precisionM: number | null; source: SourceLocalisation; principale: boolean;
  zoneId: number | null; zone?: { id: number; nom: string } | null; photoId: number | null;
  relevePar?: { id: number; prenom: string; nom: string } | null; releveAt: string; createdAt: string;
}

export interface CorpsLocalisation {
  type: TypeLocalisation; latitude: number; longitude: number;
  adresse?: string | null; libelle?: string | null; precision_m?: number | null; source?: SourceLocalisation; principale?: boolean; photo_id?: number | null;
}

export const TYPES_LOCALISATION: { v: TypeLocalisation; l: string }[] = [
  { v: 'domicile', l: 'Domicile' }, { v: 'activite', l: "Lieu d'activité" }, { v: 'garantie', l: 'Garantie' }, { v: 'marche', l: 'Marché' }, { v: 'autre', l: 'Autre' },
];

export const localisationService = {
  lister: async (r: Rattachement) => donnees<Localisation[]>(await apiClient.get('/localisations', { params: r })),
  ajouter: async (r: Rattachement, c: CorpsLocalisation) => donnees<Localisation>(await apiClient.post('/localisations', { ...r, ...c })),
  supprimer: async (id: number) => { await apiClient.delete(`/localisations/${id}`); },
};
