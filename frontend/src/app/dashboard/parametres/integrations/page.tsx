'use client';
/* eslint-disable @typescript-eslint/no-explicit-any, react/no-unescaped-entities */

import { useCallback, useEffect, useState } from 'react';
import { Copy, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { EnTete, Onglets } from '@/components/ui/kpi';
import { integrationApi, synchroApi, type Dictionnaire, type ImportSynchro } from '@/services/metierService';
import { useCan } from '@/hooks/useCan';
import { msg, telecharger } from '@/lib/apiHelpers';
import { formatDateTime } from '@/lib/utils';

type Onglet = 'synchro' | 'webhooks' | 'journal';

export default function IntegrationsPage() {
  const [onglet, setOnglet] = useState<Onglet>('synchro');
  return (
    <div className="space-y-4">
      <EnTete titre="Intégrations" sousTitre="Synchronisation avec les core bankings (Cloudbank, Auxobank), webhooks sortants signés et journal technique des échanges" />
      <Onglets valeur={onglet} onChange={setOnglet} options={[{ id: 'synchro', label: 'Synchronisation core banking' }, { id: 'webhooks', label: 'Webhooks' }, { id: 'journal', label: "Journal des échanges" }]} />
      {onglet === 'synchro' ? <Synchronisation /> : onglet === 'webhooks' ? <Webhooks /> : <Journal />}
    </div>
  );
}

const TYPE_CHAMP: Record<string, string> = { texte: 'texte', entier: 'entier', decimal: 'décimal', date: 'date', datetime: 'date et heure', booleen: '0 / 1', enum: 'liste' };

/**
 * Templates et dictionnaire des données attendues des core bankings : ce que la DSI de CECAW doit
 * extraire, dans quel ordre, avec quelles valeurs. Les fichiers remplis seront déposés ici (import, Lot 6b).
 */
function Synchronisation() {
  const { can } = useCan();
  const peutImporter = can('integration:CONFIGURE');
  const [dico, setDico] = useState<Dictionnaire | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [imports, setImports] = useState<ImportSynchro[]>([]);
  const [detail, setDetail] = useState<ImportSynchro | null>(null);
  const [depot, setDepot] = useState<{ source: string; table: string; fichier: File | null }>({ source: 'cloudbank', table: 'produits', fichier: null });
  const [occupe, setOccupe] = useState(false);
  const chargerImports = useCallback(async () => { try { setImports(await synchroApi.imports()); } catch { setImports([]); } }, []);
  useEffect(() => { synchroApi.dictionnaire().then(setDico).catch((e) => setErreur(msg(e, 'Accès refusé'))); void chargerImports(); }, [chargerImports]);
  if (erreur) return <p className="text-destructive text-sm">{erreur}</p>;
  if (!dico) return <p className="text-sm text-muted-foreground">Chargement…</p>;
  const dl = (chemin: string, nom: string) => telecharger(chemin, nom).catch((e) => toast.error(msg(e)));
  const importer = async () => {
    if (!depot.fichier) return;
    setOccupe(true);
    try {
      const r = await synchroApi.importer(depot.source, depot.table, depot.fichier);
      toast[r.lignesRejetees > 0 ? 'warning' : 'success'](`${r.lignesImportees} / ${r.lignesLues} ligne(s) importée(s)${r.lignesRejetees ? `, ${r.lignesRejetees} rejetée(s)` : ''}`);
      setDetail(r); setDepot((d) => ({ ...d, fichier: null })); await chargerImports();
    } catch (e) { toast.error(msg(e, 'Import impossible'), { duration: 10000 }); await chargerImports(); } finally { setOccupe(false); }
  };
  const STATUT: Record<string, 'success' | 'destructive' | 'warning'> = { termine: 'success', echec: 'destructive', en_cours: 'warning' };
  return (
    <div className="space-y-4">
      {peutImporter && (
        <Card><CardHeader><CardTitle className="text-base">Déposer un extrait</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
          <div className="grid gap-2 sm:grid-cols-4">
            <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={depot.source} onChange={(e) => setDepot({ ...depot, source: e.target.value })}><option value="cloudbank">Cloudbank</option><option value="auxobank">Auxobank</option><option value="autre">Autre source</option></select>
            <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={depot.table} onChange={(e) => setDepot({ ...depot, table: e.target.value })}>{dico.ordre_import.map((t, i) => <option key={t} value={t}>{i + 1}. {dico.tables.find((x) => x.table === t)?.libelle ?? t}</option>)}</select>
            <Input type="file" accept=".csv,text/csv" className="h-9" onChange={(e) => setDepot({ ...depot, fichier: e.target.files?.[0] ?? null })} />
            <Button variant="brand" size="sm" disabled={!depot.fichier || occupe} loading={occupe} onClick={importer}>Importer</Button>
          </div>
          <p className="text-xs text-muted-foreground">Respectez l'ordre : {dico.ordre_import.join(' → ')}. Une ligne dont la référence est inconnue (client, compte, contrat…) est rejetée avec sa raison ; les fiches déjà saisies dans le CRM (même téléphone, pièce, numéro de compte ou référence) sont rattachées, pas dupliquées. Les paramètres <code>synchro.agence_defaut</code>, <code>synchro.commercial_defaut</code> et <code>synchro.agent_systeme</code> doivent être renseignés (Paramètres › Système).</p>
        </CardContent></Card>
      )}

      {imports.length > 0 && (
        <Card><CardHeader><CardTitle className="text-base">Derniers imports</CardTitle></CardHeader><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted text-muted-foreground uppercase"><tr><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Source</th><th className="px-3 py-2 text-left">Table</th><th className="px-3 py-2 text-left">Fichier</th><th className="px-3 py-2 text-right">Lues</th><th className="px-3 py-2 text-right">Importées</th><th className="px-3 py-2 text-right">Rejetées</th><th className="px-3 py-2 text-left">Statut</th><th className="px-3 py-2 text-left">Par</th><th /></tr></thead>
            <tbody>{imports.map((i) => (
              <tr key={i.id} className="border-t">
                <td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(i.createdAt)}</td><td className="px-3 py-1.5">{i.source}</td><td className="px-3 py-1.5">{i.table}</td><td className="px-3 py-1.5 truncate max-w-[180px]">{i.fichier}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{i.lignesLues}</td><td className="px-3 py-1.5 text-right tabular-nums">{i.lignesImportees}</td><td className={`px-3 py-1.5 text-right tabular-nums ${i.lignesRejetees ? 'text-amber-700 font-medium' : ''}`}>{i.lignesRejetees}</td>
                <td className="px-3 py-1.5"><Badge variant={STATUT[i.statut] ?? 'outline'}>{i.statut}</Badge></td><td className="px-3 py-1.5">{i.lancePar ? `${i.lancePar.prenom} ${i.lancePar.nom}` : 'planificateur'}</td>
                <td className="px-3 py-1.5 text-right"><Button size="sm" variant="ghost" onClick={async () => { try { setDetail(await synchroApi.import(i.id)); } catch (e) { toast.error(msg(e)); } }}>Rapport</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </CardContent></Card>
      )}

      {detail?.rapport && (
        <Card><CardHeader><CardTitle className="text-base flex flex-wrap items-center gap-2">Rapport — {detail.table} · {detail.fichier} <Badge variant={STATUT[detail.statut] ?? 'outline'}>{detail.statut}</Badge><Button size="sm" variant="ghost" className="ml-auto" onClick={() => setDetail(null)}>Fermer</Button></CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {detail.rapport.erreur && <p className="text-destructive">{detail.rapport.erreur}</p>}
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center">
              {([['Lues', detail.rapport.lues], ['Créées', detail.rapport.creees], ['Mises à jour', detail.rapport.mises_a_jour], ['Rattachées', detail.rapport.rattachees], ['Importées', detail.rapport.importees], ['Rejetées', detail.rapport.rejetees]] as const).map(([l, n]) => (
                <div key={l} className="rounded-md border p-2"><p className="text-[11px] uppercase text-muted-foreground">{l}</p><p className="text-lg font-bold tabular-nums">{n}</p></div>
              ))}
            </div>
            {Object.keys(detail.rapport.jointures_manquantes).length > 0 && <p className="text-xs"><span className="font-medium">Références inconnues :</span> {Object.entries(detail.rapport.jointures_manquantes).map(([k, v]) => `${k} : ${v}`).join(' · ')} — importez d'abord la table référencée, ou faites compléter l'extrait.</p>}
            {Object.keys(detail.rapport.avertissements).length > 0 && <p className="text-xs"><span className="font-medium">Avertissements :</span> {Object.entries(detail.rapport.avertissements).map(([k, v]) => `${k.replace(/_/g, ' ')} : ${v}`).join(' · ')}</p>}
            {detail.rapport.colonnes_inconnues.length > 0 && <p className="text-xs text-muted-foreground">Colonnes ignorées (hors dictionnaire) : {detail.rapport.colonnes_inconnues.join(', ')}</p>}
            {detail.rapport.rejets.length > 0 && (
              <div className="max-h-72 overflow-y-auto rounded-md border">
                <table className="w-full text-xs"><thead className="bg-muted text-muted-foreground"><tr><th className="px-2 py-1 text-left">Ligne</th><th className="px-2 py-1 text-left">Identifiant</th><th className="px-2 py-1 text-left">Raison</th></tr></thead>
                  <tbody>{detail.rapport.rejets.map((r, i) => <tr key={i} className="border-t"><td className="px-2 py-1 tabular-nums">{r.ligne}</td><td className="px-2 py-1 font-mono">{r.id ?? '—'}</td><td className="px-2 py-1">{r.raison}</td></tr>)}</tbody></table>
                {detail.rapport.rejetees > detail.rapport.rejets.length && <p className="p-2 text-[11px] text-muted-foreground">{detail.rapport.rejets.length} premiers rejets affichés sur {detail.rapport.rejetees}.</p>}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card><CardContent className="p-4 space-y-2 text-sm">
        <p>Les données du CRM proviennent des core bankings. Chaque table ci-dessous correspond à un fichier CSV (<code>{dico.format.separateur}</code> comme séparateur, {dico.format.encodage}, dates {dico.format.dates}) ; l'ordre d'import est : <strong>{dico.ordre_import.join(' → ')}</strong>. Les soldes et capitaux restants dus sont copiés, jamais recalculés.</p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" variant="brand" onClick={() => dl(synchroApi.cheminDictionnaireCsv(), 'dictionnaire-synchro-cecaw.csv')}>Télécharger le dictionnaire (CSV)</Button>
          {dico.tables.map((t) => <Button key={t.table} size="sm" variant="outline" onClick={() => dl(synchroApi.cheminTemplate(t.table), `${t.table}.csv`)}>Template {t.libelle}</Button>)}
        </div>
        <p className="text-xs text-muted-foreground">Périodicités reconnues : {Object.entries(dico.correspondances_periodicite).map(([k, v]) => `${k} → ${v}`).join(' · ')} (paramètre <code>synchro.periodicites</code>, à compléter avec les libellés « Business_Libelle_* » de CECAW).</p>
      </CardContent></Card>
      {dico.tables.map((t, i) => (
        <Card key={t.table}>
          <CardHeader className="cursor-pointer" onClick={() => setOuverte((o) => (o === t.table ? null : t.table))}>
            <CardTitle className="text-base flex flex-wrap items-center gap-2"><Badge variant="outline">{i + 1}</Badge>{t.libelle} <span className="text-xs font-normal text-muted-foreground">{t.table}.csv · {t.champs.length} colonnes · clé {t.cle} · modèle CRM {t.modele}</span></CardTitle>
            <p className="text-xs text-muted-foreground">{t.description}</p>
          </CardHeader>
          {ouverte === t.table && (
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted text-muted-foreground uppercase"><tr><th className="px-3 py-2 text-left">Colonne</th><th className="px-3 py-2 text-left">Type</th><th className="px-3 py-2 text-left">Oblig.</th><th className="px-3 py-2 text-left">Description</th><th className="px-3 py-2 text-left">Exemple</th><th className="px-3 py-2 text-left">Cible CRM</th></tr></thead>
                <tbody>{t.champs.map((c) => (
                  <tr key={c.nom} className="border-t">
                    <td className="px-3 py-1.5 font-mono">{c.nom}</td>
                    <td className="px-3 py-1.5">{TYPE_CHAMP[c.type] ?? c.type}{c.valeurs ? <span className="block text-muted-foreground">{c.valeurs.join(', ')}</span> : null}</td>
                    <td className="px-3 py-1.5">{c.obligatoire ? 'oui' : 'non'}</td>
                    <td className="px-3 py-1.5">{c.description}</td>
                    <td className="px-3 py-1.5 font-mono text-muted-foreground">{c.exemple}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">{c.cible}</td>
                  </tr>
                ))}</tbody>
              </table>
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}

function Webhooks() {
  const { can } = useCan();
  const modif = can('integration:CONFIGURE');
  const [items, setItems] = useState<any[]>([]);
  const [f, setF] = useState({ nom: '', url: '', evenements: '*' });
  const [secret, setSecret] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const charger = useCallback(async () => { try { setItems(await integrationApi.webhooks()); setErreur(null); } catch (e) { setErreur(msg(e, 'Accès refusé')); } }, []);
  useEffect(() => { void charger(); }, [charger]);
  if (erreur) return <p className="text-destructive text-sm">{erreur}</p>;
  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 space-y-2">
        {items.length === 0 && <p className="text-sm text-muted-foreground py-6 text-center">Aucun webhook.</p>}
        {items.map((w) => (
          <Card key={w.id}><CardContent className="p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-sm">{w.nom}</span><span className="flex items-center gap-2"><Badge variant={w.actif ? 'success' : 'destructive'}>{w.actif ? 'Actif' : 'Suspendu'}</Badge>{w.echecsConsecutifs > 0 && <Badge variant="warning">{w.echecsConsecutifs} échec(s)</Badge>}</span></div>
            <p className="text-xs text-muted-foreground break-all">{w.url}</p><p className="text-xs">Événements : {w.evenements.join(', ')}</p>
            {modif && <div className="flex gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={async () => { try { const r = await integrationApi.testerWebhook(w.id); if (r.ok) toast.success('Test réussi'); else toast.error(`Échec : ${r.erreur ?? `HTTP ${r.statut_http}`}`); await charger(); } catch (e) { toast.error(msg(e)); } }}>Tester</Button>
              <Button size="sm" variant="ghost" onClick={async () => { try { await integrationApi.modifierWebhook(w.id, { actif: !w.actif }); await charger(); } catch (e) { toast.error(msg(e)); } }}>{w.actif ? 'Suspendre' : 'Réactiver'}</Button>
              <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm(`Supprimer « ${w.nom} » ?`)) { try { await integrationApi.supprimerWebhook(w.id); await charger(); } catch (e) { toast.error(msg(e)); } } }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}
          </CardContent></Card>
        ))}
      </div>
      {modif && (
        <Card><CardHeader><CardTitle className="text-base">Nouveau webhook</CardTitle></CardHeader><CardContent className="space-y-2">
          <Input placeholder="Nom" value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} /><Input placeholder="https://…" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
          <Input placeholder="Événements (séparés par des virgules, * pour tous)" value={f.evenements} onChange={(e) => setF({ ...f, evenements: e.target.value })} />
          <p className="text-xs text-muted-foreground">Exemples : credit.decaisse, credit.remboursement, recouvrement.escalade, kyc.traite.</p>
          <Button variant="brand" size="sm" disabled={!f.nom.trim() || !/^https?:\/\//.test(f.url)} onClick={async () => { try { const w = await integrationApi.creerWebhook({ nom: f.nom, url: f.url, evenements: f.evenements.split(',').map((x) => x.trim()).filter(Boolean) }); setSecret(w.secret); setF({ nom: '', url: '', evenements: '*' }); await charger(); } catch (e) { toast.error(msg(e)); } }}>Créer</Button>
          {secret && <div className="rounded-md border border-warning/40 bg-warning-50 p-2 space-y-1"><p className="text-xs text-warning-700">Secret de signature, affiché une seule fois. Le destinataire vérifie l'en-tête X-CECAW-Signature (HMAC-SHA256 du corps).</p><p className="font-mono text-xs break-all">{secret}</p><Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(secret); toast.success('Copié'); }}><Copy className="h-3.5 w-3.5 mr-1" />Copier</Button></div>}
        </CardContent></Card>
      )}
    </div>
  );
}

function Journal() {
  const [items, setItems] = useState<any[]>([]);
  const [systeme, setSysteme] = useState('');
  const [statut, setStatut] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { integrationApi.journal({ systeme: systeme || undefined, statut: statut || undefined, per_page: 100 }).then((r) => { setItems(r.items); setErreur(null); }).catch((e) => setErreur(msg(e, 'Accès refusé'))); }, [systeme, statut]);
  if (erreur) return <p className="text-destructive text-sm">{erreur}</p>;
  return (
    <div className="space-y-3">
      <div className="flex gap-2"><select className="h-10 rounded-lg border bg-background px-3 text-sm" value={systeme} onChange={(e) => setSysteme(e.target.value)}><option value="">Tous les systèmes</option><option value="sms">SMS</option><option value="webhook">Webhooks</option><option value="comptabilite">Comptabilité</option></select>
        <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={statut} onChange={(e) => setStatut(e.target.value)}><option value="">Tous statuts</option><option value="ok">Réussis</option><option value="echec">Échecs</option></select></div>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead className="bg-muted text-xs uppercase text-muted-foreground"><tr><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Système</th><th className="px-3 py-2 text-left">Référence</th><th className="px-3 py-2 text-left">Statut</th><th className="px-3 py-2 text-right">HTTP</th><th className="px-3 py-2 text-right">Durée</th></tr></thead>
        <tbody>{items.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">Aucun échange</td></tr>}
          {items.map((x) => (<tr key={x.id} className="border-t" title={`${x.requete ?? ''}\n→ ${x.reponse ?? ''}`}><td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(x.createdAt)}</td><td className="px-3 py-1.5">{x.systeme} <span className="text-xs text-muted-foreground">{x.direction}</span></td><td className="px-3 py-1.5">{x.reference ?? '—'}</td><td className="px-3 py-1.5"><Badge variant={x.statut === 'ok' ? 'success' : 'destructive'}>{x.statut}</Badge></td><td className="px-3 py-1.5 text-right">{x.codeHttp ?? '—'}</td><td className="px-3 py-1.5 text-right">{x.dureeMs != null ? `${x.dureeMs} ms` : '—'}</td></tr>))}</tbody></table></CardContent></Card>
    </div>
  );
}
