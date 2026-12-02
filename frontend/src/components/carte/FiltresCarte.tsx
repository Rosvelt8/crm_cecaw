'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, RotateCcw, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Pictogramme } from '@/components/map/PinCarte';
import { SelectAgence, SelectAgent, SelectUtilisateur, SelectZone } from '@/components/selecteurs';
import { useCan } from '@/hooks/useCan';
import { GROUPES, TYPES, type DefinitionType, type TypePoint } from '@/lib/carte/marqueurs';
import type { FiltresCarte as Filtres } from '@/hooks/useCouchesCarte';
import type { MetaPoints } from '@/services/metierService';

type Champ = 'types' | 'agence' | 'zone' | 'agent' | 'utilisateur' | 'search' | 'statut' | 'kyc' | 'retard' | 'actif' | 'periode';

interface Props {
  filtres: Filtres;
  onChange: (patch: Partial<Filtres>) => void;
  onToggleType: (t: TypePoint) => void;
  onReset?: () => void;
  meta?: MetaPoints | null;
  chargement?: boolean;
  /** Champs à ne pas proposer (une fiche client n'a pas besoin du sélecteur de client). */
  masquer?: Champ[];
  /** Restreint les couches proposées. */
  typesDisponibles?: TypePoint[];
  /** Présentation serrée pour un panneau latéral. */
  compact?: boolean;
}

const STATUTS_CLIENT = [['actif', 'Actif'], ['inactif', 'Inactif'], ['blackliste', 'Blacklisté']] as const;
const STATUTS_PROSPECT = [['nouveau', 'Nouveau'], ['contacte', 'Contacté'], ['interesse', 'Intéressé'], ['negocie', 'En négociation']] as const;
const STATUTS_CREDIT = [['decaissee', 'Décaissé'], ['approuvee', 'Approuvé'], ['en_analyse', 'En analyse'], ['soumise', 'Soumis'], ['cloturee', 'Clôturé']] as const;
const STATUTS_DOSSIER = [['ouvert', 'Ouvert'], ['en_relance', 'En relance'], ['promesse', 'Promesse'], ['plan', 'Plan de régularisation'], ['precontentieux', 'Précontentieux'], ['contentieux', 'Contentieux']] as const;

const select = 'h-9 w-full rounded-lg border bg-background px-2.5 text-sm';

/**
 * Filtres de la cartographie : couches par groupe, périmètre (agence, zone), personnes (agent, utilisateur),
 * recherche, état (statut, KYC, retard, activité) et période. Les listes de référence sont déjà limitées au
 * périmètre de l'utilisateur par le serveur ; le sélecteur d'agence n'apparaît qu'au niveau global.
 */
export default function FiltresCarte({ filtres, onChange, onToggleType, onReset, meta, chargement, masquer = [], typesDisponibles, compact }: Props) {
  const { can } = useCan();
  const [avance, setAvance] = useState(!compact);
  const visible = (c: Champ) => !masquer.includes(c);

  const types = useMemo(() => TYPES.filter((t) => (!typesDisponibles || typesDisponibles.includes(t.id)) && (!t.droit || can(t.droit))), [typesDisponibles, can]);
  const parGroupe = useMemo(() => {
    const m = new Map<DefinitionType['groupe'], DefinitionType[]>();
    for (const t of types) (m.get(t.groupe) ?? m.set(t.groupe, []).get(t.groupe)!).push(t);
    return [...m.entries()];
  }, [types]);
  const a = (t: TypePoint) => filtres.types.includes(t);
  const statuts = a('impayes') && !a('clients') && !a('prospects') && !a('credits') ? STATUTS_DOSSIER : a('credits') && !a('clients') && !a('prospects') ? STATUTS_CREDIT : a('prospects') && !a('clients') ? STATUTS_PROSPECT : STATUTS_CLIENT;
  const nombre = (v: string) => (v === '' ? undefined : Number(v));

  return (
    <div className={`space-y-3 ${compact ? 'text-xs' : 'text-sm'}`}>
      {visible('types') && (
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {parGroupe.map(([groupe, liste]) => (
            <div key={groupe} className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{GROUPES[groupe]}</p>
              <div className="flex flex-wrap gap-1.5">
                {liste.map((t) => {
                  const actif = a(t.id);
                  const n = meta?.par_type?.[t.id];
                  return (
                    <button key={t.id} type="button" onClick={() => onToggleType(t.id)} title={t.label}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${actif ? 'border-transparent text-white shadow-sm' : 'bg-background text-muted-foreground hover:bg-muted'}`}
                      style={actif ? { background: t.couleur } : undefined}>
                      <Pictogramme icone={t.icone} size={12} strokeWidth={2.4} />
                      {t.label}
                      {actif && n !== undefined && <span className="rounded-full bg-white/25 px-1.5 text-[10px] tabular-nums">{n}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6'}`}>
        {visible('search') && (
          <div className="relative xl:col-span-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-9 pl-8" placeholder="Nom, téléphone, référence, matricule…" value={filtres.search ?? ''} onChange={(e) => onChange({ search: e.target.value || undefined })} />
          </div>
        )}
        {visible('agence') && <SelectAgence className="h-9" value={filtres.agence_id ?? ''} onChange={(v) => onChange({ agence_id: nombre(v), zone_id: undefined, agent_id: undefined, utilisateur_id: undefined })} />}
        {visible('zone') && <SelectZone className="h-9" value={filtres.zone_id ?? ''} onChange={(v) => onChange({ zone_id: nombre(v) })} agenceId={filtres.agence_id} />}
        {visible('agent') && <SelectAgent className="h-9" value={filtres.agent_id ?? ''} onChange={(v) => onChange({ agent_id: nombre(v) })} agenceId={filtres.agence_id} />}
        {visible('utilisateur') && <SelectUtilisateur className="h-9" value={filtres.utilisateur_id ?? ''} onChange={(v) => onChange({ utilisateur_id: nombre(v) })} agenceId={filtres.agence_id} />}
        {!compact && <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {chargement && <Loader2 className="h-4 w-4 animate-spin" />}
          <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setAvance((v) => !v)}>{avance ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}Filtres d&apos;état</button>
          {onReset && <Button variant="ghost" size="sm" className="h-7 px-2" onClick={onReset}><RotateCcw className="mr-1 h-3.5 w-3.5" />Réinitialiser</Button>}
        </div>}
      </div>

      {(avance || compact) && (
        <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6'}`}>
          {visible('statut') && (
            <select className={select} value={filtres.statut ?? ''} onChange={(e) => onChange({ statut: e.target.value || undefined })}>
              <option value="">Tous les statuts</option>{statuts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )}
          {visible('kyc') && (a('clients') || a('domiciles') || a('activites')) && (
            <select className={select} value={filtres.kyc ?? ''} onChange={(e) => onChange({ kyc: (e.target.value || undefined) as Filtres['kyc'] })}>
              <option value="">KYC : tous</option><option value="valide">KYC validé</option><option value="en_cours">KYC en cours</option><option value="rejete">KYC rejeté</option><option value="absent">Sans KYC</option>
            </select>
          )}
          {visible('retard') && a('impayes') && (
            <select className={select} value={filtres.retard_min ?? ''} onChange={(e) => onChange({ retard_min: nombre(e.target.value) })}>
              <option value="">Tout retard</option><option value="1">≥ 1 jour</option><option value="31">≥ 31 jours</option><option value="61">≥ 61 jours</option><option value="91">≥ 91 jours</option><option value="181">&gt; 180 jours</option>
            </select>
          )}
          {visible('actif') && a('agents') && (
            <select className={select} value={filtres.actif === undefined ? '' : String(filtres.actif)} onChange={(e) => onChange({ actif: e.target.value === '' ? undefined : e.target.value === 'true' })}>
              <option value="">Agents : tous</option><option value="true">En ligne{meta?.seuil_actif_min ? ` (< ${meta.seuil_actif_min} min)` : ''}</option><option value="false">Hors ligne</option>
            </select>
          )}
          {visible('periode') && (a('visites') || a('arrivees') || a('relances') || a('photos') || a('localisations') || a('prospects') || a('credits')) && (
            <>
              <Input type="date" className="h-9" value={filtres.date_debut?.slice(0, 10) ?? ''} onChange={(e) => onChange({ date_debut: e.target.value ? new Date(e.target.value).toISOString() : undefined })} title="Début de période" />
              <Input type="date" className="h-9" value={filtres.date_fin?.slice(0, 10) ?? ''} onChange={(e) => onChange({ date_fin: e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : undefined })} title="Fin de période" />
            </>
          )}
        </div>
      )}

      {meta?.tronques?.length ? <p className="text-xs text-amber-700">Affichage limité à 2 000 éléments pour : {meta.tronques.join(', ')}. Précisez les filtres.</p> : null}
    </div>
  );
}
