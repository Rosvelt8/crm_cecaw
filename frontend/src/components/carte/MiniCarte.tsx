'use client';

import Link from 'next/link';
import { Expand } from 'lucide-react';
import Carte, { type CartePoint, type CartePolygone } from '@/components/map/Carte';
import { useCouchesCarte, type FiltresCarte } from '@/hooks/useCouchesCarte';
import type { TypePoint } from '@/lib/carte/marqueurs';

interface Props {
  /** Filtres `/sig/points` de la fiche (ex. `{ client_id, types: ['clients','localisations','impayes'] }`). */
  filtres: Partial<FiltresCarte> & { types: TypePoint[] };
  /** Points supplémentaires fournis par la page (position d'un appareil, relevé en cours…). */
  points?: CartePoint[];
  polygones?: CartePolygone[];
  hauteur?: number;
  titre?: string;
  /** Lien « Agrandir » vers la cartographie générale avec les mêmes filtres (défaut : construit depuis `filtres`). */
  lienCarte?: string | null;
}

/**
 * Mini-carte de fiche : les points de l'entité (client, crédit, dossier) issus du même service que la
 * cartographie générale, avec un lien pour ouvrir la grande carte déjà filtrée.
 */
export default function MiniCarte({ filtres, points = [], polygones = [], hauteur = 240, titre, lienCarte }: Props) {
  const { points: charges, polygones: pgs, chargement, erreur } = useCouchesCarte(filtres, { delai: 0 });
  const tous = [...charges, ...points];
  const lien = lienCarte === null ? null : lienCarte ?? `/dashboard/sig?${new URLSearchParams(Object.entries({ ...filtres, types: filtres.types.join(',') }).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString()}`;
  if (!chargement && tous.length === 0 && pgs.length + polygones.length === 0) {
    return <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">{erreur ?? 'Aucune position enregistrée pour le moment.'}</p>;
  }
  return (
    <div className="space-y-1.5">
      {(titre || lien) && (
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-muted-foreground">{titre}</span>
          {lien && <Link href={lien} className="inline-flex items-center gap-1 text-brand-700 hover:underline"><Expand className="h-3 w-3" />Ouvrir la carte</Link>}
        </div>
      )}
      <Carte points={tous} polygones={[...pgs, ...polygones]} hauteur={hauteur} compact />
    </div>
  );
}
