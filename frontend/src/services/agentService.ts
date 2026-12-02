import apiClient from '@/lib/axios';
import { fetchAllPages } from '@/lib/fetchAll';
import type { FilterParams } from '@/types/api';

/**
 * Contrat backend (agents.controller.ts) — les corps de requête sont en snake_case,
 * alors que les réponses Prisma sont en camelCase (utilisateurId, dernierePositionAt).
 */
export interface AgentCreatePayload {
  utilisateur_id: number;
  matricule: string;
  secteur?: string;
  type?: 'commercial' | 'collecteur' | 'recouvrement' | 'mixte' | 'credit';
  code_core_banking?: string | null;
}

export type AgentUpdatePayload = Partial<Omit<AgentCreatePayload, 'utilisateur_id'>>;

export const agentService = {
  getAgents: async (params: FilterParams = {}) => {
    const { data: body } = await apiClient.get('/agents', { params });
    return { data: body.data ?? [], meta: body.meta };
  },

  /** Toutes les pages agrégées — le backend plafonne `per_page` à 100. */
  getAllAgents: async (params: FilterParams = {}) => fetchAllPages(agentService.getAgents, params),

  /**
   * Agents géolocalisés dans le périmètre de l'utilisateur (snake_case, `en_ligne` calculé par le
   * serveur) ; `meta.seuil_actif_min` est le seuil unique « agent actif ».
   */
  getTerrainAgents: async (agenceId?: number | string) => {
    const { data: body } = await apiClient.get('/agents/terrain', { params: agenceId ? { agence_id: agenceId } : {} });
    return {
      data: (body.data ?? []) as {
        id: number; matricule: string; secteur: string | null; latitude: string | number | null; longitude: string | number | null;
        derniere_position_at: string | null; en_ligne: boolean; minutes_depuis_position: number | null; initiales: string; nom: string; equipe: string | null; agence_id: number | null;
      }[],
      meta: (body.meta ?? {}) as { seuil_actif_min?: number },
    };
  },

  getAgent: async (id: number | string) => {
    const { data: body } = await apiClient.get(`/agents/${id}`);
    return body.data;
  },

  create: async (payload: AgentCreatePayload) => {
    const { data: body } = await apiClient.post('/agents', payload);
    return body.data;
  },

  update: async (id: number | string, payload: AgentUpdatePayload) => {
    const { data: body } = await apiClient.put(`/agents/${id}`, payload);
    return body.data;
  },

  remove: async (id: number | string) => {
    await apiClient.delete(`/agents/${id}`);
  },

  /** Trajet parcouru sur une journee (YYYY-MM-DD, defaut : aujourd'hui). */
  getTrajet: async (id: number | string, date?: string) => {
    const { data: body } = await apiClient.get(`/agents/${id}/trajet`, {
      params: date ? { date } : {},
    });
    return body.data as {
      agent_id: number;
      date: string;
      nb_points: number;
      distance_km: number;
      premier_point: string | null;
      dernier_point: string | null;
      points: { latitude: number; longitude: number; releve_at: string }[];
    };
  },

  /**
   * Itineraires de plusieurs agents sur une journee.
   * Sans `agentIds`, tous ceux ayant transmis un point ce jour-la.
   */
  getTrajets: async (date?: string, agentIds?: (number | string)[]) => {
    const params: Record<string, string> = {};
    if (date) params.date = date;
    if (agentIds?.length) params.agent_ids = agentIds.join(',');
    const { data: body } = await apiClient.get('/agents/trajets', { params });
    return body.data as {
      date: string;
      nb_agents: number;
      distance_totale_km: number;
      trajets: {
        agent_id: number;
        matricule: string;
        nom: string;
        nb_points: number;
        distance_km: number;
        premier_point: string | null;
        dernier_point: string | null;
        points: { latitude: number; longitude: number; releve_at: string }[];
      }[];
    };
  },

  updatePosition: async (id: number | string, latitude: number, longitude: number) => {
    const { data: body } = await apiClient.patch(`/agents/${id}/position`, { latitude, longitude });
    return body.data;
  },
};
