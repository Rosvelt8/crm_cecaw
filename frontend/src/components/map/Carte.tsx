'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import type { CarteLigne, CartePoint, CartePolygone } from './types';
import { webglDisponible } from './CarteRiche';

export type { CarteLigne, CartePoint, CartePolygone };
export type { ActionCarte, BadgeCarte, IconeCarte, InfoCarte, PopupCarte } from './types';

const chargement = <div className="h-[480px] w-full flex items-center justify-center rounded-lg bg-muted text-sm text-muted-foreground">Chargement de la carte…</div>;
const CarteRiche = dynamic(() => import('./CarteRiche'), { ssr: false, loading: () => chargement });
const CarteInner = dynamic(() => import('./CarteInner'), { ssr: false, loading: () => chargement });

export interface CarteProps {
  points?: CartePoint[];
  lignes?: CarteLigne[];
  polygones?: CartePolygone[];
  /** Hauteur en pixels, ou `'100%'` pour remplir le conteneur (écran Terrain). */
  hauteur?: number | '100%';
  /** Point mis en avant (`CartePoint.id`) : anneau de sélection et recentrage. */
  selectionId?: string | null;
  /** Clic sur un marqueur identifié. */
  onSelection?: (id: string, point: CartePoint) => void;
  /** Clic sur le fond de carte (saisie d'une position, sommet d'un polygone). */
  onClicCarte?: (p: { lat: number; lng: number }) => void;
  /** Recadrer automatiquement sur les éléments quand ils changent (défaut : oui). */
  cadrer?: boolean;
  /** Sans contrôles ni recadrage animé : mini-carte de fiche. */
  compact?: boolean;
}

/**
 * Carte générique. Moteur principal : MapLibre (mapcn) sur le fond gratuit OpenFreeMap. Si WebGL est indisponible, si le
 * fond ne se charge pas, ou si NEXT_PUBLIC_CARTE_MOTEUR=leaflet, on revient à la carte Leaflet / OpenStreetMap d'origine.
 */
export default function Carte(props: CarteProps) {
  const force = process.env.NEXT_PUBLIC_CARTE_MOTEUR === 'leaflet';
  const [repli, setRepli] = useState(false);
  // WebGL se teste côté navigateur uniquement (ce composant n'est rendu qu'après authentification).
  const [sansWebgl] = useState(() => typeof document !== 'undefined' && !webglDisponible());
  if (force || repli || sansWebgl) {
    return (
      <div className={props.hauteur === '100%' ? 'h-full' : 'space-y-1'}>
        {(repli || sansWebgl) && !force && <p className="text-[11px] text-muted-foreground">Carte simplifiée (le fond de carte principal n&apos;a pas pu être chargé).</p>}
        <CarteInner {...props} />
      </div>
    );
  }
  return <CarteRiche {...props} onEchec={() => setRepli(true)} />;
}
