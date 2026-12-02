// Backend roles (4 real roles)
export type BackendRole = 'admin' | 'manager' | 'backoffice' | 'agent';

// Rôle historique du compte. Les habilitations fines viennent des rôles CECAW 360 (R01 à R17), lus via /rbac/me.
export type UserRole = BackendRole;

export type UserStatus = 'actif' | 'inactif' | 'suspendu' | 'en_attente';

export interface Permission {
  id: number;
  name: string;
  slug: string;
  module: string;
  description?: string;
}

export interface Role {
  id: number;
  name: string;
  slug: UserRole;
  permissions: Permission[];
  users_count?: number;
  description?: string;
  color?: string;
}

export interface Agence {
  id: number;
  code?: string;
  nom: string;
  adresse?: string;
  ville?: string;
  telephone?: string;
  email?: string;
  responsable_id?: number;
  latitude?: number;
  longitude?: number;
  est_active?: boolean;
  created_at?: string;
}

export interface Equipe {
  id: number;
  nom: string;
  agence_id?: number;
  agence?: Agence;
  superviseur_id?: number;
  membres?: User[];
  objectif_mensuel?: number;
  created_at?: string;
}

import type { Produit, GroupeProduit } from './produit';

/**
 * User shape as returned by the backend, with role normalised into an object
 * so existing UI code that reads user.role.slug keeps working.
 */
export interface User {
  /** Authentification à deux facteurs activée. */
  mfa_actif?: boolean;
  id: number;
  nom: string;
  prenom: string;
  email: string;
  telephone?: string;
  photo_url?: string;
  /** Always an object with at minimum { slug }. Populated by mapBackendUser(). */
  role: Role;
  /** Derived from backend `actif` boolean */
  statut: UserStatus;
  /** Raw backend role string ('admin' | 'manager' | 'backoffice' | 'agent') */
  roleString?: BackendRole;
  /** Rôles RBAC (R01-R17) réellement affectés. Vide = permissions au repli du rôle historique. */
  rolesRbac?: { code: string; nom: string }[];
  fonction?: string | null;
  actif?: boolean;
  agence_id?: number;
  agence?: Agence;
  equipe_id?: number;
  equipe?: Equipe;
  derniere_connexion?: string;
  email_verified_at?: string;
  mfa_enabled?: boolean;
  created_at: string;
  updated_at?: string;
  full_name?: string;
  produits?: Produit[];
  produits_ids?: number[];
  groupes_produits?: GroupeProduit[];
  groupes_produits_ids?: number[];
}

export interface CreateUserPayload {
  nom: string;
  prenom: string;
  email: string;
  telephone?: string;
  /** Rôle historique, dérivé des rôles RBAC par le serveur s'il est absent. */
  role?: BackendRole;
  /** Rôles du référentiel (R01..R17) : au moins un à la création. */
  roles: string[];
  agence_id: number;
  equipe_id?: number;
  fonction?: string;
  actif?: boolean;
}

export interface UpdateUserPayload extends Partial<Omit<CreateUserPayload, 'role'>> {
  id: number;
  role?: BackendRole;
}
