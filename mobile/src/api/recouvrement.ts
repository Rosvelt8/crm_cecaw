import { api } from './client';
import type { DossierRecouvrement, CorpsEncaissement, EntreeHistorique } from '../types';

/** Dossiers de recouvrement visibles par l'agent connecte (le serveur applique son perimetre). */
export async function mesDossiers(): Promise<DossierRecouvrement[]> {
  const all: DossierRecouvrement[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const { data: body } = await api.get('/recouvrement', { params: { page, per_page: 100 } });
    const rows: DossierRecouvrement[] = body?.data ?? [];
    all.push(...rows);
    if (rows.length < 100) break;
  }
  return all;
}

export async function getDossier(id: number): Promise<DossierRecouvrement> {
  const { data: body } = await api.get(`/recouvrement/${id}`);
  return body?.data;
}

export async function simulerEncaissement(id: number, corps: CorpsEncaissement): Promise<ApercuImputation> {
  const { data: body } = await api.post(`/recouvrement/${id}/encaissements`, corps, { params: { simuler: 'true' } });
  return body?.data;
}

export interface ApercuImputation {
  type: 'echeance' | 'avance';
  lignes: { numero: number; type: string; montant: number; soldee: boolean }[];
  surplus: number;
  echu: number;
  plafond: number;
  resteDuApres: number;
}

export interface ResultatEncaissement {
  montant: number;
  type: 'echeance' | 'avance';
  solde_restant: number | null;
  cloture: boolean;
  deja_enregistre?: boolean;
}

export async function encaisser(id: number, corps: CorpsEncaissement): Promise<ResultatEncaissement> {
  const { data: body } = await api.post(`/recouvrement/${id}/encaissements`, corps);
  return body?.data;
}

export async function historique(id: number): Promise<EntreeHistorique[]> {
  const { data: body } = await api.get(`/recouvrement/${id}/historique`, { params: { per_page: 100 } });
  return body?.data ?? [];
}
