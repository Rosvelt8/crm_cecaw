'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Calendar, Crosshair, Layers, MapPin, Radio, RefreshCw, Route, Search, Signal, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import Carte, { type CarteLigne, type CartePoint } from '@/components/map/Carte';
import FiltresCarte from '@/components/carte/FiltresCarte';
import LegendeCarte from '@/components/carte/LegendeCarte';
import { useAgentsLive, type TerrainAgent, type TrajetAgent } from '@/hooks/useAgentsLive';
import { useCouchesCarte } from '@/hooks/useCouchesCarte';
import { agentService } from '@/services/agentService';
import { usePermissionsStore } from '@/stores/usePermissionsStore';
import { SEUIL_SILENCE_MIN, enHeuresDeService, niveauSilence, type NiveauSilence } from '@/lib/silenceAgent';

/** Couleurs de trace, distinctes entre elles et du fond de carte. */
const COULEURS = ['#b8860b', '#1d4ed8', '#059669', '#dc2626', '#7c3aed', '#0891b2', '#ea580c'];
const aujourdhui = () => new Date().toISOString().slice(0, 10);

function fraicheur(minutesAgo: number | null, seuilMin: number): string {
  if (minutesAgo === null) return 'Jamais localisé';
  if (minutesAgo < 1) return "À l'instant";
  if (minutesAgo < Math.max(seuilMin, 60)) return `il y a ${minutesAgo} min`;
  const h = Math.floor(minutesAgo / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.floor(h / 24)} j`;
}

const heure = (iso: string, secondes = false) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', ...(secondes ? { second: '2-digit' } : {}) });

/** Marqueur d'agent : initiales dans une pastille, verte en ligne, grise hors ligne, halo quand il émet. */
function pointAgent(a: TerrainAgent, seuilMin: number): CartePoint {
  const couleur = a.online ? '#10b981' : '#94a3b8';
  return {
    id: `agent:${a.id}`, lat: a.lat, lng: a.lng, couleur, icone: 'agent', texte: a.initials, pulse: a.online, titre: a.nom,
    popup: {
      titre: a.nom, sousTitre: a.matricule, badges: [{ label: a.online ? `En ligne (< ${seuilMin} min)` : 'Hors ligne', ton: a.online ? 'bon' : 'neutre' }],
      infos: [
        { icone: 'zone', label: 'Secteur', valeur: a.secteur || '—' },
        ...(a.equipe ? [{ icone: 'personne' as const, label: 'Équipe', valeur: a.equipe }] : []),
        ...(a.dernierePositionAt ? [{ icone: 'heure' as const, label: 'Dernière position', valeur: fraicheur(a.minutesAgo, seuilMin) }] : []),
        { icone: 'adresse', label: 'Coordonnées', valeur: `${a.lat.toFixed(4)}, ${a.lng.toFixed(4)}` },
      ],
      actions: [
        { label: 'Fiche', href: `/dashboard/collecte/agents/${a.id}`, principale: true, icone: 'voir' },
        { label: 'Tournées', href: '/dashboard/terrain/tournees', icone: 'tournee' },
        { label: 'Itinéraire', href: `https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}`, externe: true, icone: 'itineraire' },
      ],
    },
  };
}

/**
 * Suivi terrain : positions des agents en temps réel, itinéraires du jour (un ou plusieurs agents, à une date
 * donnée), demande de position au téléphone, alertes de suivi interrompu, et — sur demande — le portefeuille
 * de l'agent sélectionné (clients, impayés, passages) sur la même carte. Fusion des anciens écrans
 * « Terrain » et « Géolocalisation ».
 */
export default function TerrainPage() {
  const params = useSearchParams();
  const { estGlobal } = usePermissionsStore();
  const { agents, stats, seuilMin, loading, error, socketState, lastEventAt, reload, requestPosition } = useAgentsLive();
  const [search, setSearch] = useState('');
  const [filtreStatut, setFiltreStatut] = useState<'all' | 'online' | 'offline'>('all');
  const [filtreAgence, setFiltreAgence] = useState<string>('all');
  const agentInitial = params.get('agent');
  const [selectedId, setSelectedId] = useState<string | null>(agentInitial);
  const [compares, setCompares] = useState<string[]>([]);
  const [jour, setJour] = useState(aujourdhui);
  const [trajets, setTrajets] = useState<TrajetAgent[]>([]);
  const [chargementTrajets, setChargementTrajets] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [portefeuille, setPortefeuille] = useState(false);
  const couches = useCouchesCarte({ types: ['clients', 'impayes'], agent_id: agentInitial ? Number(agentInitial) : undefined }, { auto: false });

  // Portefeuille de l'agent sélectionné : chargé seulement si demandé, avec les filtres d'état de l'utilisateur.
  useEffect(() => {
    if (!portefeuille || !selectedId) return;
    void couches.recharger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portefeuille, selectedId, JSON.stringify(couches.filtres)]);
  /** Sélectionner un agent charge son trajet du jour, cible son portefeuille et demande une position immédiate à son téléphone. */
  const selectionner = useCallback(async (id: string | null) => {
    setSelectedId(id);
    couches.modifier({ agent_id: id ? Number(id) : undefined });
    if (!id) return;
    setSyncing(true);
    const joignable = await requestPosition(id);
    setSyncing(false);
    toast[joignable ? 'success' : 'info'](joignable ? "Position demandée au téléphone de l'agent." : 'Téléphone injoignable : dernière position connue affichée.');
  }, [requestPosition, couches.modifier]);

  // Itinéraires de la journée choisie : l'agent sélectionné, ou les agents cochés pour comparaison.
  useEffect(() => {
    const cibles = compares.length > 0 ? compares : selectedId ? [selectedId] : [];
    if (cibles.length === 0) { setTrajets([]); return; }
    let annule = false;
    setChargementTrajets(true);
    agentService.getTrajets(jour, cibles)
      .then((r) => { if (!annule) setTrajets(r.trajets.map((t, i) => ({ agent_id: t.agent_id, nom: t.nom, matricule: t.matricule, couleur: COULEURS[i % COULEURS.length], points: t.points }))); })
      .catch(() => { if (!annule) setTrajets([]); })
      .finally(() => { if (!annule) setChargementTrajets(false); });
    return () => { annule = true; };
  }, [jour, compares, selectedId, lastEventAt]);

  /** Agents dont le suivi s'est tu pendant les heures de service. */
  const alertes = useMemo(() => {
    if (!enHeuresDeService()) return { silencieux: [] as TerrainAgent[], absents: [] as TerrainAgent[] };
    const par = (n: NiveauSilence) => agents.filter((a) => niveauSilence(a.minutesAgo, a.dernierePositionAt) === n);
    return { silencieux: par('silencieux'), absents: par('absent') };
  }, [agents]);

  const agences = useMemo(() => [...new Set(agents.map((a) => a.agenceId).filter(Boolean))], [agents]);
  const filtres = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (filtreStatut === 'online' && !a.online) return false;
      if (filtreStatut === 'offline' && a.online) return false;
      if (filtreAgence !== 'all' && a.agenceId !== filtreAgence) return false;
      return !q || `${a.nom} ${a.matricule} ${a.secteur} ${a.equipe}`.toLowerCase().includes(q);
    });
  }, [agents, search, filtreStatut, filtreAgence]);
  const selectionne = agents.find((a) => a.id === selectedId);

  // Éléments de carte : agents, traces (ligne + relevés + départ), portefeuille éventuel.
  const points = useMemo<CartePoint[]>(() => {
    const pts = filtres.map((a) => pointAgent(a, seuilMin));
    for (const t of trajets) {
      if (t.points.length > 0) pts.push({ id: `depart:${t.agent_id}`, lat: t.points[0].latitude, lng: t.points[0].longitude, couleur: t.couleur, icone: 'depart', titre: `${t.nom} · départ ${heure(t.points[0].releve_at)}` });
      if (compares.length === 0) for (const [i, p] of t.points.entries()) pts.push({ id: `releve:${t.agent_id}:${i}`, lat: p.latitude, lng: p.longitude, couleur: t.couleur, rayon: 4, titre: `${heure(p.releve_at, true)} · ${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}` });
    }
    if (portefeuille && selectedId) pts.push(...couches.points);
    return pts;
  }, [filtres, trajets, compares.length, seuilMin, portefeuille, selectedId, couches.points]);
  const lignes = useMemo<CarteLigne[]>(() => trajets.filter((t) => t.points.length > 1).map((t) => ({ points: t.points.map((p) => [p.latitude, p.longitude] as [number, number]), couleur: t.couleur, epaisseur: 4, titre: `${t.nom} · ${t.points.length} relevés` })), [trajets]);

  return (
    <div className="-mx-4 -mb-4 -mt-4 flex flex-col lg:-mx-8 lg:-mb-8 lg:-mt-8 lg:flex-row" style={{ height: 'calc(100vh - 56px)' }}>
      {/* ── Panneau latéral ─────────────────────────────────────────────── */}
      <div className="z-10 flex h-[42vh] w-full shrink-0 flex-col border-b bg-background shadow-sm lg:h-full lg:w-80 lg:border-b-0 lg:border-r">
        <div className="space-y-2 border-b px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold leading-none">Suivi terrain</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground"><span className={cn('font-bold', stats.online > 0 ? 'text-emerald-600' : 'text-slate-400')}>{stats.online}</span> / {stats.total} en ligne (&lt; {seuilMin} min)</p>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold', socketState === 'live' ? 'bg-emerald-50 text-emerald-700' : socketState === 'connecting' ? 'bg-amber-50 text-amber-700' : 'bg-muted text-muted-foreground')} title={lastEventAt ? `Dernier signal ${heure(lastEventAt, true)}` : undefined}>
                {socketState === 'live' ? <Radio className="h-3 w-3 animate-pulse" /> : <WifiOff className="h-3 w-3" />}
                {socketState === 'live' ? 'Temps réel' : socketState === 'connecting' ? 'Connexion…' : 'Hors flux'}
              </span>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={reload} disabled={loading} aria-label="Rafraîchir"><RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /></Button>
            </div>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-8 pl-8 text-xs" placeholder="Nom, matricule, secteur, équipe…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="flex gap-1.5">
            <select className="h-8 flex-1 rounded-md border bg-background px-2 text-xs" value={filtreStatut} onChange={(e) => setFiltreStatut(e.target.value as typeof filtreStatut)}>
              <option value="all">Tous</option><option value="online">En ligne</option><option value="offline">Hors ligne</option>
            </select>
            {estGlobal && agences.length > 1 && (
              <select className="h-8 flex-1 rounded-md border bg-background px-2 text-xs" value={filtreAgence} onChange={(e) => { setFiltreAgence(e.target.value); void selectionner(null); }}>
                <option value="all">Toutes les agences</option>{agences.map((id) => <option key={id} value={id}>Agence #{id}</option>)}
              </select>
            )}
          </div>
        </div>

        {(alertes.silencieux.length > 0 || alertes.absents.length > 0) && (
          <div className="border-b bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" />Suivi interrompu pour {alertes.silencieux.length + alertes.absents.length} agent(s)</p>
            {alertes.silencieux.length > 0 && <p><span className="font-semibold">Plus rien depuis {SEUIL_SILENCE_MIN} min :</span> {alertes.silencieux.map((a) => a.nom || a.matricule).join(', ')}</p>}
            {alertes.absents.length > 0 && <p><span className="font-semibold">Aucune position aujourd&apos;hui :</span> {alertes.absents.map((a) => a.nom || a.matricule).join(', ')}</p>}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {loading ? <p className="p-6 text-center text-xs text-muted-foreground">Chargement…</p>
            : error ? <p className="p-6 text-center text-xs text-destructive">{error}</p>
              : filtres.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">Aucun agent n&apos;a transmis de position dans votre périmètre.</p>
                : filtres.map((a) => (
                  <div key={a.id} className={cn('flex items-center gap-2 border-b border-border/50 px-2 transition-colors hover:bg-muted/50', selectedId === a.id ? 'border-l-[3px] border-l-brand-500 bg-brand-50' : 'border-l-[3px] border-l-transparent')}>
                    <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-brand-600" checked={compares.includes(a.id)} onChange={(e) => setCompares((prev) => (e.target.checked ? [...prev, a.id] : prev.filter((x) => x !== a.id)))} aria-label={`Comparer l'itinéraire de ${a.nom}`} />
                    <button type="button" className="flex flex-1 items-center gap-2 py-2 text-left" onClick={() => void selectionner(a.id === selectedId ? null : a.id)}>
                      <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white', a.online ? 'bg-emerald-500' : 'bg-slate-400')}>{a.initials}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold leading-tight">{a.nom}</span>
                        <span className="block truncate font-mono text-[10px] text-muted-foreground">{a.matricule}{a.secteur ? ` · ${a.secteur}` : ''}</span>
                        <span className={cn('block text-[10px]', a.online ? 'text-emerald-600' : 'text-muted-foreground/70')}>{fraicheur(a.minutesAgo, seuilMin)}</span>
                      </span>
                      {a.online ? <Signal className="h-3 w-3 shrink-0 text-emerald-500" /> : <WifiOff className="h-3 w-3 shrink-0 text-muted-foreground/30" />}
                    </button>
                  </div>
                ))}
        </div>

        <div className="space-y-1.5 border-t bg-muted/20 p-2.5 text-[11px]">
          <label className="flex items-center gap-1.5"><Calendar className="h-3.5 w-3.5 text-muted-foreground" />Itinéraires du
            <input type="date" value={jour} max={aujourdhui()} onChange={(e) => setJour(e.target.value)} className="h-7 flex-1 rounded border bg-background px-2 text-xs" />
          </label>
          {compares.length > 0 && <button type="button" className="text-brand-700 underline" onClick={() => setCompares([])}>Effacer la comparaison ({compares.length})</button>}
          {selectionne && (
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={portefeuille} onChange={(e) => setPortefeuille(e.target.checked)} /><Layers className="h-3.5 w-3.5 text-muted-foreground" />Afficher le portefeuille de {selectionne.nom.split(' ')[0]}</label>
          )}
        </div>
      </div>

      {/* ── Carte ────────────────────────────────────────────────────────── */}
      <div className="relative h-[58vh] flex-1 overflow-hidden lg:h-full">
        <Carte points={points} lignes={lignes} polygones={portefeuille ? couches.polygones : []} hauteur="100%" selectionId={selectedId ? `agent:${selectedId}` : null}
          onSelection={(id) => { if (id.startsWith('agent:')) void selectionner(id.slice(6) === selectedId ? null : id.slice(6)); }} />

        <div className="pointer-events-none absolute left-1/2 top-3 z-[400] -translate-x-1/2">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-brand-100 bg-background/95 px-4 py-1.5 text-[11px] font-semibold shadow-sm">
            {chargementTrajets || syncing ? <Crosshair className="h-3.5 w-3.5 animate-spin text-brand-600" /> : <Route className="h-3.5 w-3.5 text-brand-600" />}
            {trajets.length > 0
              ? trajets.map((t) => <span key={t.agent_id} className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: t.couleur }} />{t.nom || t.matricule} · {t.points.length} pts</span>)
              : selectedId || compares.length > 0 ? 'Aucun relevé transmis ce jour-là.' : <><MapPin className="h-3.5 w-3.5" />{stats.total} agent(s) — sélectionnez-en un, ou cochez-en plusieurs pour comparer.</>}
          </div>
        </div>

        {portefeuille && selectedId && (
          <div className="absolute bottom-3 left-3 right-3 z-[400] max-h-[45%] overflow-y-auto rounded-lg border bg-background/95 p-3 shadow-lg lg:right-auto lg:w-[380px]">
            <FiltresCarte compact filtres={couches.filtres} onChange={couches.modifier} onToggleType={couches.basculerType} meta={couches.meta} chargement={couches.chargement}
              masquer={['agence', 'agent', 'utilisateur', 'zone']} typesDisponibles={['clients', 'domiciles', 'activites', 'prospects', 'impayes', 'credits', 'arrivees', 'localisations']} />
            <LegendeCarte className="mt-2 border-0 p-0 shadow-none" types={couches.filtres.types} comptes={couches.meta?.par_type} />
            {couches.erreur && <p className="mt-1 text-xs text-destructive">{couches.erreur}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
