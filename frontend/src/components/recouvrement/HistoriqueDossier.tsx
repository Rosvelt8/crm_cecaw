'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { fcfa } from '@/components/ui/kpi';
import { formatDateTime } from '@/lib/utils';
import { TYPES_HISTORIQUE } from '@/lib/recouvrementLabels';

export interface EntreeHistorique {
  date: string;
  type: keyof typeof TYPES_HISTORIQUE;
  libelle: string;
  montant?: number;
  acteur?: { id: number; prenom: string; nom: string } | null;
  details?: Record<string, any>;
}

interface Props {
  charger: (q: { types?: string; page: number; per_page: number }) => Promise<{ items: EntreeHistorique[]; meta: { total?: number } }>;
}

const TON: Record<string, 'info' | 'warning' | 'success' | 'destructive' | 'outline' | 'secondary'> = {
  encaissement: 'success', relance: 'warning', promesse: 'info', plan: 'info', dossier: 'outline', escalade: 'destructive', acte: 'secondary', journal: 'secondary',
};

/** Fil chronologique d'un dossier : qui a fait quoi, quand, et où chaque paiement a été imputé. */
export default function HistoriqueDossier({ charger }: Props) {
  const [types, setTypes] = useState<string[]>([]);
  const [items, setItems] = useState<EntreeHistorique[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await charger({ types: types.length ? types.join(',') : undefined, page, per_page: 50 });
      setItems(r.items); setTotal(r.meta.total ?? r.items.length);
    } finally { setLoading(false); }
  }, [charger, types, page]);
  useEffect(() => { void load(); }, [load]);

  const basculer = (t: string) => { setPage(1); setTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t])); };

  const exporter = () => {
    const lignes = [['Date', 'Type', 'Libellé', 'Montant', 'Acteur'], ...items.map((e) => [formatDateTime(e.date), TYPES_HISTORIQUE[e.type], e.libelle, e.montant != null ? String(e.montant) : '', e.acteur ? `${e.acteur.prenom} ${e.acteur.nom}` : ''])];
    const csv = lignes.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'historique.csv'; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {Object.entries(TYPES_HISTORIQUE).map(([k, l]) => (
          <button key={k} type="button" onClick={() => basculer(k)} className={`rounded-full border px-3 py-1 text-xs transition ${types.length === 0 || types.includes(k) ? 'bg-foreground text-background border-foreground' : 'text-muted-foreground hover:bg-muted/50'}`}>{l}</button>
        ))}
        {types.length > 0 && <button type="button" className="text-xs underline text-muted-foreground" onClick={() => { setTypes([]); setPage(1); }}>Tout afficher</button>}
        <span className="ml-auto text-xs text-muted-foreground">{total} entrée{total > 1 ? 's' : ''}</span>
        <Button size="sm" variant="ghost" onClick={exporter} disabled={items.length === 0}><Download className="h-4 w-4 mr-1" />CSV</Button>
      </div>
      {loading && items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground flex items-center justify-center"><Loader2 className="h-4 w-4 animate-spin mr-2" />Chargement…</p>
      ) : items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Aucun événement.</p>
      ) : (
        <ol className="relative border-l pl-4 space-y-3">
          {items.map((e, i) => (
            <li key={i} className="relative">
              <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-border" />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={TON[e.type] ?? 'outline'}>{TYPES_HISTORIQUE[e.type] ?? e.type}</Badge>
                <span className="font-medium">{e.libelle}</span>
                {e.montant != null && <span className="tabular-nums text-muted-foreground">{fcfa(e.montant)}</span>}
              </div>
              <p className="text-xs text-muted-foreground">{formatDateTime(e.date)}{e.acteur ? ` · ${e.acteur.prenom} ${e.acteur.nom}` : ''}</p>
              {e.type === 'encaissement' && Array.isArray(e.details?.imputations) && e.details.imputations.length > 0 && (
                <p className="text-xs text-muted-foreground">Imputé sur : {e.details.imputations.map((i: any) => `n°${i.echeance} (${fcfa(i.montant)}${i.reconstituee ? ', reconstitué' : ''})`).join(' · ')}</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {total > 50 && (
        <div className="flex items-center justify-between text-sm">
          <Button variant="ghost" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Précédent</Button>
          <span className="text-muted-foreground">Page {page} / {Math.ceil(total / 50)}</span>
          <Button variant="ghost" size="sm" disabled={page >= Math.ceil(total / 50) || loading} onClick={() => setPage((p) => p + 1)}>Suivant</Button>
        </div>
      )}
    </div>
  );
}
