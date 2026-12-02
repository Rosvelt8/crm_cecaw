import apiClient from '@/lib/axios';
import type { FilterParams } from '@/types/api';

export const compteService = {
  getCompte: async (id: number | string) => {
    const { data: body } = await apiClient.get(`/comptes/${id}`);
    return body.data;
  },

  /**
   * Depot ou retrait.
   *
   * Il n'existe pas d'endpoint `/depot` ni `/retrait` : les deux passent par
   * la meme ecriture, distinguee par `type`. `agent_id` designe l'agent
   * collecteur ; la colonne est non nulle en base et sert de piste d'audit,
   * le back-office doit donc toujours preciser au nom de qui l'operation est
   * enregistree.
   */
  transaction: async (
    id: number | string,
    payload: { type: 'credit' | 'debit'; montant: number; motif?: string; agent_id: number; client_uid?: string },
  ) => {
    const { data: body } = await apiClient.post(`/comptes/${id}/transactions`, payload);
    return body.data;
  },

  /**
   * Seule modification exposee par le backend : le statut du compte.
   * `PUT /comptes/:id` n'existe pas et renvoyait 404.
   */
  updateStatut: async (id: number | string, statut: string) => {
    const { data: body } = await apiClient.patch(`/comptes/${id}/statut`, { statut });
    return body.data;
  },

  /** Refuse par le backend (409) si le compte porte des ecritures ou un solde. */
  remove: async (id: number | string) => {
    await apiClient.delete(`/comptes/${id}`);
  },

  getTransactions: async (id: number | string, params: FilterParams = {}) => {
    const { data: body } = await apiClient.get(`/comptes/${id}/transactions`, { params });
    return { data: body.data ?? [], meta: body.meta };
  },

  /** Objectif d'épargne (compléments stratégiques, point 10) : purement déclaratif. `montant: null` l'efface. */
  definirObjectifEpargne: async (id: number | string, montant: number | null, date: string | null) => {
    const { data: body } = await apiClient.patch(`/comptes/${id}/objectif-epargne`, { montant, date });
    return body.data;
  },

  getAnalyseEpargne: async (id: number | string) => {
    const { data: body } = await apiClient.get(`/comptes/${id}/analyse-epargne`);
    return body.data as {
      solde: number; objectif_montant: number | null; objectif_date: string | null; progression_pct: number | null;
      nb_versements: number; montant_moyen_versement: number; regularite_pct: number;
    };
  },
};
