import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Loading, Mono, SectionTitle } from '../../src/components/ui';
import { encaisser, getDossier, historique, simulerEncaissement, type ApercuImputation } from '../../src/api/recouvrement';
import { errorMessage } from '../../src/api/client';
import { estRefus, queueTerrain } from '../../src/lib/queue';
import { formatDate, formatDateTime, formatMontant } from '../../src/lib/format';
import type { CorpsEncaissement, DossierRecouvrement, EntreeHistorique } from '../../src/types';
import { colors, fonts, radius, spacing } from '../../src/theme';

const TYPES_HISTO: Record<string, string> = { encaissement: 'Encaissement', relance: 'Relance', promesse: 'Promesse', plan: 'Plan', dossier: 'Dossier', escalade: 'Escalade', acte: 'Acte', journal: 'Journal' };
const MODES: { v: CorpsEncaissement['mode']; l: string }[] = [{ v: 'especes', l: 'Espèces' }, { v: 'virement', l: 'Virement' }, { v: 'cheque', l: 'Chèque' }];

async function positionCourante(): Promise<{ latitude: number; longitude: number } | undefined> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return undefined;
    const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { latitude: p.coords.latitude, longitude: p.coords.longitude };
  } catch {
    return undefined;
  }
}

/**
 * Dossier impayé : encaisser sur place (remboursement ou avance) avec aperçu de l'imputation
 * quand le réseau le permet, mise en file sinon ; et l'historique complet du dossier.
 */
export default function DossierRecouvrementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const dossierId = Number(id);

  const [d, setD] = useState<DossierRecouvrement | null>(null);
  const [histo, setHisto] = useState<EntreeHistorique[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onglet, setOnglet] = useState<'encaisser' | 'historique'>('encaisser');

  const [type, setType] = useState<'echeance' | 'avance'>('echeance');
  const [montant, setMontant] = useState('');
  const [mode, setMode] = useState<CorpsEncaissement['mode']>('especes');
  const [reference, setReference] = useState('');
  const [surplusEnAvance, setSurplusEnAvance] = useState(false);
  const [apercu, setApercu] = useState<ApercuImputation | null>(null);
  const [uid, setUid] = useState(() => Crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!Number.isFinite(dossierId)) return;
    setError(null);
    try {
      const [dossier, h] = await Promise.all([getDossier(dossierId), historique(dossierId).catch(() => [] as EntreeHistorique[])]);
      setD(dossier);
      setHisto(h);
    } catch (e) {
      setError(errorMessage(e, 'Impossible de charger ce dossier.'));
    } finally {
      setLoading(false);
    }
  }, [dossierId]);

  useEffect(() => {
    load();
  }, [load]);

  const valeur = Number(montant.replace(/\s/g, '').replace(',', '.'));
  const corps = (): CorpsEncaissement => ({
    montant: valeur, mode, type, imputer_surplus_en_avance: surplusEnAvance || undefined, reference: reference.trim() || undefined,
    date_paiement: new Date().toISOString(), client_uid: uid,
  });

  const voir = async () => {
    if (!Number.isFinite(valeur) || valeur <= 0) { setNote('Saisissez un montant supérieur à zéro.'); return; }
    setBusy(true); setNote(null);
    try {
      setApercu(await simulerEncaissement(dossierId, corps()));
    } catch (e) {
      setApercu(null);
      setNote(estRefus(e) ? errorMessage(e) : "Aperçu indisponible hors réseau : l'encaissement sera imputé à la synchronisation.");
    } finally { setBusy(false); }
  };

  const valider = async () => {
    if (!Number.isFinite(valeur) || valeur <= 0) { setNote('Saisissez un montant supérieur à zéro.'); return; }
    setBusy(true); setNote(null);
    const pos = await positionCourante();
    const c = { ...corps(), ...(pos ?? {}) };
    try {
      const r = await encaisser(dossierId, c);
      Alert.alert(r.cloture ? 'Crédit soldé' : 'Encaissement enregistré', `${formatMontant(valeur)} ${type === 'avance' ? "en avance" : 'reçus'}${r.solde_restant != null ? ` · reste dû ${formatMontant(r.solde_restant)}` : ''}.`);
      setMontant(''); setReference(''); setApercu(null); setSurplusEnAvance(false); setUid(Crypto.randomUUID());
      await load();
    } catch (e) {
      if (estRefus(e)) { setNote(errorMessage(e)); return; }
      // Hors couverture : conservé et rejoué dans l'ordre à la prochaine synchronisation.
      await queueTerrain({ uid, kind: 'encaissement', dossierId, corps: c });
      Alert.alert('Enregistré hors ligne', `${errorMessage(e)}\n\nL'encaissement est conservé sur le téléphone et sera transmis à la prochaine synchronisation.`);
      setMontant(''); setReference(''); setApercu(null); setSurplusEnAvance(false); setUid(Crypto.randomUUID());
    } finally { setBusy(false); }
  };

  if (loading) return <Loading label="Chargement du dossier..." />;
  if (error) return <View style={{ padding: spacing.md }}><ErrorNote message={error} /></View>;
  if (!d) return <EmptyState title="Dossier introuvable" />;

  const du = Number(d.montantImpaye) + Number(d.penalites);
  const promesse = d.promesses?.find((p) => p.statut === 'en_cours' || p.statut === 'partielle');
  const clos = d.statut === 'regularise' || d.statut === 'irrecouvrable' || d.statut === 'contentieux';

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <Text style={styles.heroName}>{`${d.client.prenom ?? ''} ${d.client.nom}`.trim()}</Text>
        <Mono style={styles.heroMono}>{d.client.telephone} · {d.reference}</Mono>
        <View style={styles.heroRow}>
          <View><Text style={styles.heroLabel}>Dû</Text><Text style={styles.heroValue}>{formatMontant(du)}</Text></View>
          <View><Text style={styles.heroLabel}>Retard</Text><Text style={styles.heroValue}>{d.joursRetard} j</Text></View>
          <View><Text style={styles.heroLabel}>Recouvré</Text><Text style={styles.heroValue}>{formatMontant(d.montantRecouvre)}</Text></View>
        </View>
      </View>

      <View style={styles.tabs}>
        {([['encaisser', 'Encaisser'], ['historique', `Historique (${histo.length})`]] as const).map(([k, l]) => (
          <Pressable key={k} onPress={() => setOnglet(k)} style={[styles.tab, onglet === k && styles.tabActive]}>
            <Text style={[styles.tabText, onglet === k && styles.tabTextActive]}>{l}</Text>
          </Pressable>
        ))}
      </View>

      {onglet === 'encaisser' ? (
        <>
          {promesse ? (
            <Card>
              <SectionTitle>Promesse en cours</SectionTitle>
              <Text style={styles.texte}>{formatMontant(promesse.montant)} avant le {formatDate(promesse.datePromise)} · reçu {formatMontant(promesse.montantRecu ?? 0)}</Text>
            </Card>
          ) : null}
          {clos ? (
            <Card><Text style={styles.texte}>Ce dossier n&apos;accepte plus d&apos;encaissement depuis le terrain.</Text></Card>
          ) : (
            <Card>
              <SectionTitle>Encaisser</SectionTitle>
              <View style={styles.segmented}>
                {([['echeance', 'Remboursement'], ['avance', 'Avance']] as const).map(([v, l]) => (
                  <Pressable key={v} onPress={() => { setType(v); setApercu(null); }} style={[styles.segment, type === v && styles.segmentActive]}>
                    <Text style={[styles.segmentText, type === v && styles.segmentTextActive]}>{l}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.aide}>{type === 'echeance' ? "Règle l'échu, puis l'échéance en cours." : 'Prépaie les échéances à venir, dans l’ordre.'}</Text>
              <Field label="Montant (FCFA)" value={montant} onChangeText={(t) => { setMontant(t); setApercu(null); }} keyboardType="numeric" placeholder="ex: 25000" />
              <Text style={styles.label}>Mode</Text>
              <View style={styles.segmented}>
                {MODES.map((m) => (
                  <Pressable key={m.v} onPress={() => setMode(m.v)} style={[styles.segment, mode === m.v && styles.segmentActive]}>
                    <Text style={[styles.segmentText, mode === m.v && styles.segmentTextActive]}>{m.l}</Text>
                  </Pressable>
                ))}
              </View>
              <Field label="Référence / reçu (facultatif)" value={reference} onChangeText={setReference} placeholder="N° de reçu" />
              {type === 'echeance' ? (
                <Pressable onPress={() => { setSurplusEnAvance((v) => !v); setApercu(null); }} style={styles.checkRow}>
                  <View style={[styles.check, surplusEnAvance && styles.checkOn]} />
                  <Text style={styles.aide}>Mettre le surplus (au-delà de l&apos;échéance en cours) en avance</Text>
                </Pressable>
              ) : null}
              {apercu ? (
                <View style={styles.apercu}>
                  <Text style={styles.apercuTitre}>Aperçu de l&apos;imputation</Text>
                  {apercu.lignes.map((l, i) => <Text key={i} style={styles.texte}>Échéance n°{l.numero} · {formatMontant(l.montant)} · {l.soldee ? 'soldée' : 'partielle'}{l.type === 'avance' ? ' (avance)' : ''}</Text>)}
                  <Text style={styles.aide}>Reste dû après : {formatMontant(apercu.resteDuApres)}{apercu.surplus > 0 ? ` · surplus en avance ${formatMontant(apercu.surplus)}` : ''}</Text>
                </View>
              ) : null}
              {note ? <ErrorNote message={note} /> : null}
              <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
                <Button title="Aperçu" variant="outline" onPress={voir} disabled={busy} />
                <Button title={type === 'avance' ? "Enregistrer l'avance" : 'Enregistrer le remboursement'} onPress={valider} loading={busy} />
              </View>
            </Card>
          )}
          {d.echeances_impayees && d.echeances_impayees.length > 0 ? (
            <Card>
              <SectionTitle>Échéances échues</SectionTitle>
              {d.echeances_impayees.map((e) => (
                <View key={e.id} style={styles.ligne}>
                  <Text style={styles.texte}>n°{e.numero} · {formatDate(e.dateEcheance)}</Text>
                  <Text style={styles.montant}>{formatMontant(Number(e.montantTotal) + Number(e.penalite) - Number(e.montantPaye))}</Text>
                </View>
              ))}
            </Card>
          ) : null}
        </>
      ) : (
        <Card>
          <SectionTitle>Historique</SectionTitle>
          {histo.length === 0 ? <Text style={styles.aide}>Aucun événement, ou historique indisponible hors réseau.</Text> : null}
          {histo.map((e, i) => (
            <View key={i} style={styles.histoLigne}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Badge label={TYPES_HISTO[e.type] ?? e.type} tone={e.type === 'encaissement' ? 'success' : e.type === 'escalade' ? 'danger' : e.type === 'relance' ? 'warning' : 'muted'} />
                {e.montant != null ? <Text style={styles.montant}>{formatMontant(e.montant)}</Text> : null}
              </View>
              <Text style={styles.texte}>{e.libelle}</Text>
              <Text style={styles.aide}>{formatDateTime(e.date)}{e.acteur ? ` · ${e.acteur.prenom} ${e.acteur.nom}` : ''}</Text>
            </View>
          ))}
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceAlt },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  hero: { backgroundColor: colors.brandDeep, borderRadius: radius.md, padding: spacing.md, gap: 4 },
  heroName: { fontFamily: fonts.semibold, fontSize: 18, color: colors.onBrand },
  heroMono: { color: colors.onBrand, opacity: 0.85, fontSize: 12 },
  heroRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
  heroLabel: { fontFamily: fonts.medium, fontSize: 11, color: colors.onBrand, opacity: 0.8 },
  heroValue: { fontFamily: fonts.semibold, fontSize: 15, color: colors.onBrand },
  tabs: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 3 },
  tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: radius.md - 2 },
  tabActive: { backgroundColor: colors.brandLight },
  tabText: { fontFamily: fonts.medium, fontSize: 13, color: colors.muted },
  tabTextActive: { color: colors.brandDark, fontFamily: fonts.semibold },
  segmented: { flexDirection: 'row', gap: 6, marginBottom: spacing.xs },
  segment: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  segmentActive: { borderColor: colors.brand, backgroundColor: colors.brandLight },
  segmentText: { fontFamily: fonts.medium, fontSize: 13, color: colors.muted },
  segmentTextActive: { color: colors.brandDark, fontFamily: fonts.semibold },
  label: { fontFamily: fonts.medium, fontSize: 12, color: colors.muted, marginTop: spacing.xs, marginBottom: 4 },
  aide: { fontFamily: fonts.medium, fontSize: 12, color: colors.muted, marginBottom: spacing.xs },
  texte: { fontFamily: fonts.medium, fontSize: 13, color: colors.text },
  montant: { fontFamily: fonts.semibold, fontSize: 13, color: colors.text },
  ligne: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: spacing.xs },
  check: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.surface },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  apercu: { backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: spacing.md, gap: 4, marginVertical: spacing.xs },
  apercuTitre: { fontFamily: fonts.semibold, fontSize: 13, color: colors.text },
  histoLigne: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, gap: 2 },
});
