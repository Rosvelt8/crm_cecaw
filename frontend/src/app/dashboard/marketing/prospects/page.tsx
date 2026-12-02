'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Eye, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { DataTable, Pastille, type ColonneTable } from '@/components/ui/data-table';
import { SelectAgence, SelectUtilisateur } from '@/components/selecteurs';
import { prospectService } from '@/services/prospectService';
import { usePaginationServeur } from '@/hooks/usePaginationServeur';
import { useCan } from '@/hooks/useCan';
import { STATUT_PROSPECT, initialesPersonne, nomPersonne } from '@/lib/personneLabels';
import type { PersonneListe, StatsPersonnes, StatutProspect } from '@/types/personne';
import { cn } from '@/lib/utils';
import { msg } from '@/lib/apiHelpers';

type Filtres = { statut: string; agence_id: string; commercial_id: string };
const EN_COURS: StatutProspect[] = ['nouveau', 'contacte', 'interesse', 'negocie'];

/** Pipeline des prospects : recherche, filtres et pagination côté serveur ; entonnoir par statut dans le périmètre. */
export default function ProspectsPage() {
  const router = useRouter();
  const { can } = useCan();
  const canDelete = can('crm:UPDATE');
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [stats, setStats] = useState<StatsPersonnes | null>(null);

  const liste = usePaginationServeur<PersonneListe, Filtres>((p) => prospectService.getProspects(p), { perPage: 25, filtresInitiaux: { statut: '', agence_id: '', commercial_id: '' } });
  const { filtres } = liste;
  const chargerStats = useCallback(() => {
    prospectService.getStats({ agence_id: filtres.agence_id || undefined, commercial_id: filtres.commercial_id || undefined }).then(setStats).catch(() => setStats(null));
  }, [filtres.agence_id, filtres.commercial_id]);
  useEffect(() => { chargerStats(); }, [chargerStats]);

  const supprimer = async (id: number) => {
    try { await prospectService.remove(id); liste.retirer((p) => p.id === id); chargerStats(); toast.success('Prospect supprimé'); }
    catch (e) { toast.error(msg(e, 'Impossible de supprimer ce prospect')); }
    setConfirmId(null);
  };

  const enCours = EN_COURS.reduce((s, k) => s + (stats?.par_statut[k] ?? 0), 0);
  const kpis: { label: string; valeur: number | undefined; couleur: string; statut: string }[] = [
    { label: 'Total', valeur: stats?.total, couleur: 'text-foreground', statut: '' },
    { label: 'En cours', valeur: stats ? enCours : undefined, couleur: 'text-brand-600', statut: 'en_cours' },
    { label: 'Convertis', valeur: stats?.par_statut.converti ?? 0, couleur: 'text-emerald-600', statut: 'converti' },
    { label: 'Perdus', valeur: stats?.par_statut.perdu ?? 0, couleur: 'text-red-500', statut: 'perdu' },
  ];

  const colonnes: ColonneTable<PersonneListe>[] = [
    { id: 'prospect', titre: 'Prospect', rendu: (p) => (
      <div className="flex items-center gap-3">
        <div className="h-8 w-8 shrink-0 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 font-bold text-xs">{initialesPersonne(p)}</div>
        <div><p className="font-semibold">{nomPersonne(p)}</p><p className="text-[11px] text-muted-foreground">{p.typePersonne === 'morale' ? (p.formeJuridique || 'Entreprise') : p.numeroCni ? `CNI ${p.numeroCni}` : ''}</p></div>
      </div>
    ) },
    { id: 'contact', titre: 'Contact', rendu: (p) => <><p className="font-medium">{p.telephone}</p>{p.email && <p className="text-[11px] text-muted-foreground">{p.email}</p>}</> },
    { id: 'localisation', titre: 'Localisation', secondaire: true, rendu: (p) => <span className="text-muted-foreground">{p.ville || p.quartier ? <>{p.ville && <p>{p.ville}</p>}{p.quartier && <p className="text-[11px]">{p.quartier}</p>}</> : '—'}</span> },
    { id: 'profession', titre: 'Profession', secondaire: true, rendu: (p) => (p.profession ? <><p>{p.profession}</p>{p.employeur && <p className="text-[11px] text-muted-foreground">{p.employeur}</p>}</> : <span className="text-muted-foreground">—</span>) },
    { id: 'commercial', titre: 'Commercial', secondaire: true, rendu: (p) => <span className="text-muted-foreground text-[13px]">{p.commercial ? `${p.commercial.prenom} ${p.commercial.nom}` : '—'}</span> },
    { id: 'statut', titre: 'Statut', rendu: (p) => <Pastille code={p.statut} dico={STATUT_PROSPECT} /> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><h1 className="text-2xl font-bold">Prospects</h1><p className="text-sm text-muted-foreground mt-0.5">Pipeline de conversion — {stats?.total ?? liste.total} prospects dans votre périmètre.</p></div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { void liste.recharger(); chargerStats(); }} disabled={liste.loading}><RefreshCw className={cn('h-4 w-4', liste.loading && 'animate-spin')} /></Button>
          {can('crm:CREATE') && <Button variant="brand" size="sm" onClick={() => router.push('/dashboard/marketing/prospects/nouveau')}><Plus className="mr-2 h-4 w-4" /> Nouveau prospect</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => (
          <button key={k.label} type="button" className="text-left" onClick={() => liste.setFiltres({ statut: k.statut })}>
            <Card className={cn('p-5 transition hover:border-brand-300', filtres.statut === k.statut && 'ring-1 ring-brand-500')}>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{k.label}</p>
              <p className={cn('mt-1 text-3xl font-black', k.couleur)}>{k.valeur ?? '—'}</p>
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
          <option value="">Tous les statuts</option><option value="en_cours">En cours (non convertis)</option>{(Object.keys(STATUT_PROSPECT) as StatutProspect[]).map((s) => <option key={s} value={s}>{STATUT_PROSPECT[s].label}</option>)}
        </select>
        <div className="sm:w-52"><SelectAgence value={filtres.agence_id} onChange={(v) => liste.setFiltres({ agence_id: v, commercial_id: '' })} /></div>
        <div className="sm:w-56"><SelectUtilisateur value={filtres.commercial_id} onChange={(v) => liste.setFiltres({ commercial_id: v })} agenceId={filtres.agence_id || undefined} roles={['agent', 'manager']} vide="Tous les commerciaux" /></div>
        {(liste.search || filtres.statut || filtres.agence_id || filtres.commercial_id) && <Button variant="ghost" size="sm" onClick={liste.reinitialiser}>Réinitialiser</Button>}
      </div>

      <DataTable
        colonnes={colonnes} lignes={liste.items} cle={(p) => p.id} loading={liste.loading} erreur={liste.erreur} vide="Aucun prospect trouvé."
        onClicLigne={(p) => router.push(`/dashboard/marketing/prospects/${p.id}`)} pagination={liste.pagination}
        actions={(p) => (
          <>
            {can('crm:CREATE') && p.statut !== 'converti' && p.statut !== 'perdu' && (
              <Button size="sm" variant="outline" className="h-7 gap-1 border-emerald-200 text-xs text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700" onClick={() => router.push(`/dashboard/marketing/clients/nouveau?prospectId=${p.id}`)}><ArrowRight className="h-3 w-3" /> Convertir</Button>
            )}
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => router.push(`/dashboard/marketing/prospects/${p.id}`)}><Eye className="h-3.5 w-3.5" /></Button>
            {can('crm:UPDATE') && <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => router.push(`/dashboard/marketing/prospects/${p.id}/modifier`)}><Pencil className="h-3.5 w-3.5" /></Button>}
            {canDelete && (confirmId === p.id ? (
              <><Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => supprimer(p.id)}><Check className="mr-1 h-3 w-3" /> Confirmer</Button><Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setConfirmId(null)}><X className="h-3 w-3" /></Button></>
            ) : (
              <Button size="icon" variant="ghost" className="h-7 w-7 text-red-400 hover:bg-red-50 hover:text-red-600" onClick={() => setConfirmId(p.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
            ))}
          </>
        )}
      />
    </div>
  );
}
