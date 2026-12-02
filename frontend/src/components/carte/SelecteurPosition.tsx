'use client';

import { useMemo } from 'react';
import Carte, { type CartePoint } from '@/components/map/Carte';

interface Props {
  value: { lat: number; lng: number } | null;
  onChange: (coords: { lat: number; lng: number }) => void;
  hauteur?: number;
  /** Points de contexte (autres localisations de la fiche, agence…), non déplaçables. */
  contexte?: CartePoint[];
}

/**
 * Saisie d'une position sur la carte principale (MapLibre, repli Leaflet) : un clic place le marqueur,
 * un nouveau clic le déplace. Remplace l'ancien sélecteur Leaflet seul : même fond, mêmes marqueurs partout.
 */
export default function SelecteurPosition({ value, onChange, hauteur = 300, contexte = [] }: Props) {
  const points = useMemo<CartePoint[]>(() => [
    ...contexte,
    ...(value ? [{ id: 'position', lat: Number(value.lat), lng: Number(value.lng), couleur: '#2563eb', icone: 'localisation' as const, titre: 'Position choisie', pulse: true }] : []),
  ], [value, contexte]);
  return <Carte points={points} hauteur={hauteur} onClicCarte={onChange} cadrer={points.length > 0} compact />;
}
