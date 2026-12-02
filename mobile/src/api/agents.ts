import { api } from './client';
import type { Agent } from '../types';

/** Fiche agent liee au compte connecte ; `null` si le compte n'en a pas (404). */
export async function findMyAgent(): Promise<Agent | null> {
  try {
    const { data: body } = await api.get('/agents/moi');
    return (body?.data as Agent) ?? null;
  } catch (e) {
    if ((e as { response?: { status?: number } })?.response?.status === 404) return null;
    throw e;
  }
}

/** Droits et perimetre calcules par le serveur pour le compte connecte. */
export async function mesDroits(): Promise<{ droits: string[]; roles: string[]; niveau: string; agent_id: number | null }> {
  const { data: body } = await api.get('/rbac/me');
  return body?.data ?? { droits: [], roles: [], niveau: 'propre', agent_id: null };
}

/** `releveAt` : heure réelle du relevé, pour qu'une position rejouée après une coupure garde sa date. */
export async function sendPosition(
  agentId: number,
  latitude: number,
  longitude: number,
  releveAt: string = new Date().toISOString(),
): Promise<void> {
  await api.patch(`/agents/${agentId}/position`, { latitude, longitude, releve_at: releveAt });
}
