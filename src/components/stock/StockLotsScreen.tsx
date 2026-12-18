/**
 * Liste des lots (M5) : liste virtualisée (règle M4R), recherche, filtres par espèce,
 * origine et état, tri par date ou quantité. Filtres et position sont gardés en mémoire
 * pour retrouver la liste telle qu’elle était au retour d’un lot.
 */
import { useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { router } from 'expo-router';
import { readDraft, writeDraft } from '../../lib/drafts';
import { getSpecies, shortName } from '../../lib/species';
import { LOT_ORIGINS, type LotOrigin } from '../../lib/stock';
import type { LotSummary } from '../../lib/sqlite/stock';
import { loadStockOverview } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { themedStyles, useTheme } from '../../theme';
import { useApp } from '../AppProvider';
import { ScreenHeader } from '../ScreenHeader';
import { Text, TextInput } from '../ui';
import { useDraft } from '../useDraft';
import { ageText, ErrorCard, frenchDay, goBack, LoadingCard, lotName, num, originText, useStockLoad, useStockStyles } from './kit';

type Status = 'active' | 'empty' | 'archived' | 'all';
type Sort = 'recent' | 'oldest' | 'most' | 'least';
type Filter = { query: string; speciesId: string | null; origin: LotOrigin | null; status: Status; sort: Sort };
const DEFAULT: Filter = { query: '', speciesId: null, origin: null, status: 'active', sort: 'recent' };
const STATUS: [Status, string][] = [['active', 'Actifs'], ['empty', 'Épuisés'], ['archived', 'Archivés'], ['all', 'Tous']];
const SORTS: [Sort, string][] = [['recent', 'Plus récents'], ['oldest', 'Plus anciens'], ['most', 'Plus grande quantité'], ['least', 'Plus petite quantité']];
const OFFSET_KEY = 'view/stock/lots/offset';
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function statusOf(lot: LotSummary): Exclude<Status, 'all'> {
  return lot.archivedAt ? 'archived' : lot.balance > 0 ? 'active' : 'empty';
}

export function StockLotsScreen() {
  const k = useStockStyles();
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const load = useStockLoad(loadStockOverview, 'overview');
  const view = load.data ?? load.stale;
  const [filter, setFilter] = useDraft<Filter>('view/stock/lots/filter', DEFAULT);
  const listRef = useRef<FlatList<LotSummary>>(null);
  const restored = useRef(false);
  const [sortOpen, setSortOpen] = useState(false);
  const today = dayKey(app.today).padStart(10, '0');

  const texts = useMemo(() => new Map((view?.lots ?? []).map((lot) => [lot.id, fold([
    lotName(lot), lot.label ?? '', lot.note ?? '', shortName(getSpecies(lot.speciesId)), getSpecies(lot.speciesId).name, LOT_ORIGINS[lot.origin],
    frenchDay(lot.originDate), lot.hatchDate ? frenchDay(lot.hatchDate) : '',
  ].join(' '))])), [view]);
  const species = useMemo(() => [...new Set((view?.lots ?? []).map((lot) => lot.speciesId))], [view]);
  const list = useMemo(() => {
    if (!view) return [];
    const words = fold(filter.query.trim()).split(/\s+/).filter(Boolean);
    const rows = view.lots.filter((lot) => (filter.status === 'all' || statusOf(lot) === filter.status) &&
      (!filter.speciesId || lot.speciesId === filter.speciesId) && (!filter.origin || lot.origin === filter.origin) &&
      words.every((word) => texts.get(lot.id)!.includes(word)));
    const by = (a: LotSummary, b: LotSummary) => {
      switch (filter.sort) {
        case 'recent': return b.originDate.localeCompare(a.originDate) || b.createdAt.localeCompare(a.createdAt);
        case 'oldest': return a.originDate.localeCompare(b.originDate) || a.createdAt.localeCompare(b.createdAt);
        case 'most': return b.balance - a.balance || b.originDate.localeCompare(a.originDate);
        case 'least': return a.balance - b.balance || b.originDate.localeCompare(a.originDate);
      }
    };
    return rows.sort(by);
  }, [view, filter, texts]);

  const update = (patch: Partial<Filter>) => {
    setFilter({ ...filter, ...patch });
    writeDraft(OFFSET_KEY, 0);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Lots" subtitle={view ? `${num(list.length)} lot(s) affiché(s) sur ${num(view.lots.length)}` : undefined} onBack={goBack} />
      <FlatList
        ref={listRef}
        data={list}
        keyExtractor={(lot) => lot.id}
        contentContainerStyle={k.content}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          // Retour d’un lot : la liste reprend sa position une fois ses lignes connues.
          if (restored.current || !list.length) return;
          restored.current = true;
          const offset = readDraft<number>(OFFSET_KEY);
          if (offset) listRef.current?.scrollToOffset({ offset, animated: false });
        }}
        onScroll={(event) => writeDraft(OFFSET_KEY, event.nativeEvent.contentOffset.y)}
        scrollEventThrottle={200}
        ListHeaderComponent={<View>
          <View style={s.search}>
            <Icon name="magnify" size={22} color={c.muted} />
            <TextInput value={filter.query} onChangeText={(query) => update({ query })} placeholder="Rechercher un lot, une date, une note…"
              placeholderTextColor={c.muted} style={s.searchInput} accessibilityLabel="Rechercher un lot" returnKeyType="search" />
            {!!filter.query && <Pressable onPress={() => update({ query: '' })} hitSlop={10} accessibilityLabel="Effacer la recherche">
              <Icon name="close-circle" size={20} color={c.muted} />
            </Pressable>}
          </View>
          <View style={[k.chips, { marginTop: 12 }]}>
            {STATUS.map(([key, label]) => <Chip key={key} label={label} on={filter.status === key} onPress={() => update({ status: key })} />)}
          </View>
          {species.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[k.chips, { marginTop: 8 }]}>
            <Chip label="Toutes les espèces" on={!filter.speciesId} onPress={() => update({ speciesId: null })} />
            {species.map((id) => <Chip key={id} label={`${getSpecies(id).emoji} ${shortName(getSpecies(id))}`} on={filter.speciesId === id} onPress={() => update({ speciesId: id })} />)}
          </ScrollView>}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[k.chips, { marginTop: 8 }]}>
            <Chip label="Toutes origines" on={!filter.origin} onPress={() => update({ origin: null })} />
            {(Object.keys(LOT_ORIGINS) as LotOrigin[]).map((key) => <Chip key={key} label={LOT_ORIGINS[key]} on={filter.origin === key} onPress={() => update({ origin: key })} />)}
          </ScrollView>
          <Pressable onPress={() => setSortOpen(!sortOpen)} style={s.sort} accessibilityRole="button">
            <Icon name="sort" size={20} color={c.link} />
            <Text style={s.sortText}>Tri : {SORTS.find(([key]) => key === filter.sort)![1]}</Text>
            <Icon name={sortOpen ? 'chevron-up' : 'chevron-down'} size={20} color={c.link} />
          </Pressable>
          {sortOpen && <View style={k.chips}>
            {SORTS.map(([key, label]) => <Chip key={key} label={label} on={filter.sort === key} onPress={() => { update({ sort: key }); setSortOpen(false); }} />)}
          </View>}
          {load.status === 'loading' && (view ? <LoadingCard label="Lecture des lots" updating /> : <LoadingCard label="Lecture des lots…" />)}
          {load.error && <ErrorCard title="Lots indisponibles" message={load.error} onRetry={load.retry} />}
          {view && !list.length && <Text style={k.empty}>{view.lots.length ? 'Aucun lot pour ces filtres.' : 'Aucun lot pour l’instant.'}</Text>}
          <View style={{ height: 8 }} />
        </View>}
        renderItem={({ item, index }) => <LotRow lot={item} today={today} first={index === 0} last={index === list.length - 1} dim={!load.data}
          onPress={() => router.push({ pathname: '/stock/lot/[id]', params: { id: item.id } })} />}
      />
    </SafeAreaView>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const k = useStockStyles();
  return <Pressable onPress={onPress} style={[k.chip, on && k.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
    <Text style={[k.chipText, on && k.chipTextOn]}>{label}</Text>
  </Pressable>;
}

function LotRow({ lot, today, first, last, onPress, dim }: { lot: LotSummary; today: string; first: boolean; last: boolean; onPress: () => void; dim: boolean }) {
  const k = useStockStyles();
  const s = useStyles();
  const { c } = useTheme();
  const sp = getSpecies(lot.speciesId);
  const status = statusOf(lot);
  const age = ageText(lot.hatchDate, today);
  return <Pressable onPress={onPress} disabled={dim} style={({ pressed }) => [k.row, first && k.rowFirst, last && k.rowLast, !last && k.sep, dim && k.dim, pressed && k.pressed]}
    accessibilityRole="button" accessibilityLabel={`${shortName(sp)}, ${lotName(lot)}, ${num(lot.balance)} disponible(s), ${status === 'active' ? 'actif' : status === 'empty' ? 'épuisé' : 'archivé'}`}>
    <Text style={s.emoji}>{sp.emoji}</Text>
    <View style={{ flex: 1 }}>
      <Text style={k.rowTitle} numberOfLines={1}>{shortName(sp)} · {lotName(lot)}</Text>
      <Text style={k.muted} numberOfLines={1}>
        {originText(lot)} · {frenchDay(lot.originDate)}{age ? ` · ${age}` : ''}{status !== 'active' ? ` · ${status === 'empty' ? 'épuisé' : 'archivé'}` : ''}
      </Text>
    </View>
    <Text style={[s.qty, status !== 'active' && { color: c.muted }]}>{num(lot.balance)}</Text>
  </Pressable>;
}

const useStyles = themedStyles((c) => ({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.card, borderRadius: 16, borderWidth: 1, borderColor: c.border, paddingHorizontal: 14, minHeight: 52, marginTop: 4 },
  searchInput: { flex: 1, fontSize: 16, color: c.text, paddingVertical: 10 },
  sort: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginTop: 4 },
  sortText: { fontSize: 15, fontWeight: '700', color: c.link },
  emoji: { fontSize: 26 },
  qty: { fontSize: 20, fontWeight: '800', color: c.text, minWidth: 48, textAlign: 'right', fontVariant: ['tabular-nums'] },
}));
