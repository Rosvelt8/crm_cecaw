'use client';

import { useMemo, useState } from 'react';
import { Check, Eraser, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import Carte, { type CartePoint, type CartePolygone } from '@/components/map/Carte';
import { msg } from '@/lib/apiHelpers';

type Sommet = [number, number]; // [lat, lng]

interface Props {
  /** Géométrie GeoJSON existante (`Polygon`), ou null. */
  geometrie: { type: string; coordinates: number[][][] } | null;
  couleur?: string;
  /** Points de contexte à afficher sous le polygone (clients de la zone, agence…). */
  contexte?: CartePoint[];
  onEnregistrer: (geometrie: { type: 'Polygon'; coordinates: number[][][] } | null) => Promise<unknown>;
  onAnnuler?: () => void;
}

/** Anneau GeoJSON ([lng, lat], fermé) → sommets [lat, lng] sans le point de fermeture. */
function sommetsDe(g: Props['geometrie']): Sommet[] {
  if (!g || g.type !== 'Polygon' || !g.coordinates[0]) return [];
  const anneau = g.coordinates[0].map(([lng, lat]) => [lat, lng] as Sommet);
  const [p, d] = [anneau[0], anneau[anneau.length - 1]];
  return anneau.length > 1 && p[0] === d[0] && p[1] === d[1] ? anneau.slice(0, -1) : anneau;
}

/**
 * Éditeur de périmètre d'une zone : chaque clic sur la carte ajoute un sommet, « Annuler le dernier » le retire,
 * « Effacer » repart de zéro. Le polygone est fermé et enregistré en GeoJSON (`Zone.geometrie`), ce qui
 * déclenche le recalcul des zones des clients côté serveur.
 */
export default function EditeurPolygone({ geometrie, couleur = '#6366f1', contexte = [], onEnregistrer, onAnnuler }: Props) {
  const [sommets, setSommets] = useState<Sommet[]>(() => sommetsDe(geometrie));
  const [occupe, setOccupe] = useState(false);

  const points = useMemo<CartePoint[]>(() => [
    ...contexte,
    ...sommets.map((s, i) => ({ id: `sommet:${i}`, lat: s[0], lng: s[1], couleur, numero: i + 1, titre: `Sommet ${i + 1}` })),
  ], [sommets, contexte, couleur]);
  const polygones = useMemo<CartePolygone[]>(() => (sommets.length >= 3 ? [{ anneau: sommets, couleur, titre: 'Périmètre' }] : []), [sommets, couleur]);
  const lignes = useMemo(() => (sommets.length === 2 ? [{ points: sommets, couleur, pointille: true }] : []), [sommets, couleur]);

  const enregistrer = async () => {
    if (sommets.length > 0 && sommets.length < 3) { toast.error('Un périmètre a au moins trois sommets.'); return; }
    setOccupe(true);
    try {
      const geo = sommets.length === 0 ? null : { type: 'Polygon' as const, coordinates: [[...sommets, sommets[0]].map(([lat, lng]) => [lng, lat])] };
      await onEnregistrer(geo);
      toast.success(geo ? 'Périmètre enregistré' : 'Périmètre supprimé');
    } catch (e) { toast.error(msg(e, 'Enregistrement impossible')); } finally { setOccupe(false); }
  };

  return (
    <div className="space-y-2">
      <Carte points={points} polygones={polygones} lignes={lignes} hauteur={420} onClicCarte={(p) => setSommets((s) => [...s, [p.lat, p.lng]])} cadrer={sommets.length === 0 && contexte.length > 0} />
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{sommets.length} sommet(s) — cliquez sur la carte pour en ajouter.</span>
        <span className="flex-1" />
        <Button type="button" size="sm" variant="outline" disabled={sommets.length === 0} onClick={() => setSommets((s) => s.slice(0, -1))}><Undo2 className="mr-1 h-3.5 w-3.5" />Annuler le dernier</Button>
        <Button type="button" size="sm" variant="outline" disabled={sommets.length === 0} onClick={() => setSommets([])}><Eraser className="mr-1 h-3.5 w-3.5" />Effacer</Button>
        {onAnnuler && <Button type="button" size="sm" variant="ghost" onClick={onAnnuler}>Fermer</Button>}
        <Button type="button" size="sm" variant="brand" disabled={occupe || (sommets.length > 0 && sommets.length < 3)} loading={occupe} onClick={enregistrer}><Check className="mr-1 h-3.5 w-3.5" />Enregistrer le périmètre</Button>
      </div>
    </div>
  );
}
