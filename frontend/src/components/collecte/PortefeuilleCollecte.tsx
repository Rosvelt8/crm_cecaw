'use client';
/* eslint-disable @typescript-eslint/no-explicit-any, react/no-unescaped-entities */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, MapPin, Plus, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { collecteApi } from '@/services/metierService';
import { clientService } from '@/services/clientService';
import { msg } from '@/lib/apiHelpers';
import { useCan } from '@/hooks/useCan';

interface ClientLigne { id: number; nom: string; prenom: string | null; telephone: string; quartier: string | null; latitude: string | number | null }

const nomComplet = (c: ClientLigne) => `${c.prenom ?? ''} ${c.nom}`.trim();

/**
 * Portefeuille de collecte d'un agent : les clients qu'il visite pour collecter. C'est à partir de lui que se
 * génèrent ses tournées de collecte ; sans portefeuille, aucune tournée de collecte n'est possible.
 */
export default function PortefeuilleCollecte({ agentId }: { agentId: number }) {
  const { can } = useCan();
  const modifier = can('collecte:UPDATE');
  const [liste, setListe] = useState<ClientLigne[]>([]);
  const [initial, setInitial] = useState<number[]>([]);
  const [chargement, setChargement] = useState(true);
  const [recherche, setRecherche] = useState('');
  const [resultats, setResultats] = useState<ClientLigne[]>([]);
  const [occupe, setOccupe] = useState(false);

  const charger = useCallback(async () => {
    try {
      const items = await collecteApi.portefeuille(agentId);
      const clients = (items as any[]).map((p) => p.client as ClientLigne);
      setListe(clients); setInitial(clients.map((c) => c.id));
    } catch (e) { toast.error(msg(e, 'Portefeuille indisponible')); } finally { setChargement(false); }
  }, [agentId]);
  useEffect(() => { void charger(); }, [charger]);

  // Recherche différée : pas de requête à chaque frappe.
  useEffect(() => {
    if (!modifier || recherche.trim().length < 2) { setResultats([]); return; }
    const t = setTimeout(() => {
      clientService.getClients({ search: recherche.trim(), per_page: 15 } as never)
        .then((r) => setResultats(r.data as ClientLigne[])).catch(() => setResultats([]));
    }, 300);
    return () => clearTimeout(t);
  }, [recherche, modifier]);

  const ajouter = (c: ClientLigne) => { if (!liste.some((x) => x.id === c.id)) setListe([...liste, c]); };
  const retirer = (id: number) => setListe(liste.filter((c) => c.id !== id));
  const modifie = liste.length !== initial.length || liste.some((c) => !initial.includes(c.id));
  const sansPosition = liste.filter((c) => c.latitude == null).length;

  const enregistrer = async () => {
    setOccupe(true);
    try {
      await collecteApi.definirPortefeuille(agentId, liste.map((c) => c.id));
      toast.success('Portefeuille enregistré');
      await charger();
    } catch (e) { toast.error(msg(e, 'Enregistrement impossible')); } finally { setOccupe(false); }
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">Portefeuille de collecte</h2>
          <p className="text-sm text-muted-foreground">Clients que cet agent visite pour collecter. Ses tournées de collecte se génèrent à partir de cette liste.</p>
        </div>
        {modifier && <Button variant="brand" size="sm" disabled={!modifie || occupe} onClick={enregistrer}>{occupe && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}Enregistrer le portefeuille</Button>}
      </div>

      {modifier && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" placeholder="Rechercher un client à ajouter (nom, téléphone)…" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
          </div>
          {resultats.length > 0 && (
            <ul className="max-h-56 overflow-y-auto divide-y rounded-lg border">
              {resultats.map((c) => {
                const deja = liste.some((x) => x.id === c.id);
                return (
                  <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span>{nomComplet(c)} <span className="text-muted-foreground">· {c.telephone}{c.quartier ? ` · ${c.quartier}` : ''}</span></span>
                    <Button size="sm" variant="outline" disabled={deja} onClick={() => ajouter(c)}><Plus className="h-3.5 w-3.5 mr-1" />{deja ? 'Ajouté' : 'Ajouter'}</Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {chargement ? <Loader2 className="h-4 w-4 animate-spin" /> : liste.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucun client dans le portefeuille : aucune tournée de collecte ne peut être générée pour cet agent.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{liste.length} client(s){sansPosition > 0 ? ` · ${sansPosition} sans position GPS (non placés sur la carte ni dans l'itinéraire)` : ''}</p>
          <ul className="max-h-80 overflow-y-auto divide-y rounded-lg border">
            {liste.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="flex items-center gap-2 min-w-0">
                  <MapPin className={`h-3.5 w-3.5 shrink-0 ${c.latitude == null ? 'text-muted-foreground/40' : 'text-emerald-600'}`} />
                  <span className="truncate">{nomComplet(c)}</span>
                  <span className="text-muted-foreground shrink-0">· {c.telephone}</span>
                </span>
                {modifier && <button type="button" aria-label={`Retirer ${nomComplet(c)}`} className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => retirer(c.id)}><X className="h-4 w-4" /></button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
