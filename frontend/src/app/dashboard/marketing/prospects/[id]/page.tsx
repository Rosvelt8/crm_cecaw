'use client';
/* eslint-disable @typescript-eslint/no-explicit-any -- fiche prospect renvoyée par l'API, typée à l'usage */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Loader2, Mail, Paperclip, Pencil, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Pastille } from '@/components/ui/data-table';
import AuthImage from '@/components/ui/auth-image';
import FichePersonne from '@/components/kyc/FichePersonne';
import ClientInteractions from '@/components/credit/ClientInteractions';
import SanctionsClientCard from '@/components/conformite/SanctionsClientCard';
import LocalisationsEntite from '@/components/carte/LocalisationsEntite';
import { prospectService } from '@/services/prospectService';
import { useCan } from '@/hooks/useCan';
import { STATUT_PROSPECT, nomPersonne } from '@/lib/personneLabels';
import { cheminFichier, msg, telecharger } from '@/lib/apiHelpers';
import { formatDate } from '@/lib/utils';
import type { StatutProspect } from '@/types/personne';

/** Étapes du pipeline accessibles depuis chaque statut ; la conversion passe par l'écran client (données complétées). */
const SUIVANTS: Record<StatutProspect, StatutProspect[]> = {
  nouveau: ['contacte', 'perdu'], contacte: ['interesse', 'perdu'], interesse: ['negocie', 'perdu'], negocie: ['perdu'], converti: [], perdu: ['nouveau'],
};

/**
 * Fiche prospect en lecture : identité et contact, pipeline (changement de statut tracé), interactions,
 * contrôle de sanctions, localisations et pièces. Avant, un prospect ne pouvait être que modifié.
 */
export default function ProspectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const prospectId = Number(id);
  const router = useRouter();
  const { can } = useCan();
  const [p, setP] = useState<any | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  const charger = useCallback(async () => {
    try { setP(await prospectService.getProspect(prospectId)); setErreur(null); } catch (e) { setErreur(msg(e, 'Prospect introuvable')); }
  }, [prospectId]);
  useEffect(() => { void charger(); }, [charger]);

  const changerStatut = async (statut: StatutProspect) => {
    if (statut === 'perdu' && !window.confirm('Marquer ce prospect comme perdu ?')) return;
    setOccupe(true);
    try { await prospectService.updateStatut(prospectId, statut); toast.success(`Statut : ${STATUT_PROSPECT[statut].label}`); await charger(); }
    catch (e) { toast.error(msg(e)); } finally { setOccupe(false); }
  };

  if (erreur) return <div className="space-y-3"><Link href="/dashboard/marketing/prospects" className="inline-flex items-center text-sm text-muted-foreground"><ArrowLeft className="mr-1 h-4 w-4" />Prospects</Link><p className="text-destructive">{erreur}</p></div>;
  if (!p) return <div className="flex items-center justify-center py-20 text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Chargement…</div>;

  const statut = p.statut as StatutProspect;
  const peutModifier = can('crm:UPDATE');
  const position = p.latitude != null && p.longitude != null ? [{ id: 'fiche', lat: Number(p.latitude), lng: Number(p.longitude), couleur: '#f59e0b', icone: 'prospect' as const, titre: 'Position de la fiche' }] : [];

  return (
    <div className="space-y-4">
      <Link href="/dashboard/marketing/prospects" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="mr-1 h-4 w-4" />Prospects</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-bold">{nomPersonne(p)}</h1><Pastille code={statut} dico={STATUT_PROSPECT} /></div>
          <p className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{p.telephone}</span>
            {p.email && <span className="inline-flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{p.email}</span>}
            {p.commercial && <span>Commercial : {p.commercial.prenom} {p.commercial.nom}</span>}
            {p.produitInteret && <span>Intérêt : {p.produitInteret.nom}</span>}
            <span>Créé le {formatDate(p.createdAt)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {peutModifier && <Button variant="outline" size="sm" onClick={() => router.push(`/dashboard/marketing/prospects/${prospectId}/modifier`)}><Pencil className="mr-1.5 h-4 w-4" />Modifier</Button>}
          {statut !== 'converti' && statut !== 'perdu' && can('crm:CREATE') && (
            <Button variant="brand" size="sm" onClick={() => router.push(`/dashboard/marketing/clients/nouveau?prospectId=${prospectId}`)}><ArrowRight className="mr-1.5 h-4 w-4" />Convertir en client</Button>
          )}
          {statut === 'converti' && p.clientId && <Button variant="brand" size="sm" onClick={() => router.push(`/dashboard/marketing/clients/${p.clientId}`)}>Voir le client</Button>}
        </div>
      </div>

      {peutModifier && SUIVANTS[statut]?.length > 0 && (
        <Card><CardContent className="flex flex-wrap items-center gap-2 p-3 text-sm">
          <span className="text-muted-foreground">Pipeline :</span>
          {SUIVANTS[statut].map((s) => (
            <Button key={s} size="sm" variant={s === 'perdu' ? 'ghost' : 'outline'} disabled={occupe} onClick={() => changerStatut(s)} className={s === 'perdu' ? 'text-red-600' : ''}>{s === 'nouveau' ? 'Réactiver' : STATUT_PROSPECT[s].label}</Button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">Chaque changement est tracé dans l&apos;historique.</span>
        </CardContent></Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <FichePersonne type="prospect" fiche={p} />
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Localisations</CardTitle></CardHeader>
            <CardContent><LocalisationsEntite rattachement={{ prospect_id: prospectId }} editable={peutModifier} contexte={position} hauteur={220} /></CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-2"><Paperclip className="h-4 w-4" />Pièces jointes ({p.piecesJointes?.length ?? 0})</CardTitle></CardHeader>
            <CardContent>
              {!p.piecesJointes?.length ? <p className="text-sm text-muted-foreground">Aucune pièce.</p> : (
                <ul className="divide-y text-sm">
                  {p.piecesJointes.map((pj: any) => (
                    <li key={pj.id} className="flex items-center gap-3 py-2">
                      {pj.typeMime?.startsWith('image/') ? <AuthImage url={pj.url} alt={pj.nomFichier} className="h-10 w-10 rounded border object-cover" /> : <span className="grid h-10 w-10 place-items-center rounded border bg-muted text-xs">PDF</span>}
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{pj.intitule}</span><span className="block truncate text-xs text-muted-foreground">{pj.nomFichier} · {formatDate(pj.createdAt)}</span></span>
                      <Button size="sm" variant="ghost" onClick={() => telecharger(cheminFichier(pj.url), pj.nomFichier, true).catch((e) => toast.error(msg(e)))}>Ouvrir</Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <SanctionsClientCard cible={{ prospect_id: prospectId }} />
      <ClientInteractions cible={{ prospect_id: prospectId }} />
    </div>
  );
}
