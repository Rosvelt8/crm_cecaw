'use client';

import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/ui/table-pagination';
import { cn } from '@/lib/utils';

export interface ColonneTable<T> {
  id: string;
  titre: ReactNode;
  /** Rendu d'une cellule ; par défaut la propriété `id` de la ligne. */
  rendu?: (ligne: T) => ReactNode;
  alignement?: 'left' | 'right' | 'center';
  className?: string;
  /** Masquée sous la largeur `md` (colonnes secondaires). */
  secondaire?: boolean;
}

interface Props<T> {
  colonnes: ColonneTable<T>[];
  lignes: T[];
  cle: (ligne: T) => string | number;
  loading?: boolean;
  erreur?: string | null;
  vide?: ReactNode;
  onClicLigne?: (ligne: T) => void;
  /** Actions par ligne, affichées dans la dernière colonne (le clic n'ouvre pas la ligne). */
  actions?: (ligne: T) => ReactNode;
  pagination?: { page: number; totalPages: number; total: number; perPage: number; setPage: (p: number) => void };
  /** Contenu au-dessus du tableau (compteur, export…). */
  entete?: ReactNode;
  dense?: boolean;
  className?: string;
}

const ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

/**
 * Tableau de données unique du back-office : en-têtes homogènes, états chargement / erreur / vide,
 * ligne cliquable, colonne d'actions, pagination serveur. Chaque liste décrit ses colonnes, rien d'autre.
 */
export function DataTable<T>({ colonnes, lignes, cle, loading, erreur, vide = 'Aucun élément.', onClicLigne, actions, pagination, entete, dense, className }: Props<T>) {
  const nbColonnes = colonnes.length + (actions ? 1 : 0);
  const py = dense ? 'py-2' : 'py-3';
  return (
    <div className={cn('space-y-2', className)}>
      {entete}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                {colonnes.map((c) => (
                  <th key={c.id} className={cn('px-4 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground', ALIGN[c.alignement ?? 'left'], c.secondaire && 'hidden md:table-cell', c.className)}>{c.titre}</th>
                ))}
                {actions && <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && lignes.length === 0 ? (
                <tr><td colSpan={nbColonnes} className="py-16 text-center text-sm text-muted-foreground">Chargement…</td></tr>
              ) : erreur ? (
                <tr><td colSpan={nbColonnes} className="py-16 text-center text-sm text-destructive">{erreur}</td></tr>
              ) : lignes.length === 0 ? (
                <tr><td colSpan={nbColonnes} className="py-16 text-center text-sm text-muted-foreground">{vide}</td></tr>
              ) : lignes.map((l) => (
                <tr key={cle(l)} className={cn('transition-colors', onClicLigne && 'cursor-pointer hover:bg-muted/20', loading && 'opacity-60')} onClick={onClicLigne ? () => onClicLigne(l) : undefined}>
                  {colonnes.map((c) => (
                    <td key={c.id} className={cn('px-4', py, ALIGN[c.alignement ?? 'left'], c.secondaire && 'hidden md:table-cell', c.className)}>
                      {c.rendu ? c.rendu(l) : String((l as Record<string, unknown>)[c.id] ?? '—')}
                    </td>
                  ))}
                  {actions && <td className={cn('px-4', py)} onClick={(e) => e.stopPropagation()}><div className="flex items-center justify-end gap-1">{actions(l)}</div></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {pagination && <TablePagination {...pagination} />}
    </div>
  );
}

/** Pastille de statut, à partir d'un dictionnaire `{ code: { label, color } }`. */
export function Pastille({ code, dico }: { code: string; dico: Record<string, { label: string; color: string }> }) {
  const d = dico[code];
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold', d?.color ?? 'bg-gray-100 text-gray-600')}>{d?.label ?? code}</span>;
}
