'use client';

import type { ReactNode } from 'react';
import { usePermissionsStore } from '@/stores/usePermissionsStore';
import { useAgences, useAgents, useMarches, useSecteurs, useUtilisateurs, useZones, type UtilisateurRef } from '@/hooks/useReferentiels';
import { cn } from '@/lib/utils';

/**
 * Sélecteurs partagés des référentiels. Même apparence partout, listes chargées une fois, et un
 * sélecteur d'agence qui disparaît quand l'utilisateur n'a qu'une agence (le serveur filtre déjà).
 * Valeur `''` = « tous » (filtre) ou « aucun » (formulaire) ; `onChange` renvoie `''` ou l'identifiant.
 */

interface BaseProps {
  value: string | number | null | undefined;
  onChange: (v: string) => void;
  /** Libellé de l'option vide (« Toutes les agences », « Non assigné »…). */
  vide?: ReactNode | null;
  disabled?: boolean;
  className?: string;
  required?: boolean;
  id?: string;
}

const classe = 'h-10 w-full rounded-lg border bg-background px-3 text-sm disabled:opacity-60';

function SelectBase({ value, onChange, vide, disabled, className, required, id, options, loading }: BaseProps & { options: { v: number | string; l: string }[]; loading?: boolean }) {
  return (
    <select id={id} className={cn(classe, className)} value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value)} disabled={disabled || loading} required={required}>
      {vide !== null && <option value="">{loading ? 'Chargement…' : vide ?? '—'}</option>}
      {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
    </select>
  );
}

/** Agences du périmètre. Hors niveau global, rend `null` (sauf `toujours`) : l'utilisateur n'a qu'une agence. */
export function SelectAgence({ toujours, ...p }: BaseProps & { toujours?: boolean }) {
  const { estGlobal } = usePermissionsStore();
  const { items, loading } = useAgences(estGlobal || !!toujours);
  if (!estGlobal && !toujours) return null;
  return <SelectBase {...p} vide={p.vide ?? 'Toutes les agences'} loading={loading} options={items.map((a) => ({ v: a.id, l: a.nom }))} />;
}

export function SelectZone({ agenceId, ...p }: BaseProps & { agenceId?: number | string | null }) {
  const { items, loading } = useZones(agenceId ? Number(agenceId) : undefined);
  return <SelectBase {...p} vide={p.vide ?? 'Toutes les zones'} loading={loading} options={items.map((z) => ({ v: z.id, l: `${z.nom}${z.type === 'secteur' ? ' (secteur)' : ''}` }))} />;
}

export function SelectMarche({ agenceId, ...p }: BaseProps & { agenceId?: number | string | null }) {
  const { items, loading } = useMarches(agenceId ? Number(agenceId) : undefined);
  return <SelectBase {...p} vide={p.vide ?? 'Aucun marché'} loading={loading} options={items.filter((m) => m.actif !== false).map((m) => ({ v: m.id, l: m.nom }))} />;
}

/** Secteur d'activité du référentiel (Paramètres › Organisation) ; `onChange` du métier remis à vide par l'appelant. */
export function SelectSecteur(p: BaseProps) {
  const { items, loading } = useSecteurs();
  return <SelectBase {...p} vide={p.vide ?? 'Aucun secteur'} loading={loading} options={items.filter((s) => s.actif).map((s) => ({ v: s.id, l: s.nom }))} />;
}

export function SelectMetier({ secteurId, ...p }: BaseProps & { secteurId?: number | string | null }) {
  const { items, loading } = useSecteurs();
  const secteur = items.find((s) => String(s.id) === String(secteurId ?? ''));
  const metiers = secteur ? secteur.metiers : items.flatMap((s) => s.metiers);
  return <SelectBase {...p} vide={p.vide ?? 'Aucun métier'} loading={loading} disabled={p.disabled || (!!secteurId && metiers.length === 0)} options={metiers.filter((m) => (m as { actif?: boolean }).actif !== false).map((m) => ({ v: m.id, l: m.nom }))} />;
}

/** Fiches Agent (collecteurs, recouvreurs…) du périmètre, filtrables par agence. */
export function SelectAgent({ agenceId, type, ...p }: BaseProps & { agenceId?: number | string | null; type?: string | string[] }) {
  const { items, loading } = useAgents(agenceId ? Number(agenceId) : undefined);
  const types = type ? (Array.isArray(type) ? type : [type]) : null;
  return <SelectBase {...p} vide={p.vide ?? 'Tous les agents'} loading={loading} options={items.filter((a) => !types || !a.type || types.includes(a.type)).map((a) => ({ v: a.id, l: a.utilisateur ? `${a.utilisateur.prenom} ${a.utilisateur.nom}` : a.matricule }))} />;
}

const roleDe = (u: UtilisateurRef) => (typeof u.role === 'string' ? u.role : u.role?.slug ?? '');

/**
 * Comptes utilisateurs du périmètre, filtrables par agence et par rôle historique. `supplementaire`
 * garde proposé un utilisateur déjà rattaché même s'il n'est plus dans la liste (fiche en édition).
 */
export function SelectUtilisateur({ agenceId, roles, supplementaire, ...p }: BaseProps & { agenceId?: number | string | null; roles?: string[]; supplementaire?: { id: number; prenom: string; nom: string } | null }) {
  const { items, loading } = useUtilisateurs(agenceId ? Number(agenceId) : undefined);
  const liste = items.filter((u) => !roles || roles.includes(roleDe(u)));
  const options = liste.map((u) => ({ v: u.id, l: `${u.prenom} ${u.nom}` }));
  if (supplementaire && !liste.some((u) => u.id === supplementaire.id)) options.unshift({ v: supplementaire.id, l: `${supplementaire.prenom} ${supplementaire.nom}` });
  return <SelectBase {...p} vide={p.vide ?? 'Tous les utilisateurs'} loading={loading} options={options} />;
}
