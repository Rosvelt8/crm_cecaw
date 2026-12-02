'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CartePoint, CartePolygone } from '@/components/map/types';
import { sigApi, type FiltresPoints, type MetaPoints } from '@/services/metierService';
import { TYPES_PAR_DEFAUT, versElementsCarte, type FeaturePoint, type TypePoint } from '@/lib/carte/marqueurs';
import { msg } from '@/lib/apiHelpers';

export type FiltresCarte = Omit<FiltresPoints, 'types'> & { types: TypePoint[] };

export const FILTRES_VIDES: FiltresCarte = { types: TYPES_PAR_DEFAUT };

/**
 * Charge les points de `/sig/points` pour un jeu de filtres, avec anti-rebond, et les traduit en éléments
 * de carte. Le périmètre est appliqué par le serveur : le hook n'a rien à savoir du rôle de l'utilisateur.
 */
export function useCouchesCarte(initial: Partial<FiltresCarte> = {}, options: { auto?: boolean; delai?: number } = {}) {
  const [filtres, setFiltres] = useState<FiltresCarte>({ ...FILTRES_VIDES, ...initial });
  const [features, setFeatures] = useState<FeaturePoint[]>([]);
  const [meta, setMeta] = useState<MetaPoints | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const requete = useRef(0);

  const charger = useCallback(async (f: FiltresCarte) => {
    const n = ++requete.current;
    if (f.types.length === 0) { setFeatures([]); return; }
    setChargement(true);
    try {
      const r = await sigApi.points(f);
      if (n !== requete.current) return;
      setFeatures(r.collection.features as FeaturePoint[]);
      setMeta(r.meta);
      setErreur(null);
    } catch (e) {
      if (n === requete.current) setErreur(msg(e, 'Chargement de la carte impossible'));
    } finally {
      if (n === requete.current) setChargement(false);
    }
  }, []);

  const cle = JSON.stringify(filtres);
  useEffect(() => {
    if (options.auto === false) return;
    const t = setTimeout(() => { void charger(JSON.parse(cle) as FiltresCarte); }, options.delai ?? 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, charger, options.auto]);

  const { points, polygones } = useMemo(() => versElementsCarte(features), [features]);
  const modifier = useCallback((patch: Partial<FiltresCarte>) => setFiltres((f) => ({ ...f, ...patch })), []);
  const basculerType = useCallback((t: TypePoint) => setFiltres((f) => ({ ...f, types: f.types.includes(t) ? f.types.filter((x) => x !== t) : [...f.types, t] })), []);
  const reinitialiser = useCallback(() => setFiltres({ ...FILTRES_VIDES, ...initial }), [initial]);

  return {
    filtres, setFiltres, modifier, basculerType, reinitialiser,
    features, points, polygones, meta, chargement, erreur,
    recharger: () => charger(filtres),
  };
}

/** Points d'un type donné (pour une liste latérale synchronisée avec la carte). */
export const pointsDuType = (points: CartePoint[], type: TypePoint) => points.filter((p) => p.groupe === type);
export type { CartePoint, CartePolygone };
