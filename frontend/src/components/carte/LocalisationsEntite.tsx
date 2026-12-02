'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, MapPin, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import Carte, { type CartePoint } from '@/components/map/Carte';
import { localisationService, TYPES_LOCALISATION, type Localisation, type Rattachement, type TypeLocalisation } from '@/services/localisationService';
import { couleurPoint, definitionEtat } from '@/lib/carte/marqueurs';
import { msg } from '@/lib/apiHelpers';
import { formatDate } from '@/lib/utils';

interface Props {
  rattachement: Rattachement;
  /** L'utilisateur peut ajouter / supprimer (droit `crm:UPDATE`, `credit:UPDATE`…). */
  editable?: boolean;
  /** Types proposés à l'ajout (une garantie n'a qu'un type `garantie`). */
  types?: TypeLocalisation[];
  /** Points de contexte affichés avec les localisations (ex. position historique de la fiche). */
  contexte?: CartePoint[];
  hauteur?: number;
  onChange?: (liste: Localisation[]) => void;
}

/**
 * Localisations multiples d'une entité (Lot 2) : liste, carte, ajout par pointage ou GPS, suppression.
 * La localisation principale est reflétée dans les colonnes historiques (`latitude/longitude`) par le serveur.
 */
export default function LocalisationsEntite({ rattachement, editable, types, contexte = [], hauteur = 280, onChange }: Props) {
  const [liste, setListe] = useState<Localisation[]>([]);
  const [chargement, setChargement] = useState(true);
  const [ajout, setAjout] = useState<{ type: TypeLocalisation; libelle: string; adresse: string; position: { lat: number; lng: number } | null; principale: boolean } | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const cle = JSON.stringify(rattachement);
  const surChangement = useRef(onChange);
  useEffect(() => { surChangement.current = onChange; });

  // Rechargée quand le rattachement change ou après un ajout / une suppression (`version`).
  useEffect(() => {
    let annule = false;
    localisationService.lister(JSON.parse(cle) as Rattachement)
      .then((l) => { if (annule) return; setListe(l); surChangement.current?.(l); })
      .catch((e) => { if (!annule) toast.error(msg(e, 'Localisations indisponibles')); })
      .finally(() => { if (!annule) setChargement(false); });
    return () => { annule = true; };
  }, [cle, version]);
  const charger = useCallback(async () => setVersion((v) => v + 1), []);

  const points = useMemo<CartePoint[]>(() => [
    ...contexte,
    ...liste.map((l) => ({ id: `loc:${l.id}`, lat: Number(l.latitude), lng: Number(l.longitude), couleur: couleurPoint('localisations', l.type), icone: 'localisation' as const, pulse: false, titre: `${definitionEtat(l.type).label}${l.libelle ? ` · ${l.libelle}` : ''}`, detail: l.adresse ?? undefined })),
    ...(ajout?.position ? [{ id: 'nouvelle', lat: ajout.position.lat, lng: ajout.position.lng, couleur: '#2563eb', icone: 'localisation' as const, titre: 'Nouvelle localisation', pulse: true }] : []),
  ], [liste, contexte, ajout?.position]);

  const detecter = () => {
    if (!navigator.geolocation || !ajout) return;
    navigator.geolocation.getCurrentPosition((p) => setAjout({ ...ajout, position: { lat: p.coords.latitude, lng: p.coords.longitude } }), () => toast.error('Position indisponible'), { enableHighAccuracy: true, timeout: 8000 });
  };

  const enregistrer = async () => {
    if (!ajout?.position) return;
    setOccupe(true);
    try {
      await localisationService.ajouter(JSON.parse(cle) as Rattachement, { type: ajout.type, latitude: ajout.position.lat, longitude: ajout.position.lng, libelle: ajout.libelle || null, adresse: ajout.adresse || null, principale: ajout.principale, source: 'saisie_web' });
      toast.success('Localisation ajoutée'); setAjout(null); await charger();
    } catch (e) { toast.error(msg(e)); } finally { setOccupe(false); }
  };
  const supprimer = async (l: Localisation) => {
    if (!window.confirm('Supprimer cette localisation ?')) return;
    try { await localisationService.supprimer(l.id); toast.success('Localisation supprimée'); await charger(); } catch (e) { toast.error(msg(e)); }
  };

  const typesProposes = TYPES_LOCALISATION.filter((t) => !types || types.includes(t.v));

  return (
    <div className="space-y-3">
      {(points.length > 0 || ajout) && (
        <Carte points={points} hauteur={hauteur} compact selectionId={selection} onSelection={setSelection} cadrer={!ajout?.position}
          onClicCarte={ajout ? (p) => setAjout({ ...ajout, position: p }) : undefined} />
      )}
      {chargement ? <p className="text-xs text-muted-foreground">Chargement…</p> : liste.length === 0 && !ajout ? <p className="text-xs text-muted-foreground">Aucune localisation enregistrée.</p> : (
        <ul className="divide-y rounded-md border text-sm">
          {liste.map((l) => (
            <li key={l.id} className={`flex items-center gap-2 px-3 py-2 ${selection === `loc:${l.id}` ? 'bg-brand-50' : ''}`}>
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSelection(`loc:${l.id}`)}>
                <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: couleurPoint('localisations', l.type) }} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{definitionEtat(l.type).label}{l.libelle ? ` · ${l.libelle}` : ''}{l.principale && <Star className="ml-1 inline h-3 w-3 fill-amber-400 text-amber-500" />}</span>
                  <span className="block truncate text-xs text-muted-foreground">{l.adresse ? `${l.adresse} · ` : ''}{Number(l.latitude).toFixed(5)}, {Number(l.longitude).toFixed(5)}{l.zone ? ` · ${l.zone.nom}` : ''} · {formatDate(l.releveAt)}{l.relevePar ? ` par ${l.relevePar.prenom} ${l.relevePar.nom}` : ''}</span>
                </span>
              </button>
              <a className="text-xs text-brand-700 hover:underline" href={`https://www.google.com/maps/dir/?api=1&destination=${l.latitude},${l.longitude}`} target="_blank" rel="noreferrer">Itinéraire</a>
              {editable && <button type="button" className="text-destructive" onClick={() => supprimer(l)} aria-label="Supprimer"><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      )}
      {editable && !ajout && <Button type="button" size="sm" variant="outline" onClick={() => setAjout({ type: typesProposes[0]?.v ?? 'autre', libelle: '', adresse: '', position: null, principale: liste.length === 0 })}><Plus className="mr-1 h-3.5 w-3.5" />Ajouter une localisation</Button>}
      {editable && ajout && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm">
          <div className="grid gap-2 sm:grid-cols-3">
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={ajout.type} onChange={(e) => setAjout({ ...ajout, type: e.target.value as TypeLocalisation })}>{typesProposes.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
            <Input className="h-9" placeholder="Libellé (ex. boutique du marché)" value={ajout.libelle} onChange={(e) => setAjout({ ...ajout, libelle: e.target.value })} />
            <Input className="h-9" placeholder="Adresse" value={ajout.adresse} onChange={(e) => setAjout({ ...ajout, adresse: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
            {ajout.position ? <span className="font-mono">{ajout.position.lat.toFixed(6)}, {ajout.position.lng.toFixed(6)}</span> : <span className="text-muted-foreground">Cliquez sur la carte pour placer le point…</span>}
            <Button type="button" size="sm" variant="outline" className="h-7" onClick={detecter}><LocateFixed className="mr-1 h-3.5 w-3.5" />Ma position</Button>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={ajout.principale} onChange={(e) => setAjout({ ...ajout, principale: e.target.checked })} />Principale</label>
            <span className="flex-1" />
            <Button type="button" size="sm" variant="ghost" onClick={() => setAjout(null)}>Annuler</Button>
            <Button type="button" size="sm" variant="brand" disabled={!ajout.position || occupe} loading={occupe} onClick={enregistrer}>Enregistrer</Button>
          </div>
        </div>
      )}
    </div>
  );
}
