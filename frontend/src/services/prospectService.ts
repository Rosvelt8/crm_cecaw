import apiClient from '@/lib/axios';
import { fetchAllPages } from '@/lib/fetchAll';
import type { FilterParams } from '@/types/api';

function buildParams(params: FilterParams) {
  const p: Record<string, string | number> = {};
  if (params.page)     p.page     = params.page;
  if (params.per_page) p.per_page = params.per_page;
  if (params.search)   p.search   = params.search;
  Object.entries(params).forEach(([k, v]) => {
    if (!['page', 'per_page', 'search'].includes(k) && v !== undefined) p[k] = v as string | number;
  });
  return p;
}

export const prospectService = {
  getProspects: async (params: FilterParams = {}) => {
    const { data: body } = await apiClient.get('/prospects', { params: buildParams(params) });
    return { data: body.data ?? [], meta: body.meta };
  },

  /** Toutes les pages agrégées — le backend plafonne `per_page` à 100. */
  getAllProspects: async (params: FilterParams = {}) => fetchAllPages(prospectService.getProspects, params),

  /** Compteurs par statut dans le périmètre de l'utilisateur (filtres de liste acceptés). */
  getStats: async (params: FilterParams = {}) => {
    const { data: body } = await apiClient.get('/prospects/stats', { params: buildParams(params) });
    return body.data as { total: number; par_statut: Record<string, number> };
  },

  getProspect: async (id: number | string) => {
    const { data: body } = await apiClient.get(`/prospects/${id}`);
    return body.data;
  },

  create: async (payload: Record<string, unknown>) => {
    const { data: body } = await apiClient.post('/prospects', payload);
    return body.data;
  },

  update: async (id: number | string, payload: Record<string, unknown>) => {
    const { data: body } = await apiClient.put(`/prospects/${id}`, payload);
    return body.data;
  },

  /** `donnees` (clés snake_case du client) complète la fiche lors d'une conversion ; le serveur crée le client. */
  updateStatut: async (id: number | string, statut: string, donnees: Record<string, unknown> = {}) => {
    const { data: body } = await apiClient.patch(`/prospects/${id}/statut`, { ...donnees, statut });
    return body.data;
  },

  remove: async (id: number | string) => {
    await apiClient.delete(`/prospects/${id}`);
  },

  uploadPJ: async (id: number | string, file: File, intitule?: string) => {
    const form = new FormData();
    form.append('fichier', file);
    if (intitule) form.append('intitule', intitule);
    const { data: body } = await apiClient.post(`/prospects/${id}/pieces-jointes`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return body.data;
  },

  deletePJ: async (prospectId: number | string, pjId: number | string) => {
    await apiClient.delete(`/prospects/${prospectId}/pieces-jointes/${pjId}`);
  },
};
