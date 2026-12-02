'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useMemo, useState } from 'react';
import { Eye, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { fcfa } from '@/components/ui/kpi';
import { formatDate } from '@/lib/utils';
import { msg } from '@/lib/apiHelpers';
import { MODES } from '@/lib/recouvrementLabels';

export type CorpsEncaissement = {
  montant: number;
  mode: 'especes' | 'virement' | 'compte' | 'cheque';
  type: 'echeance' | 'avance';
  imputer_surplus_en_avance?: boolean;
  reference?: string;
  date_paiement?: string;
  client_uid: string;
  compte_id?: number;
};

export interface ApercuImputation {
  type: 'echeance' | 'avance';
  lignes: { numero: number; dateEcheance: string; type: string; montant: number; capital: number; interet: number; penalite: number; tva: number; soldee: boolean }[];
  principal: number; surplus: number; echu: number; plafond: number; totalDu: number; resteDuApres: number; echeancesSoldees: number[];
}

interface Props {
  simuler: (c: CorpsEncaissement) => Promise<ApercuImputation>;
  encaisser: (c: CorpsEncaissement) => Promise<unknown>;
  apresSucces?: () => void | Promise<void>;
  modes?: CorpsEncaissement['mode'][];
  comptes?: { id: number; numero: string; solde: number }[];
  titre?: string;
}

const aujourdhui = () => new Date().toISOString().slice(0, 10);

/**
 * Un encaissement est soit un remboursement (l'échu puis l'échéance courante), soit une avance
 * (les échéances à venir). L'aperçu montre où chaque franc ira avant la confirmation ; un
 * identifiant est fixé à l'ouverture pour qu'un double clic ne crée pas deux paiements.
 */
export default function FormulaireEncaissement({ simuler, encaisser, apresSucces, modes = ['especes', 'virement', 'cheque'], comptes, titre = 'Encaisser' }: Props) {
  const [type, setType] = useState<'echeance' | 'avance'>('echeance');
  const [montant, setMontant] = useState(0);
  const [mode, setMode] = useState<CorpsEncaissement['mode']>(modes[0]);
  const [compteId, setCompteId] = useState<number | undefined>(comptes?.[0]?.id);
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(aujourdhui());
  const [surplusEnAvance, setSurplusEnAvance] = useState(false);
  const [apercu, setApercu] = useState<ApercuImputation | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [uid, setUid] = useState(() => crypto.randomUUID());

  const corps = useMemo<CorpsEncaissement>(() => ({
    montant, mode, type, imputer_surplus_en_avance: surplusEnAvance || undefined, reference: reference || undefined,
    date_paiement: date || undefined, client_uid: uid, compte_id: mode === 'compte' ? compteId : undefined,
  }), [montant, mode, type, surplusEnAvance, reference, date, uid, compteId]);

  const gererErreur = (e: any) => {
    const code = e?.response?.data?.code;
    if (code === 'SURPLUS_ECHU') {
      const d = e.response.data.data ?? {};
      toast.error(e.response.data.message, { duration: 10000, description: `Échu et échéance courante : ${fcfa(d.echu)} · surplus : ${fcfa(d.surplus)}`, action: { label: 'Mettre le surplus en avance', onClick: () => setSurplusEnAvance(true) } });
    } else if (code === 'ECHU_NON_SOLDE') {
      const d = e.response.data.data ?? {};
      toast.error(e.response.data.message, { duration: 10000, description: `Échu restant : ${fcfa(d.echu)}`, action: { label: 'Faire un remboursement', onClick: () => setType('echeance') } });
    } else toast.error(msg(e));
  };

  const voir = async () => {
    if (montant <= 0) return;
    setOccupe(true);
    try { setApercu(await simuler(corps)); } catch (e) { setApercu(null); gererErreur(e); } finally { setOccupe(false); }
  };

  const valider = async () => {
    if (montant <= 0) return;
    setOccupe(true);
    try {
      await encaisser(corps);
      toast.success(type === 'avance' ? 'Avance enregistrée' : 'Remboursement enregistré');
      setMontant(0); setReference(''); setApercu(null); setSurplusEnAvance(false); setUid(crypto.randomUUID());
      await apresSucces?.();
    } catch (e) { gererErreur(e); } finally { setOccupe(false); }
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-base flex items-center gap-2"><Wallet className="h-4 w-4" />{titre}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {([['echeance', 'Remboursement', "Règle l'échu, puis l'échéance en cours."], ['avance', 'Avance', 'Prépaie les échéances à venir, dans l\'ordre.']] as const).map(([v, l, aide]) => (
            <button key={v} type="button" onClick={() => { setType(v); setApercu(null); }} className={`rounded-lg border px-3 py-2 text-left text-sm transition ${type === v ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'hover:bg-muted/50'}`}>
              <span className="font-medium block">{l}</span>
              <span className="text-xs text-muted-foreground">{aide}</span>
            </button>
          ))}
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1.5"><Label>Montant</Label><Input type="number" min={0} value={montant || ''} onChange={(e) => { setMontant(Number(e.target.value)); setApercu(null); }} /></div>
          <div className="space-y-1.5"><Label>Mode</Label>
            <select className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={mode} onChange={(e) => setMode(e.target.value as CorpsEncaissement['mode'])}>
              {modes.map((m) => <option key={m} value={m}>{MODES[m]}</option>)}
            </select>
          </div>
          {mode === 'compte' && comptes && (
            <div className="space-y-1.5"><Label>Compte à débiter</Label>
              <select className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={compteId ?? ''} onChange={(e) => setCompteId(Number(e.target.value))}>
                {comptes.map((c) => <option key={c.id} value={c.id}>{c.numero} · {fcfa(c.solde)}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-1.5"><Label>Référence / reçu</Label><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="N° de reçu, virement…" /></div>
          <div className="space-y-1.5"><Label>Date du paiement</Label><Input type="date" value={date} max={aujourdhui()} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
        {type === 'echeance' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={surplusEnAvance} onChange={(e) => { setSurplusEnAvance(e.target.checked); setApercu(null); }} />
            Si le montant dépasse l'échu et l'échéance courante, enregistrer le surplus en avance (deux lignes, un seul reçu).
          </label>
        )}

        {apercu && (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-2">
            <p className="font-medium">Aperçu de l'imputation</p>
            <table className="w-full text-xs">
              <thead className="text-muted-foreground"><tr><th className="text-left py-1">Échéance</th><th className="text-left">Type</th><th className="text-right">Montant</th><th className="text-right">Capital</th><th className="text-right">Intérêts</th><th className="text-right">Pénalités</th><th className="text-left pl-2">État</th></tr></thead>
              <tbody>{apercu.lignes.map((l, i) => (
                <tr key={i} className="border-t"><td className="py-1">n°{l.numero} · {formatDate(l.dateEcheance)}</td><td>{l.type === 'avance' ? 'Avance' : 'Remboursement'}</td><td className="text-right tabular-nums">{fcfa(l.montant)}</td><td className="text-right tabular-nums">{fcfa(l.capital)}</td><td className="text-right tabular-nums">{fcfa(l.interet)}</td><td className="text-right tabular-nums">{fcfa(l.penalite)}</td><td className="pl-2">{l.soldee ? 'soldée' : 'partielle'}</td></tr>
              ))}</tbody>
            </table>
            <p className="text-xs text-muted-foreground">Échu : {fcfa(apercu.echu)} · plafond de ce type : {fcfa(apercu.plafond)}{apercu.surplus > 0 ? ` · surplus en avance : ${fcfa(apercu.surplus)}` : ''} · reste dû après : <span className="font-medium text-foreground">{fcfa(apercu.resteDuApres)}</span></p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={occupe || montant <= 0} onClick={() => void voir()}><Eye className="h-4 w-4 mr-1.5" />Aperçu</Button>
          <Button variant="brand" size="sm" disabled={occupe || montant <= 0} loading={occupe} onClick={() => void valider()}>{type === 'avance' ? "Enregistrer l'avance" : 'Enregistrer le remboursement'}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
