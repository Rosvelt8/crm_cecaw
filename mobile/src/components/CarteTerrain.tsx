import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Camera, Map, ViewAnnotation, type CameraRef } from '@maplibre/maplibre-react-native';
import Feather from '@expo/vector-icons/Feather';
import { colors, fonts, radius, shadow } from '../theme';

/** Fond de carte gratuit, sans clé ni compte (même fournisseur que le back-office). */
const STYLE_CARTE = 'https://tiles.openfreemap.org/styles/liberty';

export type TypePoint = 'visite' | 'client' | 'activite' | 'prospect' | 'impaye';

export interface PointCarte {
  /** Identifiant unique sur la carte : « type:id ». */
  cle: string;
  type: TypePoint;
  lat: number;
  lng: number;
  titre: string;
  sousTitre?: string;
  /** Numéro d'ordre affiché sur les visites de la tournée. */
  numero?: number;
  /** Couleur d'état (visite réalisée / manquée, classe de retard…). */
  couleur?: string;
  refId: number;
  telephone?: string | null;
}

export interface Position { lat: number; lng: number }

export interface CarteTerrainRef {
  recentrerSurMoi: () => void;
  cadrerTout: () => void;
}

/** Même référentiel que le back-office (`lib/carte/marqueurs.ts`) : couleur et pictogramme par type. */
export const COULEUR_TYPE: Record<TypePoint, string> = { visite: colors.brand, client: colors.success, activite: '#8b5cf6', prospect: colors.warning, impaye: colors.danger };
const LIBELLE_TYPE: Record<TypePoint, string> = { visite: 'Visites', client: 'Clients', activite: 'Activités', prospect: 'Prospects', impaye: 'Impayés' };
const ICONE_TYPE: Record<TypePoint, React.ComponentProps<typeof Feather>['name']> = { visite: 'flag', client: 'user', activite: 'briefcase', prospect: 'user-plus', impaye: 'alert-octagon' };
const ORDRE: TypePoint[] = ['visite', 'client', 'activite', 'prospect', 'impaye'];

/** Pastille d'un point : numérotée pour les visites, avec pictogramme pour le reste. */
function Pastille({ p, actif }: { p: PointCarte; actif: boolean }) {
  const fond = p.couleur ?? COULEUR_TYPE[p.type];
  return (
    <View style={[styles.pastille, { backgroundColor: fond }, actif && styles.pastilleActive]}>
      {p.numero !== undefined ? <Text style={styles.numero}>{p.numero}</Text> : <Feather name={ICONE_TYPE[p.type]} size={14} color="#fff" />}
    </View>
  );
}

/**
 * Carte MapLibre de l'agent : sa propre position, les visites de la tournée (numérotées), ses clients
 * (domicile et lieu d'activité), ses prospects et ses dossiers en retard. La légende sert de filtre : un appui
 * masque ou réaffiche un type ; la recherche filtre par nom. Un appui sur un point le sélectionne.
 */
export default function CarteTerrain({
  points, moi, selection, onSelect, refCarte, recherche: rechercheExterne,
}: {
  points: PointCarte[];
  moi: Position | null;
  selection: string | null;
  onSelect: (p: PointCarte | null) => void;
  refCarte?: React.Ref<CarteTerrainRef>;
  /** Recherche imposée par l'écran parent ; sans elle, un champ de recherche est affiché sur la carte. */
  recherche?: string;
}) {
  const camera = useRef<CameraRef>(null);
  const cadre = useRef(false);
  const [masques, setMasques] = useState<Set<TypePoint>>(new Set());
  const [rechercheLocale, setRechercheLocale] = useState('');
  const [rechercheOuverte, setRechercheOuverte] = useState(false);
  const recherche = (rechercheExterne ?? rechercheLocale).trim().toLowerCase();

  const typesPresents = useMemo(() => ORDRE.filter((t) => points.some((p) => p.type === t)), [points]);
  const visibles = useMemo(() => points.filter((p) => !masques.has(p.type) && (!recherche || `${p.titre} ${p.sousTitre ?? ''}`.toLowerCase().includes(recherche))), [points, masques, recherche]);
  const comptes = useMemo(() => { const c: Partial<Record<TypePoint, number>> = {}; for (const p of points) c[p.type] = (c[p.type] ?? 0) + 1; return c; }, [points]);

  const cadrer = useCallback((liste: PointCarte[]) => {
    const coords: [number, number][] = liste.map((p) => [p.lng, p.lat]);
    if (moi) coords.push([moi.lng, moi.lat]);
    if (coords.length === 0) return;
    if (coords.length === 1) { camera.current?.flyTo({ center: coords[0], zoom: 15, duration: 600 }); return; }
    const lngs = coords.map((c) => c[0]); const lats = coords.map((c) => c[1]);
    camera.current?.fitBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], { padding: { top: 90, right: 50, bottom: 60, left: 50 }, duration: 700 });
  }, [moi]);
  const cadrerTout = useCallback(() => cadrer(visibles), [cadrer, visibles]);
  const recentrerSurMoi = useCallback(() => { if (moi) camera.current?.flyTo({ center: [moi.lng, moi.lat], zoom: 16, duration: 600 }); }, [moi]);

  useImperativeHandle(refCarte, () => ({ recentrerSurMoi, cadrerTout }), [recentrerSurMoi, cadrerTout]);

  // Premier cadrage dès que des éléments sont connus : l'agent voit tout, sans manipulation.
  useEffect(() => {
    if (cadre.current) return;
    if (points.length > 0 || moi) { cadre.current = true; setTimeout(cadrerTout, 400); }
  }, [points, moi, cadrerTout]);

  // Une recherche qui ne laisse que quelques points recadre sur eux : on trouve un client sans le chercher du doigt.
  useEffect(() => {
    if (recherche && visibles.length > 0 && visibles.length <= 5) cadrer(visibles);
  }, [recherche, visibles, cadrer]);

  const basculer = (t: TypePoint) => {
    setMasques((m) => { const n = new Set(m); if (n.has(t)) n.delete(t); else n.add(t); return n; });
    if (selection?.startsWith(`${t}:`)) onSelect(null);
  };

  return (
    <View style={styles.conteneur}>
      <Map style={StyleSheet.absoluteFill} mapStyle={STYLE_CARTE} compass attribution logo={false} onPress={() => onSelect(null)}>
        <Camera ref={camera} initialViewState={{ center: moi ? [moi.lng, moi.lat] : [9.7, 4.05], zoom: 12 }} />
        {visibles.map((p) => (
          <ViewAnnotation key={p.cle} id={p.cle} lngLat={[p.lng, p.lat]} anchor="center" onPress={() => onSelect(p)}>
            <Pastille p={p} actif={selection === p.cle} />
          </ViewAnnotation>
        ))}
        {moi ? (
          <ViewAnnotation id="moi" lngLat={[moi.lng, moi.lat]} anchor="center">
            <View style={styles.moiHalo}><View style={styles.moiPoint} /></View>
          </ViewAnnotation>
        ) : null}
      </Map>

      <View style={styles.boutons}>
        <Pressable style={styles.bouton} onPress={cadrerTout} accessibilityLabel="Tout voir"><Feather name="maximize" size={18} color={colors.text} /></Pressable>
        <Pressable style={[styles.bouton, !moi && { opacity: 0.4 }]} onPress={recentrerSurMoi} disabled={!moi} accessibilityLabel="Me localiser"><Feather name="crosshair" size={18} color={colors.text} /></Pressable>
        {rechercheExterne === undefined ? (
          <Pressable style={[styles.bouton, rechercheOuverte && styles.boutonActif]} onPress={() => { setRechercheOuverte((v) => !v); if (rechercheOuverte) setRechercheLocale(''); }} accessibilityLabel="Rechercher"><Feather name="search" size={18} color={rechercheOuverte ? '#fff' : colors.text} /></Pressable>
        ) : null}
      </View>

      {/* Légende-filtre : un appui masque ou réaffiche le type ; le compte indique ce qui est chargé. */}
      <View style={styles.legende}>
        {typesPresents.map((t) => {
          const masque = masques.has(t);
          return (
            <Pressable key={t} style={[styles.legendeItem, masque && styles.legendeMasque]} onPress={() => basculer(t)} accessibilityLabel={`${masque ? 'Afficher' : 'Masquer'} ${LIBELLE_TYPE[t]}`}>
              <View style={[styles.legendePoint, { backgroundColor: COULEUR_TYPE[t] }]} />
              <Text style={styles.legendeTexte}>{LIBELLE_TYPE[t]} {comptes[t]}</Text>
            </Pressable>
          );
        })}
        <View style={styles.legendeItem}><View style={[styles.legendePoint, { backgroundColor: '#2563eb' }]} /><Text style={styles.legendeTexte}>Moi</Text></View>
      </View>

      {rechercheOuverte && rechercheExterne === undefined ? (
        <View style={styles.recherche}>
          <Feather name="search" size={14} color={colors.muted} />
          <TextInput style={styles.rechercheInput} placeholder="Nom, quartier…" value={rechercheLocale} onChangeText={setRechercheLocale} autoFocus returnKeyType="search" placeholderTextColor={colors.mutedLight} />
          <Text style={styles.rechercheCompte}>{visibles.length}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  conteneur: { flex: 1, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  pastille: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 2.5, borderColor: '#fff', ...shadow.raised },
  pastilleActive: { width: 38, height: 38, borderRadius: 19, borderWidth: 3, borderColor: '#2563eb' },
  numero: { color: '#fff', fontFamily: fonts.bold, fontSize: 13 },
  moiHalo: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(37,99,235,0.22)', alignItems: 'center', justifyContent: 'center' },
  moiPoint: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#2563eb', borderWidth: 3, borderColor: '#fff' },
  boutons: { position: 'absolute', right: 10, top: 10, gap: 8 },
  bouton: { width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', ...shadow.raised },
  boutonActif: { backgroundColor: colors.brand },
  legende: { position: 'absolute', left: 10, top: 10, flexDirection: 'row', flexWrap: 'wrap', maxWidth: '72%', gap: 6, backgroundColor: 'rgba(255,255,255,0.92)', paddingHorizontal: 8, paddingVertical: 5, borderRadius: radius.md },
  legendeItem: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, paddingVertical: 2, borderRadius: radius.sm },
  legendeMasque: { opacity: 0.35 },
  legendePoint: { width: 9, height: 9, borderRadius: 5 },
  legendeTexte: { fontFamily: fonts.medium, fontSize: 10, color: colors.textSoft },
  recherche: { position: 'absolute', left: 10, right: 60, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surface, borderRadius: radius.md, paddingHorizontal: 10, height: 40, ...shadow.raised },
  rechercheInput: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.text },
  rechercheCompte: { fontFamily: fonts.semibold, fontSize: 12, color: colors.muted },
});
