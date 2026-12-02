'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface MetaPagination { page?: number; per_page?: number; total?: number; total_pages?: number }
export interface ResultatPage<T> { data: T[]; meta?: MetaPagination }

type Filtres = Record<string, string | number | boolean | undefined>;

interface Options<F extends Filtres> {
  perPage?: number;
  /** Délai d'anti-rebond de la recherche (ms). */
  delai?: number;
  filtresInitiaux?: F;
}

/**
 * Pagination, recherche et filtres côté serveur : une seule requête par page, la recherche est
 * anti-rebondie et tout changement de filtre ramène à la première page. Remplace `fetchAllPages` +
 * filtrage local (50 appels pour 5 000 clients) par `GET ?page=&per_page=&search=&…`.
 */
export function usePaginationServeur<T, F extends Filtres = Filtres>(
  charger: (params: Filtres & { page: number; per_page: number; search?: string }) => Promise<ResultatPage<T>>,
  options: Options<F> = {},
) {
  const perPage = options.perPage ?? 25;
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [searchEffective, setSearchEffective] = useState('');
  const [filtres, setFiltresEtat] = useState<F>((options.filtresInitiaux ?? {}) as F);
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const requete = useRef(0);
  const chargerRef = useRef(charger);
  useEffect(() => { chargerRef.current = charger; });

  // Anti-rebond de la recherche : la requête ne part qu'après une pause de saisie.
  useEffect(() => {
    const t = setTimeout(() => { setSearchEffective(search.trim()); setPage(1); }, options.delai ?? 350);
    return () => clearTimeout(t);
  }, [search, options.delai]);

  const cleFiltres = JSON.stringify(filtres);
  const recharger = useCallback(async () => {
    const n = ++requete.current;
    setLoading(true);
    try {
      const params: Filtres & { page: number; per_page: number; search?: string } = { ...(JSON.parse(cleFiltres) as F), page, per_page: perPage };
      if (searchEffective) params.search = searchEffective;
      for (const k of Object.keys(params)) if (params[k] === '' || params[k] === 'all') delete params[k];
      const r = await chargerRef.current(params);
      if (n !== requete.current) return;
      setItems(r.data ?? []);
      setTotal(r.meta?.total ?? r.data?.length ?? 0);
      setErreur(null);
    } catch (e) {
      if (n === requete.current) { setErreur((e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Chargement impossible'); setItems([]); }
    } finally {
      if (n === requete.current) setLoading(false);
    }
  }, [page, perPage, searchEffective, cleFiltres]);

  useEffect(() => { void recharger(); }, [recharger]);

  const setFiltres = useCallback((patch: Partial<F>) => { setFiltresEtat((f) => ({ ...f, ...patch })); setPage(1); }, []);
  const reinitialiser = useCallback(() => { setFiltresEtat((options.filtresInitiaux ?? {}) as F); setSearch(''); setPage(1); }, [options.filtresInitiaux]);
  const totalPages = Math.max(1, Math.ceil(total / perPage));

  const pagination = useMemo(() => ({ page: Math.min(page, totalPages), totalPages, total, perPage, setPage, hasPrev: page > 1, hasNext: page < totalPages }), [page, totalPages, total, perPage]);

  return { items, total, loading, erreur, search, setSearch, filtres, setFiltres, reinitialiser, recharger, pagination, retirer: (pred: (x: T) => boolean) => { setItems((l) => l.filter((x) => !pred(x))); setTotal((t) => Math.max(0, t - 1)); } };
}
