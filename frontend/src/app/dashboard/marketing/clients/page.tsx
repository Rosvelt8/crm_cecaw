'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Eye, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { DataTable, Pastille, type ColonneTable } from '@/components/ui/data-table';
import { SelectAgence, SelectZone } from '@/components/selecteurs';
import { clientService } from '@/services/clientService';
import { usePaginationServeur } from '@/hooks/usePaginationServeur';
import { useCan } from '@/hooks/useCan';
import { STATUT_CLIENT, initialesPersonne, nomPersonne } from '@/lib/personneLabels';
import type { PersonneListe, StatsPersonnes, StatutClient } from '@/types/personne';
import { cn } from '@/lib/utils';
import { msg } from '@/lib/apiHelpers';

type Filtres = { statut: string; agence_id: string; zone_id: string };

/** Liste des clients : recherche, filtres et pagination côté serveur ; compteurs par statut dans le périmètre. */
export default function ClientsPage() {
  const router = useRouter();
  const { can } = useCan();
  // DELETE /clients/:id exige `crm:UPDATE` (clients.routes.ts) : la suppression n'a pas de code dédié.
  const canDelete = can('crm:UPDATE');
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [stats, setStats] = useState<StatsPersonnes | null>(null);

  const liste = usePaginationServeur<PersonneListe, Filtres>((p) => clientService.getClients(p), { perPage: 25, filtresInitiaux: { statut: '', agence_id: '', zone_id: '' } });
  const { filtres } = liste;
  const chargerStats = useCallback(() => {
    clientService.getStats({ agence_id: filtres.agence_id || undefined, zone_id: filtres.zone_id || undefined }).then(setStats).catch(() => setStats(null));
  }, [filtres.agence_id, filtres.zone_id]);
  useEffect(() => { chargerStats(); }, [chargerStats]);

  const supprimer = async (id: number) => {
    try { await clientService.remove(id); liste.retirer((c) => c.id === id); chargerStats(); toast.success('Client supprimé'); }
    catch (e) { toast.error(msg(e, 'Impossible de supprimer ce client')); }
    setConfirmId(null);
  };

  const colonnes: ColonneTable<PersonneListe>[] = [
    { id: 'client', titre: 'Client', rendu: (c) => (
      <div className="flex items-center gap-3">
        <div className="h-8 w-8 shrink-0 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 font-bold text-xs">{initialesPersonne(c)}</div>
        <div><p className="font-semibold">{nomPersonne(c)}</p><p className="text-[11px] text-muted-foreground">{c.typePersonne === 'morale' ? (c.formeJuridique || 'Entreprise') : c.numeroCni ? `CNI ${c.numeroCni}` : ''}</p></div>
      </div>
    ) },
    { id: 'contact', titre: 'Contact', rendu: (c) => <><p className="font-medium">{c.telephone}</p>{c.email && <p className="text-[11px] text-muted-foreground">{c.email}</p>}</> },
    { id: 'localisation', titre: 'Localisation', secondaire: true, rendu: (c) => <span className="text-muted-foreground">{c.ville || c.quartier ? <>{c.ville && <p>{c.ville}</p>}{c.quartier && <p className="text-[11px]">{c.quartier}</p>}{c.zone && <p className="text-[11px]">Zone {c.zone.nom}</p>}</> : '—'}</span> },
    { id: 'agence', titre: 'Agence / Commercial', secondaire: true, rendu: (c) => <span className="text-muted-foreground text-[13px]"><p>{c.agence?.nom ?? '—'}</p>{c.commercial && <p className="text-[11px]">{c.commercial.prenom} {c.commercial.nom}</p>}</span> },
    { id: 'comptes', titre: 'Comptes', alignement: 'center', rendu: (c) => <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">{c.nb_comptes ?? c._count?.comptes ?? 0}</span> },
    { id: 'statut', titre: 'Statut', rendu: (c) => <Pastille code={c.statut} dico={STATUT_CLIENT} /> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><h1 className="text-2xl font-bold">Clients</h1><p className="text-sm text-muted-foreground mt-0.5">Portefeuille clients — {stats?.total ?? liste.total} dans votre périmètre.</p></div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { void liste.recharger(); chargerStats(); }} disabled={liste.loading}><RefreshCw className={cn('h-4 w-4', liste.loading && 'animate-spin')} /></Button>
          {can('crm:CREATE') && <Button variant="brand" size="sm" onClick={() => router.push('/dashboard/marketing/clients/nouveau')}><Plus className="mr-2 h-4 w-4" /> Nouveau client</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {([['Total', stats?.total, ''], ['Actifs', stats?.par_statut.actif ?? 0, 'text-emerald-600'], ['Inactifs', stats?.par_statut.inactif ?? 0, 'text-slate-500'], ['Blacklistés', stats?.par_statut.blackliste ?? 0, 'text-red-500']] as const).map(([label, valeur, couleur]) => (
          <button key={label} type="button" onClick={() => liste.setFiltres({ statut: label === 'Total' ? '' : label === 'Actifs' ? 'actif' : label === 'Inactifs' ? 'inactif' : 'blackliste' } as Partial<Filtres>)} className="text-left">
            <Card className={cn('p-5 transition hover:border-brand-300', (label === 'Total' ? filtres.statut === '' : filtres.statut === ({ Actifs: 'actif', Inactifs: 'inactif', Blacklistés: 'blackliste' } as Record<string, string>)[label]) && 'ring-1 ring-brand-500')}>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
              <p className={cn('mt-1 text-3xl font-black', couleur)}>{valeur ?? '—'}</p>
            </Card>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Nom, téléphone, email…" value={liste.search} onChange={(e) => liste.setSearch(e.target.value)} />
        </div>
        <select className="h-10 rounded-lg border bg-background px-3 text-sm sm:w-44" value={filtres.statut} onChange={(e) => liste.setFiltres({ statut: e.target.value })}>
          <option value="">Tous les statuts</option>{(Object.keys(STATUT_CLIENT) as StatutClient[]).map((s) => <option key={s} value={s}>{STATUT_CLIENT[s].label}</option>)}
        </select>
        <div className="sm:w-52"><SelectAgence value={filtres.agence_id} onChange={(v) => liste.setFiltres({ agence_id: v, zone_id: '' })} /></div>
        <div className="sm:w-52"><SelectZone value={filtres.zone_id} onChange={(v) => liste.setFiltres({ zone_id: v })} agenceId={filtres.agence_id || undefined} /></div>
        {(liste.search || filtres.statut || filtres.agence_id || filtres.zone_id) && <Button variant="ghost" size="sm" onClick={liste.reinitialiser}>Réinitialiser</Button>}
      </div>

      <DataTable
        colonnes={colonnes} lignes={liste.items} cle={(c) => c.id} loading={liste.loading} erreur={liste.erreur} vide="Aucun client trouvé."
        onClicLigne={(c) => router.push(`/dashboard/marketing/clients/${c.id}`)} pagination={liste.pagination}
        actions={(c) => (
          <>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => router.push(`/dashboard/marketing/clients/${c.id}`)}><Eye className="h-3.5 w-3.5" /></Button>
            {can('crm:UPDATE') && <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => router.push(`/dashboard/marketing/clients/${c.id}/modifier`)}><Pencil className="h-3.5 w-3.5" /></Button>}
            {canDelete && (confirmId === c.id ? (
              <><Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => supprimer(c.id)}><Check className="mr-1 h-3 w-3" /> Confirmer</Button><Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setConfirmId(null)}><X className="h-3 w-3" /></Button></>
            ) : (
              <Button size="icon" variant="ghost" className="h-7 w-7 text-red-400 hover:bg-red-50 hover:text-red-600" onClick={() => setConfirmId(c.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
            ))}
          </>
        )}
      />
    </div>
  );
}
