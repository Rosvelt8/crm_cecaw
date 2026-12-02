import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Badge, EmptyState, ErrorNote, Loading, Mono } from '../../src/components/ui';
import { mesDossiers } from '../../src/api/recouvrement';
import { errorMessage } from '../../src/api/client';
import { formatMontant } from '../../src/lib/format';
import type { DossierRecouvrement } from '../../src/types';
import { colors, fonts, radius, spacing } from '../../src/theme';

const CLASSES: Record<string, string> = { r1_30: '1-30 j', r31_60: '31-60 j', r61_90: '61-90 j', r91_180: '91-180 j', r180_plus: '> 180 j' };
const STATUTS: Record<string, { l: string; t: 'muted' | 'warning' | 'brand' | 'danger' | 'success' }> = {
  ouvert: { l: 'Ouvert', t: 'muted' }, en_relance: { l: 'En relance', t: 'warning' }, promesse: { l: 'Promesse', t: 'brand' },
  plan_regularisation: { l: 'Plan', t: 'brand' }, precontentieux: { l: 'Précontentieux', t: 'danger' }, contentieux: { l: 'Contentieux', t: 'danger' },
};

/** Dossiers impayés confiés à l'agent, du plus en retard au moins en retard. */
export default function RecouvrementScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<DossierRecouvrement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await mesDossiers());
    } catch (e) {
      setError(errorMessage(e, 'Impossible de charger les dossiers.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((d) => `${d.reference} ${d.client.prenom ?? ''} ${d.client.nom} ${d.client.telephone} ${d.demande.reference}`.toLowerCase().includes(q));
  }, [rows, search]);

  if (loading) return <Loading label="Chargement des dossiers..." />;

  return (
    <View style={styles.screen}>
      <View style={styles.searchWrap}>
        <Feather name="search" size={16} color={colors.mutedLight} />
        <TextInput value={search} onChangeText={setSearch} placeholder="Référence, client, téléphone..." placeholderTextColor={colors.mutedLight} style={styles.search} />
        {search ? (
          <Pressable onPress={() => setSearch('')} hitSlop={8}>
            <Feather name="x" size={16} color={colors.mutedLight} />
          </Pressable>
        ) : null}
      </View>

      {error ? <View style={{ paddingHorizontal: spacing.md }}><ErrorNote message={error} /></View> : null}

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); load(); }}
        ListEmptyComponent={<EmptyState title="Aucun dossier en retard" hint="Les dossiers impayés qui vous sont confiés apparaîtront ici." />}
        renderItem={({ item }) => {
          const s = STATUTS[item.statut] ?? { l: item.statut, t: 'muted' as const };
          const du = Number(item.montantImpaye) + Number(item.penalites);
          return (
            <Pressable onPress={() => router.push(`/recouvrement/${item.id}`)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={styles.name}>{`${item.client.prenom ?? ''} ${item.client.nom}`.trim()}</Text>
                <Mono style={styles.meta}>{item.reference} · {item.demande.reference}</Mono>
                <View style={styles.badges}>
                  <Badge label={s.l} tone={s.t} />
                  <Badge label={`${item.joursRetard} j · ${CLASSES[item.classe] ?? item.classe}`} tone={item.joursRetard > 90 ? 'danger' : 'warning'} />
                </View>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <Text style={styles.montant}>{formatMontant(du)}</Text>
                <Text style={styles.sous}>dû · {item.nbEcheancesImpayees} éch.</Text>
                {Number(item.montantRecouvre) > 0 ? <Text style={styles.recouvre}>{formatMontant(item.montantRecouvre)} reçu</Text> : null}
              </View>
              <Feather name="chevron-right" size={18} color={colors.mutedLight} />
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceAlt },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, margin: spacing.md, paddingHorizontal: spacing.md, height: 44, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  search: { flex: 1, fontFamily: fonts.medium, fontSize: 14, color: colors.text },
  list: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  name: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  meta: { fontSize: 11, color: colors.muted },
  badges: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  montant: { fontFamily: fonts.semibold, fontSize: 15, color: colors.dangerDark },
  sous: { fontFamily: fonts.medium, fontSize: 11, color: colors.muted },
  recouvre: { fontFamily: fonts.medium, fontSize: 11, color: colors.successDark },
});
