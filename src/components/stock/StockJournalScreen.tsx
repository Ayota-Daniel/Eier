/**
 * Journal complet des mouvements (M5), du plus récent au plus ancien. Les pages sont lues
 * par clé (date effective, ordre d’enregistrement) et la liste est virtualisée : aucun
 * écran ne monte tous les mouvements à la fois. Après une modification, la lecture repart
 * du début : des pages lues avant ne sont jamais présentées comme à jour.
 */
import { useState } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import type { JournalEntry } from '../../lib/sqlite/stock';
import { loadJournal } from '../../lib/stockService';
import { useTheme } from '../../theme';
import { ScreenHeader } from '../ScreenHeader';
import { Text } from '../ui';
import { ErrorCard, goBack, LoadingCard, MovementRow, num, useStockLoad, useStockStyles } from './kit';

const PAGE = 60;

export function StockJournalScreen() {
  const k = useStockStyles();
  const { c } = useTheme();
  const first = useStockLoad(() => loadJournal({ before: null, limit: PAGE }), 'journal');
  const [more, setMore] = useState<{ base: JournalEntry[]; rows: JournalEntry[]; done: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = first.data ?? first.stale ?? [];
  const extra = more && more.base === first.data ? more : null;
  const rows = extra ? [...base, ...extra.rows] : base;
  const done = extra ? extra.done : base.length < PAGE;
  const stale = !first.data;

  const next = async () => {
    if (busy || done || stale || !first.data) return;
    const last = rows.at(-1);
    if (!last) return;
    setBusy(true);
    setError(null);
    try {
      const page = await loadJournal({ before: { effectiveDate: last.effectiveDate, seq: last.seq }, limit: PAGE });
      setMore({ base: first.data, rows: [...(extra?.rows ?? []), ...page], done: page.length < PAGE });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Lecture du journal impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Journal du stock" subtitle={`${num(rows.length)} mouvement(s) affiché(s)${done ? '' : ' · défilez pour la suite'}`} onBack={goBack} />
      <FlatList
        data={rows}
        keyExtractor={(movement) => movement.id}
        contentContainerStyle={k.content}
        initialNumToRender={14}
        maxToRenderPerBatch={14}
        windowSize={7}
        removeClippedSubviews
        onEndReachedThreshold={0.5}
        onEndReached={() => { if (!error) void next(); }}
        ListHeaderComponent={<View>
          <Text style={k.muted}>Ordre : date effective, puis ordre d’enregistrement pour les mouvements d’une même journée. Un mouvement corrigé reste visible, barré.</Text>
          {first.status === 'loading' && <LoadingCard label="Lecture du journal…" updating={!!first.stale} />}
          {first.error && <ErrorCard title="Journal indisponible" message={first.error} onRetry={first.retry} />}
          {first.data && !rows.length && <Text style={k.empty}>Aucun mouvement enregistré.</Text>}
          <View style={{ height: 8 }} />
        </View>}
        renderItem={({ item, index }) => <View style={stale ? k.dim : null}>
          <MovementRow movement={item} corrected={item.corrected} first={index === 0} last={index === rows.length - 1}
            lot={{ speciesId: item.speciesId, label: item.lotLabel, origin: item.origin, originDate: item.lotOriginDate }}
            onPress={stale ? undefined : () => router.push({ pathname: '/stock/lot/[id]', params: { id: item.lotId } })} />
        </View>}
        ListFooterComponent={busy ? <ActivityIndicator color={c.link} style={{ marginTop: 16 }} accessibilityLabel="Lecture du journal" />
          : error ? <ErrorCard title="Suite du journal indisponible" message={error} onRetry={() => { setError(null); void next(); }} />
            : done && rows.length ? <Text style={[k.muted, { textAlign: 'center', marginTop: 16 }]}>Début du journal.</Text> : undefined}
      />
    </SafeAreaView>
  );
}
