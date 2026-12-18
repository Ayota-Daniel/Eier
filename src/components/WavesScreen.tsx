/**
 * « Mes vagues » (M4UX) : cartes compactes dans une liste virtualisée (M4R), filtres,
 * recherche, tri et saut direct vers une année. Filtres, tri et position sont gardés en
 * mémoire : au retour d’une vague, l’utilisateur retrouve sa liste telle qu’il l’a laissée.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { readDraft, writeDraft } from '../lib/drafts';
import { getSpecies, shortName } from '../lib/species';
import { dayKey } from '../lib/stages';
import type { Wave } from '../lib/storage';
import { createLayoutCache } from '../lib/waveList';
import {
  DEFAULT_FILTER, filterWaves, isDefaultFilter, periodBounds, pruneSearchCache, speciesInHistory, yearIndex,
  type PeriodFilter, type SearchCache, type StatusFilter, type WaveFilter,
} from '../lib/waveFilters';
import { themedStyles, useTheme } from '../theme';
import { useApp } from './AppProvider';
import { Chip } from './Chip';
import { openWave } from './navigation';
import { ScreenHeader } from './ScreenHeader';
import { Text, TextInput } from './ui';
import { useDraft } from './useDraft';
import { WaveListItem } from './WaveListItem';

const STATUS: [StatusFilter, string][] = [['open', 'En cours'], ['closed', 'Clôturées'], ['all', 'Toutes']];
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const OFFSET_KEY = 'view/waves/offset';
const TOP_BUTTON_FROM = 1400;
const day = (iso: string) => iso.split('-').reverse().join('/');
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function periodText(period: PeriodFilter): string | null {
  switch (period.kind) {
    case 'all': return null;
    case 'year': return String(period.year);
    case 'month': return `${MONTHS[period.month - 1]} ${period.year}`;
    case 'range': {
      const { from, to } = periodBounds(period);
      return `Du ${day(from!)} au ${day(to!)}`;
    }
    case 'day': return `J0 le ${day(period.date)}`;
  }
}

export function WavesScreen() {
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const [filter, setFilter] = useDraft<WaveFilter>('view/waves/filter', DEFAULT_FILTER);
  const [sheet, setSheet] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const listRef = useRef<FlatList<Wave>>(null);
  const [layouts] = useState(createLayoutCache);
  const [texts] = useState<SearchCache>(() => new Map());
  const restored = useRef(false);
  const todayIso = dayKey(app.today);
  const board = app.dashboard;

  const attention = useMemo(() => new Set(board ? [...board.attention, ...board.todayActions].map((action) => action.waveId) : []), [board]);
  const list = useMemo(() => {
    // Historique relu (modification, suppression, restauration) : les vagues disparues quittent le cache.
    pruneSearchCache(texts, app.history);
    return filterWaves(app.history, filter, attention, texts);
  }, [app.history, filter, attention, texts]);
  const years = useMemo(() => yearIndex(list), [list]);
  const species = useMemo(() => speciesInHistory(app.history), [app.history]);
  const active = (filter.speciesId ? 1 : 0) + (filter.period.kind !== 'all' ? 1 : 0) + (filter.attention ? 1 : 0) + (filter.sort === 'asc' ? 1 : 0);

  const update = (patch: Partial<WaveFilter>) => {
    setFilter({ ...filter, ...patch });
    // Nouvelle sélection : retour en haut de la liste.
    writeDraft(OFFSET_KEY, 0);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    setShowTop(false);
  };
  const reset = () => update({ ...DEFAULT_FILTER, sort: filter.sort });

  const jumpTo = (index: number) => {
    listRef.current?.scrollToIndex({ index, animated: false });
    setTimeout(() => listRef.current?.scrollToIndex({ index, animated: true }), 250);
  };
  const open = useCallback((id: string) => openWave(id), []);

  const description = [
    filter.status === 'open' ? 'en cours' : filter.status === 'closed' ? 'clôturées' : 'toutes',
    filter.speciesId ? shortName(getSpecies(filter.speciesId)) : null,
    periodText(filter.period), filter.attention ? 'à traiter' : null, filter.sort === 'asc' ? 'plus anciennes d’abord' : null,
  ].filter(Boolean).join(' · ');

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Mes vagues" subtitle={`${list.length.toLocaleString('fr-FR')} sur ${app.history.length.toLocaleString('fr-FR')} · ${description}`}
        actions={[
          { icon: 'plus', label: 'Nouvelle incubation', onPress: () => router.push('/new') },
          { icon: 'cog-outline', label: 'Réglages', onPress: app.openSettings },
        ]} />
      <View style={s.top}>
        <View style={s.search}>
          <Icon name="magnify" size={22} color={c.muted} />
          <TextInput value={filter.query} onChangeText={(query) => update({ query })} placeholder="Rechercher : espèce, date J0, mois, année…"
            placeholderTextColor={c.muted} style={s.searchInput} accessibilityLabel="Rechercher une vague" returnKeyType="search" />
          {!!filter.query && <Pressable onPress={() => update({ query: '' })} hitSlop={10} accessibilityRole="button" accessibilityLabel="Effacer la recherche">
            <Icon name="close-circle" size={20} color={c.muted} />
          </Pressable>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips} keyboardShouldPersistTaps="handled">
          {STATUS.map(([key, label]) => <Chip key={key} label={label} on={filter.status === key} onPress={() => update({ status: key })} />)}
          <Chip label={active ? `Filtres · ${active}` : 'Filtres'} on={active > 0} icon="tune-variant" onPress={() => setSheet(true)} />
        </ScrollView>
        {years.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.years} keyboardShouldPersistTaps="handled">
          <Text style={s.yearsLabel}>Aller à</Text>
          {years.map((entry) => <Pressable key={entry.year} onPress={() => jumpTo(entry.index)} style={s.year} accessibilityRole="button"
            accessibilityLabel={`Aller aux vagues de ${entry.year} (${entry.count})`}>
            <Text style={s.yearText}>{entry.year}</Text>
            <Text style={s.yearCount}>{entry.count}</Text>
          </Pressable>)}
        </ScrollView>}
      </View>

      <FlatList
        ref={listRef}
        data={list}
        keyExtractor={(w) => w.id}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews
        extraData={board}
        getItemLayout={(data, index) => layouts.layout(data as Wave[], index)}
        onLayout={() => {
          // Liste remontée (rare) : on retrouve la position mémorisée.
          if (restored.current) return;
          restored.current = true;
          const offset = readDraft<number>(OFFSET_KEY) ?? 0;
          if (offset > 0) setTimeout(() => listRef.current?.scrollToOffset({ offset, animated: false }), 0);
        }}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          writeDraft(OFFSET_KEY, y);
          const far = y > TOP_BUTTON_FROM;
          if (far !== showTop) setShowTop(far);
        }}
        scrollEventThrottle={100}
        onScrollToIndexFailed={({ index }) => setTimeout(() => listRef.current?.scrollToIndex({ index, animated: false }), 120)}
        ListHeaderComponent={<View onLayout={(e) => layouts.measureHeader(e.nativeEvent.layout.height)} />}
        ListEmptyComponent={<View style={s.empty}>
          <Text style={s.emptyTitle}>{app.history.length ? 'Aucune vague ne correspond' : 'Aucune vague pour l’instant'}</Text>
          <Text style={s.muted}>{app.history.length ? 'Modifiez la recherche ou les filtres.' : 'Créez une première incubation depuis l’accueil ou le bouton +.'}</Text>
          {app.history.length > 0 && !isDefaultFilter(filter) && <Pressable onPress={reset} style={s.resetButton} accessibilityRole="button">
            <Text style={s.resetText}>Réinitialiser les filtres</Text>
          </Pressable>}
          {app.history.length > 0 && isDefaultFilter(filter) && filter.status === 'open' && <Pressable onPress={() => update({ status: 'all' })} style={s.resetButton} accessibilityRole="button">
            <Text style={s.resetText}>Voir toutes les vagues</Text>
          </Pressable>}
        </View>}
        renderItem={({ item }) => (
          <View onLayout={(e) => layouts.measure(item.id, e.nativeEvent.layout.height)}>
            <WaveListItem wave={item} ops={board?.byWave.get(item.id)} today={todayIso} onPress={open} />
          </View>
        )}
      />
      {showTop && <Pressable onPress={() => { listRef.current?.scrollToOffset({ offset: 0, animated: true }); setShowTop(false); }} style={s.fab}
        accessibilityRole="button" accessibilityLabel="Revenir en haut de la liste">
        <Icon name="arrow-up" size={22} color={c.onPrimary} />
        <Text style={s.fabText}>Haut</Text>
      </Pressable>}
      <FilterSheet visible={sheet} filter={filter} species={species} years={[...new Set(app.history.map((w) => w.j0.year))]}
        count={(next) => filterWaves(app.history, next, attention, texts).length}
        onClose={() => setSheet(false)} onApply={(next) => { update(next); setSheet(false); }} />
    </SafeAreaView>
  );
}

function FilterSheet({ visible, filter, species, years, count, onClose, onApply }: {
  visible: boolean; filter: WaveFilter; species: string[]; years: number[]; count: (filter: WaveFilter) => number;
  onClose: () => void; onApply: (filter: WaveFilter) => void;
}) {
  const s = useStyles();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(filter);
  const [picking, setPicking] = useState<'from' | 'to' | 'day' | null>(null);
  const [open, setOpen] = useState(visible);
  if (visible !== open) {
    // Ouverture : on repart des filtres affichés.
    setOpen(visible);
    if (visible) setDraft(filter);
  }
  const period = draft.period;
  const today = isoOf(new Date());
  const currentYear = Number(today.slice(0, 4));
  const yearChoice = period.kind === 'year' || period.kind === 'month' ? period.year : years[0] ?? currentYear;
  const kinds: [PeriodFilter['kind'], string][] = [['all', 'Tout'], ['year', 'Année'], ['month', 'Mois'], ['range', 'Période'], ['day', 'Date J0']];
  const setKind = (kind: PeriodFilter['kind']) => {
    const month = Number(today.slice(5, 7));
    const next: PeriodFilter = kind === 'all' ? { kind } : kind === 'year' ? { kind, year: yearChoice } : kind === 'month' ? { kind, year: yearChoice, month }
      : kind === 'range' ? { kind, from: `${yearChoice}-01-01`, to: `${yearChoice}-12-31` } : { kind, date: today };
    setDraft({ ...draft, period: next });
  };
  const n = count(draft);
  const pickerValue = period.kind === 'day' ? period.date : period.kind === 'range' && (picking === 'from' || picking === 'to') ? period[picking] : today;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Fermer les filtres">
        <Pressable style={[s.sheet, { paddingBottom: insets.bottom + 16 }]} onPress={() => {}}>
          <View style={s.grabber} />
          <Text style={s.sheetTitle} accessibilityRole="header">Filtres</Text>
          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ paddingBottom: 8 }}>
            <Text style={s.group}>Espèce</Text>
            <View style={s.wrap}>
              <Chip label="Toutes" on={draft.speciesId === null} onPress={() => setDraft({ ...draft, speciesId: null })} />
              {species.map((id) => {
                const sp = getSpecies(id);
                return <Chip key={id} label={`${sp.emoji} ${shortName(sp)}`} on={draft.speciesId === id} onPress={() => setDraft({ ...draft, speciesId: id })} />;
              })}
            </View>
            <Text style={s.group}>Date de mise en incubation (J0)</Text>
            <View style={s.wrap}>{kinds.map(([kind, label]) => <Chip key={kind} label={label} on={period.kind === kind} onPress={() => setKind(kind)} />)}</View>
            {(period.kind === 'year' || period.kind === 'month') && <View style={[s.wrap, { marginTop: 10 }]}>
              {[...new Set([...years, currentYear])].sort((a, b) => b - a).map((year) => <Chip key={year} label={String(year)} on={period.year === year}
                onPress={() => setDraft({ ...draft, period: { ...period, year } })} />)}
            </View>}
            {period.kind === 'month' && <View style={[s.wrap, { marginTop: 10 }]}>
              {MONTHS.map((label, index) => <Chip key={label} label={label} on={period.month === index + 1}
                onPress={() => setDraft({ ...draft, period: { ...period, month: index + 1 } })} />)}
            </View>}
            {period.kind === 'range' && <View style={[s.wrap, { marginTop: 10 }]}>
              <Chip label={`Du ${day(period.from)}`} on={false} icon="calendar-outline" onPress={() => setPicking('from')} />
              <Chip label={`Au ${day(period.to)}`} on={false} icon="calendar-outline" onPress={() => setPicking('to')} />
            </View>}
            {period.kind === 'day' && <View style={[s.wrap, { marginTop: 10 }]}>
              <Chip label={`J0 le ${day(period.date)}`} on={false} icon="calendar-outline" onPress={() => setPicking('day')} />
            </View>}
            {picking && <DateTimePicker value={new Date(`${pickerValue}T12:00:00`)} mode="date" display={Platform.OS === 'ios' ? 'inline' : 'default'}
              onChange={(event, chosen) => {
                const which = picking;
                setPicking(null);
                if (event.type !== 'set' || !chosen) return;
                const value = isoOf(chosen);
                if (which === 'day') setDraft({ ...draft, period: { kind: 'day', date: value } });
                else if (period.kind === 'range') setDraft({ ...draft, period: { ...period, [which]: value } });
              }} />}
            <Text style={s.group}>Ordre</Text>
            <View style={s.wrap}>
              <Chip label="Plus récentes d’abord" on={draft.sort === 'desc'} onPress={() => setDraft({ ...draft, sort: 'desc' })} />
              <Chip label="Plus anciennes d’abord" on={draft.sort === 'asc'} onPress={() => setDraft({ ...draft, sort: 'asc' })} />
            </View>
            <Text style={s.group}>Interventions</Text>
            <View style={s.wrap}>
              <Chip label="Seulement les vagues à traiter" icon="alert-circle-outline" on={draft.attention} onPress={() => setDraft({ ...draft, attention: !draft.attention })} />
            </View>
          </ScrollView>
          <View style={s.sheetButtons}>
            <Pressable onPress={() => setDraft({ ...DEFAULT_FILTER, status: draft.status, query: draft.query })} style={s.secondary} accessibilityRole="button">
              <Text style={s.secondaryText}>Réinitialiser</Text>
            </Pressable>
            <Pressable onPress={() => onApply(draft)} style={s.apply} accessibilityRole="button">
              <Text style={[s.secondaryText, { color: c.onPrimary }]}>Afficher {n.toLocaleString('fr-FR')} vague{n > 1 ? 's' : ''}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}


const useStyles = themedStyles((c) => ({
  safe: { flex: 1, backgroundColor: c.bg },
  top: { paddingHorizontal: 20, gap: 8, paddingBottom: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.card, borderRadius: 16, paddingHorizontal: 12, minHeight: 50, borderWidth: 1, borderColor: c.border },
  searchInput: { flex: 1, fontSize: 16, color: c.text, minHeight: 48 },
  chips: { flexDirection: 'row', gap: 8, paddingRight: 8 },
  years: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 8 },
  yearsLabel: { fontSize: 13, color: c.muted, fontWeight: '700', marginRight: 2 },
  year: { flexDirection: 'row', alignItems: 'baseline', gap: 4, minHeight: 36, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 12, backgroundColor: c.neutralBg },
  yearText: { fontSize: 15, fontWeight: '800', color: c.text, paddingTop: 7 },
  yearCount: { fontSize: 12, color: c.soft, fontWeight: '700' },
  content: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 90 },
  empty: { backgroundColor: c.card, borderRadius: 18, padding: 18, marginTop: 8, gap: 4 },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: c.text },
  muted: { fontSize: 14, color: c.muted },
  resetButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', marginTop: 4 },
  resetText: { fontSize: 15, fontWeight: '800', color: c.link },
  fab: {
    position: 'absolute', right: 20, bottom: 18, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.primary, borderRadius: 24,
    paddingHorizontal: 16, minHeight: 48, elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 },
  },
  fabText: { color: c.onPrimary, fontSize: 15, fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: c.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10 },
  grabber: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.border },
  sheetTitle: { fontSize: 24, fontWeight: '800', color: c.text, marginTop: 10 },
  group: { fontSize: 13, fontWeight: '700', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 18, marginBottom: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sheetButtons: { flexDirection: 'row', gap: 10, marginTop: 14 },
  secondary: { flex: 1, minHeight: 52, borderRadius: 16, borderWidth: 1.5, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  apply: { flex: 1.4, minHeight: 52, borderRadius: 16, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontSize: 16, fontWeight: '800', color: c.text },
}));
