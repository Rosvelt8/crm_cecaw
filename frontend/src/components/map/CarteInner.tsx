'use client';

import { useEffect, useRef } from 'react';
import { CircleMarker, MapContainer, Polygon, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { LatLngBoundsExpression, LatLngTuple } from 'leaflet';
import 'leaflet/dist/leaflet.css';

import type { CarteProps } from './Carte';
import { texteDuPopup, type CarteLigne, type CartePoint, type CartePolygone } from './types';

export type { CarteLigne, CartePoint, CartePolygone };

/** Recadre la carte sur l'ensemble des éléments dès qu'ils changent ; vole vers la sélection quand elle change. */
function Cadrage({ points, selection, actif }: { points: LatLngTuple[]; selection?: CartePoint | null; actif: boolean }) {
  const map = useMap();
  const precedente = useRef<string | null>(null);
  useEffect(() => {
    if (!actif || points.length === 0) return;
    if (points.length === 1) { map.setView(points[0], 15); return; }
    const bornes: LatLngBoundsExpression = points;
    map.fitBounds(bornes, { padding: [30, 30], maxZoom: 16 });
  }, [map, points, actif]);
  useEffect(() => {
    const id = selection?.id ?? null;
    if (id === precedente.current) return;
    precedente.current = id;
    if (selection) map.flyTo([selection.lat, selection.lng], Math.max(map.getZoom(), 15), { duration: 0.9 });
  }, [map, selection]);
  return null;
}

function ClicCarte({ onClic }: { onClic: (p: { lat: number; lng: number }) => void }) {
  useMapEvents({ click(e) { onClic({ lat: e.latlng.lat, lng: e.latlng.lng }); } });
  return null;
}

/**
 * Carte OpenStreetMap générique (moteur de repli) : points colorés, lignes (trajets prévu / réalisé) et polygones (zones).
 * Chargée côté client uniquement (Leaflet manipule `window`), via `Carte.tsx`.
 */
export default function CarteInner({ points = [], lignes = [], polygones = [], hauteur = 480, selectionId, onSelection, onClicCarte, cadrer = true, compact }: CarteProps) {
  const tous: LatLngTuple[] = [
    ...points.map((p) => [p.lat, p.lng] as LatLngTuple),
    ...lignes.flatMap((l) => l.points as LatLngTuple[]),
    ...polygones.flatMap((p) => p.anneau as LatLngTuple[]),
  ];
  const selection = selectionId ? points.find((p) => p.id === selectionId) ?? null : null;
  return (
    <MapContainer center={tous[0] ?? [4.05, 9.7]} zoom={12} style={{ height: hauteur, width: '100%', borderRadius: 8 }} scrollWheelZoom zoomControl={!compact}>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {onClicCarte && <ClicCarte onClic={onClicCarte} />}
      {polygones.map((p, i) => (
        <Polygon key={`pg${i}`} positions={p.anneau} pathOptions={{ color: p.couleur, weight: 2, fillOpacity: 0.12 }}>
          {(p.titre || p.popup) && <Popup>{p.popup?.titre ?? p.titre}</Popup>}
        </Polygon>
      ))}
      {lignes.map((l, i) => (
        <Polyline key={`l${i}`} positions={l.points} pathOptions={{ color: l.couleur, weight: l.epaisseur ?? 3, dashArray: l.pointille ? '8 8' : undefined }}>
          {l.titre && <Popup>{l.titre}</Popup>}
        </Polyline>
      ))}
      {points.map((p, i) => {
        const actif = !!p.id && p.id === selectionId;
        return (
          <CircleMarker key={p.id ?? `p${i}`} center={[p.lat, p.lng]} radius={actif ? (p.rayon ?? 6) + 3 : (p.rayon ?? 6)} pathOptions={{ color: actif ? '#2563eb' : '#ffffff', weight: actif ? 3 : 1.5, fillColor: p.couleur, fillOpacity: 0.9 }}
            eventHandlers={p.id && onSelection ? { click: () => onSelection(p.id!, p) } : undefined}>
            {(p.titre || p.detail || p.popup) && (() => { const t = p.popup ? texteDuPopup(p.popup) : { titre: p.titre, detail: p.detail }; const lien = p.popup?.actions?.find((a) => a.principale && !a.externe); return <Popup><strong>{t.titre}</strong>{t.detail && <><br />{t.detail}</>}{lien && <><br /><a href={lien.href}>{lien.label}</a></>}</Popup>; })()}
          </CircleMarker>
        );
      })}
      <Cadrage points={tous} selection={selection} actif={cadrer} />
    </MapContainer>
  );
}
