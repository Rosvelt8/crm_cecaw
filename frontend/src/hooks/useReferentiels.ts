'use client';

import { useEffect, useState } from 'react';
import { agenceService } from '@/services/agenceService';
import { agentService } from '@/services/agentService';
import { userService } from '@/services/userService';
import { adminService, type MarcheRef, type SecteurRef, type ZoneRef } from '@/services/adminService';
import { fetchAllPages } from '@/lib/fetchAll';

/**
 * Listes de référence (agences, zones, agents, utilisateurs, marchés, secteurs) partagées par les
 * sélecteurs. Chargées une fois par session et par clé, déjà limitées au périmètre de l'utilisateur
 * par le serveur. `invaliderReferentiels()` après une création dans Paramètres.
 */

export interface AgenceRef { id: number; nom: string; code?: string | null }
export interface AgentRef { id: number; matricule: string; type?: string; utilisateur?: { id: number; prenom: string; nom: string; agence?: { id: number } | null } | null }
export interface UtilisateurRef { id: number; prenom: string; nom: string; email?: string; role?: string | { slug?: string }; agence_id?: number | null; agence?: { id: number } | null; agenceId?: number | null }

const cache = new Map<string, Promise<unknown>>();
export function invaliderReferentiels(prefixe?: string) {
  for (const k of [...cache.keys()]) if (!prefixe || k.startsWith(prefixe)) cache.delete(k);
}

function memo<T>(cle: string, charger: () => Promise<T>): Promise<T> {
  if (!cache.has(cle)) cache.set(cle, charger().catch((e) => { cache.delete(cle); throw e; }));
  return cache.get(cle) as Promise<T>;
}

export const referentiels = {
  agences: () => memo('agences', async () => (await agenceService.getAgences({ per_page: 100 })).data as AgenceRef[]),
  zones: (agenceId?: number) => memo(`zones:${agenceId ?? ''}`, () => adminService.zones(agenceId)),
  marches: (agenceId?: number) => memo(`marches:${agenceId ?? ''}`, () => adminService.marches(agenceId ? { agence_id: agenceId } : undefined)),
  secteurs: () => memo('secteurs', () => adminService.secteurs()),
  agents: (agenceId?: number) => memo(`agents:${agenceId ?? ''}`, () => fetchAllPages<AgentRef>((p) => agentService.getAgents(p), agenceId ? { agence_id: agenceId } : {})),
  utilisateurs: (agenceId?: number) => memo(`utilisateurs:${agenceId ?? ''}`, () => fetchAllPages<UtilisateurRef>((p) => userService.getUsers(p) as never, agenceId ? { agence_id: agenceId } : {})),
};

function useReferentiel<T>(cle: string, charger: () => Promise<T[]>, actif = true): { items: T[]; loading: boolean } {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(actif);
  useEffect(() => {
    if (!actif) return;
    let annule = false;
    setLoading(true);
    charger().then((l) => { if (!annule) setItems(l); }).catch(() => { if (!annule) setItems([]); }).finally(() => { if (!annule) setLoading(false); });
    return () => { annule = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, actif]);
  return { items, loading };
}

export const useAgences = (actif = true) => useReferentiel<AgenceRef>('agences', referentiels.agences, actif);
export const useZones = (agenceId?: number, actif = true) => useReferentiel<ZoneRef>(`zones:${agenceId ?? ''}`, () => referentiels.zones(agenceId), actif);
export const useMarches = (agenceId?: number, actif = true) => useReferentiel<MarcheRef>(`marches:${agenceId ?? ''}`, () => referentiels.marches(agenceId), actif);
export const useSecteurs = (actif = true) => useReferentiel<SecteurRef>('secteurs', referentiels.secteurs, actif);
export const useAgents = (agenceId?: number, actif = true) => useReferentiel<AgentRef>(`agents:${agenceId ?? ''}`, () => referentiels.agents(agenceId), actif);
export const useUtilisateurs = (agenceId?: number, actif = true) => useReferentiel<UtilisateurRef>(`utilisateurs:${agenceId ?? ''}`, () => referentiels.utilisateurs(agenceId), actif);
