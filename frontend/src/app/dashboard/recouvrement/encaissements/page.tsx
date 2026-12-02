'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, Loader2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Kpi, fcfa } from '@/components/ui/kpi';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { recouvrementApi } from '@/services/metierService';
import { msg } from '@/lib/apiHelpers';
import { formatDate } from '@/lib/utils';
import { MODES, TYPES_ENCAISSEMENT } from '@/lib/recouvrementLabels';

const debutMois = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };
const aujourdhui = () => new Date().toISOString().slice(0, 10);

/** Tous les encaissements du périmètre : par période, mode, type, dossier ou recherche. */
export default function EncaissementsPage() {
  const [filtres, setFiltres] = useState({ date_debut: debutMois(), date_fin: aujourdhui(), mode: '', type: '', search: '', recouvrement: true });
  const [items, setItems] = useState<any[]>([]);
  const [meta, setMeta] = useState<{ total?: number; total_montant?: number }>({});
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const charger = useCallback(async () => {
    setLoading(true);
    try {
      const r = await recouvrementApi.encaissements({ ...filtres, mode: filtres.mode || undefined, type: filtres.type || undefined, search: filtres.search || undefined, recouvrement: filtres.recouvrement ? 'true' : undefined, page, per_page: 50 });
      setItems(r.items); setMeta(r.meta);
    } catch (e) { toast.error(msg(e)); } finally { setLoading(false); }
  }, [filtres, page]);
  useEffect(() => { void charger(); }, [charger]);

  const exporter = () => {
    const lignes = [['Date', 'Type', 'Montant', 'Mode', 'Référence', 'Crédit', 'Client', 'Agence', 'Dossier', 'Agent', 'Reçu par'], ...items.map((r) => [
      formatDate(r.datePaiement), TYPES_ENCAISSEMENT[r.type] ?? r.type, String(r.montant), MODES[r.mode] ?? r.mode, r.reference ?? '', r.demande?.reference ?? '',
      `${r.demande?.client?.prenom ?? ''} ${r.demande?.client?.nom ?? ''}`.trim(), r.demande?.agence?.nom ?? '', r.dossierRecouvrement?.reference ?? '',
      r.dossierRecouvrement?.agent ? `${r.dossierRecouvrement.agent.prenom} ${r.dossierRecouvrement.agent.nom}` : '', r.recuPar ? `${r.recuPar.prenom} ${r.recuPar.nom}` : '',
    ])];
    const csv = lignes.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `encaissements-${filtres.date_debut}-${filtres.date_fin}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const total = meta.total ?? 0;

  return (
    <RoleGuard perm={['recouvrement:VIEW']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><Wallet className="h-6 w-6" /> Suivi des encaissements</h1>
            <p className="text-sm text-muted-foreground">Remboursements et avances reçus, avec le dossier de recouvrement et l'agent concernés.</p>
          </div>
          <Button variant="outline" onClick={exporter} disabled={items.length === 0}><Download className="h-4 w-4 mr-2" />Exporter la page</Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Kpi label="Encaissements" valeur={String(total)} />
          <Kpi label="Montant (sélection)" valeur={fcfa(meta.total_montant ?? 0)} />
        </div>

        <div className="rounded-xl border bg-card p-4 grid sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="space-y-1.5"><Label>Du</Label><Input type="date" value={filtres.date_debut} onChange={(e) => { setPage(1); setFiltres({ ...filtres, date_debut: e.target.value }); }} /></div>
          <div className="space-y-1.5"><Label>Au</Label><Input type="date" value={filtres.date_fin} onChange={(e) => { setPage(1); setFiltres({ ...filtres, date_fin: e.target.value }); }} /></div>
          <div className="space-y-1.5"><Label>Type</Label>
            <select className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={filtres.type} onChange={(e) => { setPage(1); setFiltres({ ...filtres, type: e.target.value }); }}>
              <option value="">Tous</option>{Object.entries(TYPES_ENCAISSEMENT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="space-y-1.5"><Label>Mode</Label>
            <select className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={filtres.mode} onChange={(e) => { setPage(1); setFiltres({ ...filtres, mode: e.target.value }); }}>
              <option value="">Tous</option>{Object.entries(MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="space-y-1.5 lg:col-span-2"><Label>Recherche</Label><Input placeholder="Référence, client…" value={filtres.search} onChange={(e) => { setPage(1); setFiltres({ ...filtres, search: e.target.value }); }} /></div>
          <label className="flex items-center gap-2 text-sm lg:col-span-6">
            <input type="checkbox" checked={filtres.recouvrement} onChange={(e) => { setPage(1); setFiltres({ ...filtres, recouvrement: e.target.checked }); }} />
            Uniquement les encaissements faits depuis un dossier de recouvrement
          </label>
        </div>

        <div className="rounded-xl border bg-card overflow-x-auto">
          {loading && items.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground flex items-center justify-center"><Loader2 className="h-4 w-4 animate-spin mr-2" />Chargement…</p>
          ) : items.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">Aucun encaissement sur cette sélection.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted text-xs uppercase text-muted-foreground"><tr>
                <th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Type</th><th className="px-3 py-2 text-right">Montant</th><th className="px-3 py-2 text-left">Mode</th>
                <th className="px-3 py-2 text-left">Crédit · client</th><th className="px-3 py-2 text-left">Dossier · agent</th><th className="px-3 py-2 text-left">Imputé sur</th><th className="px-3 py-2 text-left">Reçu par</th>
              </tr></thead>
              <tbody>{items.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.datePaiement)}</td>
                  <td className="px-3 py-2"><Badge variant={r.type === 'avance' ? 'info' : r.type === 'regularisation' ? 'outline' : 'success'}>{TYPES_ENCAISSEMENT[r.type] ?? r.type}</Badge></td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium">{fcfa(r.montant)}</td>
                  <td className="px-3 py-2">{MODES[r.mode] ?? r.mode}{r.reference ? <span className="block text-xs text-muted-foreground">{r.reference}</span> : null}</td>
                  <td className="px-3 py-2"><Link href={`/dashboard/credits/${r.demande?.id}`} className="text-brand-700 hover:underline">{r.demande?.reference}</Link><span className="block text-xs text-muted-foreground">{r.demande?.client?.prenom} {r.demande?.client?.nom} · {r.demande?.agence?.nom}</span></td>
                  <td className="px-3 py-2">{r.dossierRecouvrement ? <><Link href={`/dashboard/recouvrement/${r.dossierRecouvrement.id}`} className="text-brand-700 hover:underline">{r.dossierRecouvrement.reference}</Link>{r.dossierRecouvrement.agent && <span className="block text-xs text-muted-foreground">{r.dossierRecouvrement.agent.prenom} {r.dossierRecouvrement.agent.nom}</span>}</> : <span className="text-xs text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{(r.imputations ?? []).map((i: any) => `n°${i.echeance?.numero}`).join(', ')}</td>
                  <td className="px-3 py-2 text-xs">{r.recuPar ? `${r.recuPar.prenom} ${r.recuPar.nom}` : ''}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
        {total > 50 && (
          <div className="flex items-center justify-between text-sm">
            <Button variant="ghost" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Précédent</Button>
            <span className="text-muted-foreground">Page {page} / {Math.ceil(total / 50)}</span>
            <Button variant="ghost" disabled={page >= Math.ceil(total / 50) || loading} onClick={() => setPage((p) => p + 1)}>Suivant</Button>
          </div>
        )}
      </div>
    </RoleGuard>
  );
}
