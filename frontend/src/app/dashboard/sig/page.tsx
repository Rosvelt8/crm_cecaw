'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { EnTete } from '@/components/ui/kpi';
import Carte from '@/components/map/Carte';
import FiltresCarte from '@/components/carte/FiltresCarte';
import LegendeCarte from '@/components/carte/LegendeCarte';
import { useCouchesCarte } from '@/hooks/useCouchesCarte';
import { TYPES_PAR_DEFAUT, definitionType, type TypePoint } from '@/lib/carte/marqueurs';

/**
 * Cartographie générale : une seule collection de points filtrée côté serveur (périmètre de l'utilisateur),
 * une légende qui décrit exactement les marqueurs affichés, et une liste latérale synchronisée avec la carte.
 * Les paramètres d'URL (`?client_id=`, `?agent_id=`, `?zone_id=`, `?types=`) permettent d'arriver déjà filtré
 * depuis une fiche.
 */
export default function SigPage() {
  const params = useSearchParams();
  const initial = useMemo(() => {
    const n = (k: string) => (params.get(k) ? Number(params.get(k)) : undefined);
    const types = params.get('types')?.split(',').filter((t) => definitionType(t)) as TypePoint[] | undefined;
    return { types: types?.length ? types : TYPES_PAR_DEFAUT, client_id: n('client_id'), agent_id: n('agent_id'), zone_id: n('zone_id'), agence_id: n('agence_id'), search: params.get('search') ?? undefined };
  }, [params]);
  const { filtres, modifier, basculerType, reinitialiser, points, polygones, meta, chargement, erreur } = useCouchesCarte(initial);
  const [selection, setSelection] = useState<string | null>(null);
  const [recherche, setRecherche] = useState('');

  const liste = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return points.filter((p) => p.groupe !== 'zones' && (!q || (p.titre ?? '').toLowerCase().includes(q))).slice(0, 300);
  }, [points, recherche]);

  return (
    <div className="space-y-4">
      <EnTete titre="Cartographie" sousTitre="Agences, clientèle, crédits, impayés, garanties, agents et traces terrain — filtrés par agence, zone, agent, client ou état. Cliquez un point pour le détail et ses liens." />
      <Card><CardContent className="p-4">
        <FiltresCarte filtres={filtres} onChange={modifier} onToggleType={basculerType} onReset={reinitialiser} meta={meta} chargement={chargement} />
        {erreur && <p className="mt-2 text-sm text-destructive">{erreur}</p>}
      </CardContent></Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card><CardContent className="p-2">
          <Carte points={points} polygones={polygones} hauteur={620} selectionId={selection} onSelection={(id) => setSelection(id)} />
        </CardContent></Card>
        <Card className="flex max-h-[636px] flex-col overflow-hidden">
          <div className="border-b p-3 space-y-2">
            <p className="text-sm font-semibold">{points.length} point(s) · {polygones.length} zone(s)</p>
            <input className="h-8 w-full rounded-md border bg-background px-2 text-xs" placeholder="Filtrer la liste…" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
          </div>
          <ul className="flex-1 overflow-y-auto divide-y">
            {liste.length === 0 && <li className="p-4 text-center text-xs text-muted-foreground">Aucun point dans le périmètre et les filtres choisis.</li>}
            {liste.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => setSelection(p.id === selection ? null : p.id ?? null)} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-muted/50 ${selection === p.id ? 'bg-brand-50' : ''}`}>
                  <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.couleur }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p.titre}</span>
                    <span className="block truncate text-muted-foreground">{definitionType(p.groupe ?? '')?.label}{p.popup?.badges?.[0] ? ` · ${p.popup.badges[0].label}` : ''}</span>
                  </span>
                </button>
              </li>
            ))}
            {points.length > 300 && <li className="p-2 text-center text-[11px] text-muted-foreground">Liste limitée à 300 éléments ; affinez les filtres.</li>}
          </ul>
        </Card>
      </div>

      <LegendeCarte types={filtres.types} comptes={meta?.par_type} seuilActifMin={meta?.seuil_actif_min} />
      <p className="text-xs text-muted-foreground">Les agences, points de collecte et marchés n&apos;apparaissent que si leurs coordonnées sont renseignées (Paramètres › Agences, Organisation, Marchés). Le seuil « en ligne » des agents est le paramètre <code>terrain.seuil_actif_min</code>.</p>
    </div>
  );
}
