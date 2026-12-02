import { create } from 'zustand';
import { adminService } from '@/services/adminService';

export type NiveauPortee = 'global' | 'agence' | 'equipe' | 'propre';

interface PermissionsStore {
  droits: Set<string>;
  roles: string[];
  /** Périmètre des données calculé par le serveur : réseau, agence, équipes dirigées ou portefeuille propre. */
  niveau: NiveauPortee;
  estGlobal: boolean;
  agenceId: number | null;
  equipeId: number | null;
  equipeIds: number[];
  /** Fiche agent de terrain rattachée au compte, s'il en a une. */
  agentId: number | null;
  loaded: boolean;
  loading: boolean;
  charger: () => Promise<void>;
  reset: () => void;
}

const VIDE = { droits: new Set<string>(), roles: [] as string[], niveau: 'propre' as NiveauPortee, estGlobal: false, agenceId: null, equipeId: null, equipeIds: [] as number[], agentId: null };

/**
 * Droits effectifs et périmètre de l'utilisateur connecté, tels que calculés par le serveur.
 *
 * Ils ne servent qu'à afficher ou masquer menus et boutons : l'autorisation
 * réelle est toujours revérifiée par l'API, un droit masqué ici n'est donc pas
 * une protection mais un confort.
 */
export const usePermissionsStore = create<PermissionsStore>((set, get) => ({
  ...VIDE,
  loaded: false,
  loading: false,

  charger: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const moi = await adminService.moi();
      set({
        droits: new Set(moi.droits), roles: moi.roles,
        niveau: moi.niveau ?? 'propre', estGlobal: moi.est_global ?? moi.niveau === 'global',
        agenceId: moi.agence_id ?? null, equipeId: moi.equipe_id ?? null, equipeIds: moi.equipe_ids ?? [], agentId: moi.agent_id ?? null,
        loaded: true, loading: false,
      });
    } catch {
      // Serveur ancien sans /rbac/me, ou session expirée : on ne bloque pas l'interface.
      set({ ...VIDE, loaded: true, loading: false });
    }
  },

  reset: () => set({ ...VIDE, loaded: false, loading: false }),
}));
