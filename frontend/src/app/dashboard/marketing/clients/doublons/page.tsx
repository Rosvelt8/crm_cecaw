'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Merge, RefreshCw, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { useCan } from '@/hooks/useCan';
import { clientService, type GroupeDoublons } from '@/services/clientService';

const MOTIFS: Record<GroupeDoublons['motif'], string> = { telephone: 'Même téléphone', cni: 'Même pièce d\'identité', nui: 'Même NUI' };

/**
 * Paires de clients qui partagent un téléphone, une pièce ou un NUI dans le périmètre de
 * l'utilisateur. La fusion garde la fiche choisie et re-pointe comptes, crédits, KYC et pièces
 * de l'autre, qui devient une trace inactive.
 */
export default function DoublonsPage() {
  const { can } = useCan();
  const peutFusionner = can('crm:APPROVE');
  const [groupes, setGroupes] = useState<GroupeDoublons[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [enCours, setEnCours] = useState<string | null>(null);

  const charger = useCallback(async () => {
    setLoading(true);
    try {
      const r = await clientService.rapportDoublons({ page, per_page: 25 });
      setGroupes(r.data);
      setTotal(r.meta?.total ?? r.data.length);
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Impossible de charger le rapport');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void charger(); }, [charger]);

  const fusionner = async (groupe: GroupeDoublons, cibleId: number, sourceId: number) => {
    const cible = groupe.clients.find((c) => c.id === cibleId);
    const source = groupe.clients.find((c) => c.id === sourceId);
    if (!cible || !source) return;
    if (!window.confirm(`Fusionner ${source.prenom ?? ''} ${source.nom} (n°${source.id}) dans ${cible.prenom ?? ''} ${cible.nom} (n°${cible.id}) ?\n\nLes comptes, crédits, dossiers KYC et pièces de la fiche n°${source.id} seront rattachés à la fiche n°${cible.id}. Cette opération est tracée et ne se défait pas.`)) return;
    setEnCours(`${cibleId}-${sourceId}`);
    try {
      await clientService.fusionner(cibleId, sourceId);
      toast.success(`Client n°${sourceId} fusionné dans n°${cibleId}`);
      await charger();
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Fusion impossible');
    } finally {
      setEnCours(null);
    }
  };

  return (
    <RoleGuard perm={['crm:APPROVE', 'crm:EXPORT']}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><Users className="h-6 w-6" /> Doublons clients</h1>
            <p className="text-sm text-muted-foreground">{total} groupe{total > 1 ? 's' : ''} de fiches partageant un téléphone, une pièce ou un NUI.</p>
          </div>
          <Button variant="outline" onClick={() => void charger()} disabled={loading}><RefreshCw className="h-4 w-4 mr-2" />Actualiser</Button>
        </div>

        {loading && groupes.length === 0 ? (
          <p className="py-24 text-center text-sm text-muted-foreground">Chargement…</p>
        ) : groupes.length === 0 ? (
          <div className="rounded-xl border bg-card py-20 text-center">
            <p className="font-medium">Aucun doublon dans votre périmètre.</p>
            <p className="text-sm text-muted-foreground mt-1">Les créations avec un téléphone, une pièce ou un NUI déjà connus sont refusées.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupes.map((g) => (
              <div key={g.cle} className="rounded-xl border bg-card overflow-hidden">
                <div className="px-4 py-2 bg-muted/40 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {MOTIFS[g.motif]} · {g.cle.split(':').slice(1).join(':')}
                </div>
                <div className="divide-y">
                  {g.clients.map((c) => (
                    <div key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <Link href={`/dashboard/marketing/clients/${c.id}`} className="font-medium hover:underline">
                          {c.prenom ?? ''} {c.nom} <span className="text-muted-foreground font-normal">n°{c.id}</span>
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {c.telephone}{c.numeroCni ? ` · CNI ${c.numeroCni}` : ''}{c.nui ? ` · NUI ${c.nui}` : ''}
                          {c.dateNaissance ? ` · né(e) le ${new Date(c.dateNaissance).toLocaleDateString('fr-FR')}` : ''}
                          {` · créé le ${new Date(c.createdAt).toLocaleDateString('fr-FR')}`}
                        </p>
                        <p className="text-xs text-muted-foreground">{c._count.comptes} compte{c._count.comptes > 1 ? 's' : ''} · {c._count.demandesCredit} crédit{c._count.demandesCredit > 1 ? 's' : ''}</p>
                      </div>
                      {peutFusionner && g.clients.length > 1 && (
                        <div className="flex flex-wrap gap-2">
                          {g.clients.filter((autre) => autre.id !== c.id).map((autre) => (
                            <Button
                              key={autre.id}
                              size="sm"
                              variant="outline"
                              loading={enCours === `${c.id}-${autre.id}`}
                              disabled={enCours !== null}
                              onClick={() => void fusionner(g, c.id, autre.id)}
                              title={`Garder la fiche n°${c.id} et y rattacher la fiche n°${autre.id}`}
                            >
                              <Merge className="h-3.5 w-3.5 mr-1" /> Garder celle-ci, absorber n°{autre.id}
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {total > 25 && (
              <div className="flex items-center justify-between text-sm">
                <Button variant="ghost" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Précédent</Button>
                <span className="text-muted-foreground">Page {page} / {Math.max(1, Math.ceil(total / 25))}</span>
                <Button variant="ghost" disabled={page >= Math.ceil(total / 25) || loading} onClick={() => setPage((p) => p + 1)}>Suivant</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </RoleGuard>
  );
}
