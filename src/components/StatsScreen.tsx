/**
 * Tableau de bord de production (M4), onglet Statistiques depuis M4UX. Lecture seule :
 * les chiffres viennent de la couche analytique, rechargée à l’affichage de l’onglet
 * lorsque les données ou la date ont changé (saisie, clôture, réouverture, restauration,
 * nouveau jour ou nouveau mois appli ouverte). Un résultat calculé sur d’anciennes données
 * n’est jamais affiché. Formules et filtres inchangés.
 *
 * M4UXR : l’écran est une liste virtualisée. Le tableau de bord en est l’en-tête et chaque
 * vague de la sélection une ligne : seules les lignes proches de l’écran sont montées, quel
 * que soit le nombre de vagues (au lieu d’une pagination cumulative non bornée).
 *
 * M5 : une partie Stock distincte (StockStats) ; la production n’est jamais calculée à partir du stock.
 */
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, ScrollView, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import {
  periodRange, productionDashboard, type CountKey, type CountTotal, type PeriodKind, type ProductionResult, type RateAggregate, type RateKey,
} from '../lib/analytics';
import { loadProductionResults } from '../lib/analyticsService';
import { POPULATION_TEXT, REASON_TEXT, percentText } from '../lib/indicatorText';
import { getSpecies, shortName } from '../lib/species';
import { themedStyles, useTheme } from '../theme';
import { useApp } from './AppProvider';
import { openWave } from './navigation';
import { ScreenHeader } from './ScreenHeader';
import { BreakdownChart, ProductionChart, QualityChart, RatesChart, SpeciesChart } from './StatsCharts';
import { dayKey } from '../lib/stages';
import { Text } from './ui';
import { useDraft } from './useDraft';
import { StockStats } from './stock/StockStats';

type Loaded = Awaited<ReturnType<typeof loadProductionResults>>;
type Chart = 'production' | 'species' | 'breakdown' | 'rates' | 'quality';

const num = (n: number) => n.toLocaleString('fr-FR');
const day = (iso: string) => iso.split('-').reverse().join('/');
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PERIODS: [PeriodKind, string][] = [['month', 'Ce mois'], ['year', 'Cette année'], ['all', 'Tout'], ['custom', 'Période']];
const CHARTS: [Chart, string][] = [['production', 'Production'], ['rates', 'Taux'], ['species', 'Espèces'], ['breakdown', 'Répartition'], ['quality', 'Qualité']];
const COUNT_LABELS: Record<CountKey, string> = {
  initial: 'Œufs mis en incubation', excluded: 'Œufs écartés', hatched: 'Éclosions', alive: 'Poussins vivants à la clôture',
  deaths: 'Mortalité pendant la production', nonHatched: 'Œufs non éclos classés',
};
const RATE_LABELS: Record<RateKey, string> = {
  fertility: 'Taux de fécondation', development: 'Taux de développement (Mirage 2)', hatchingOnInitial: 'Éclosion sur quantité initiale',
  hatchingOnFertile: 'Éclosion sur œufs fécondés', hatchingOnTransferred: 'Éclosion sur œufs transférés',
  survivalAtClosure: 'Survie à la clôture', liveYield: 'Rendement en poussins vivants',
};
const KEY_RATES: RateKey[] = ['hatchingOnInitial', 'liveYield', 'fertility'];
const PARTS = [['production', 'Production'], ['stock', 'Stock']] as const;

function countText(total: CountTotal) {
  if (total.waves === 0) return total.unknown ? 'Inconnu' : '—';
  return num(total.total);
}

export function StatsScreen() {
  const { c } = useTheme();
  const s = useStyles();
  const app = useApp();
  const [result, setResult] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [period, setPeriod] = useState<PeriodKind>('year');
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [speciesId, setSpeciesId] = useState<string | null>(null);
  const [chart, setChart] = useState<Chart>('production');
  const [details, setDetails] = useState(false);
  const [list, setList] = useState(false);
  const [width, setWidth] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // M5 : partie Stock distincte ; la partie Production et ses formules sont inchangées.
  const [part, setPart] = useDraft<'production' | 'stock'>('view/stats/part', 'production');
  // Seul un résultat calculé sur les données et la date actuelles est affiché : jamais
  // d’anciens chiffres, ni de « Ce mois » resté sur le mois précédent après minuit.
  const key = `${app.revision}/${dayKey(app.today)}`;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const loaded = result && loadedFor === key ? result : null;
  const failed = error && error.key === `${key}#${attempt}` ? error.message : null;

  useFocusEffect(useCallback(() => {
    if (loaded || !app.initialized || part !== 'production') return;
    let live = true;
    loadProductionResults().then((value) => {
      if (!live) return;
      setResult(value);
      setLoadedFor(key);
    })
      .catch((failure: unknown) => {
        if (live) setError({ key: `${key}#${attempt}`, message: failure instanceof Error ? failure.message : 'Lecture des données impossible.' });
      });
    return () => { live = false; };
  }, [loaded, app.initialized, key, attempt, part]));

  const today = loaded?.today ?? iso(new Date());
  const range = period === 'custom' ? custom ?? periodRange('month', today) as { from: string; to: string } : null;
  const view = useMemo(() => loaded && productionDashboard(loaded.results,
    { ...(range ?? periodRange(period, today)), speciesId }, loaded.today), [loaded, period, range?.from, range?.to, speciesId, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const species = view && speciesId && !view.species.includes(speciesId) ? [...view.species, speciesId] : view?.species ?? [];
  const closed = view?.closed;
  const open = view?.open;
  // Lignes de la liste virtualisée : vagues clôturées puis en cours de la sélection.
  const rows = useMemo(() => (closed && open ? [...closed.waves, ...open.waves] : []), [closed, open]);

  const onDate = (e: DateTimePickerEvent, d?: Date) => {
    const which = picking;
    setPicking(Platform.OS === 'ios' ? which : null);
    if (e.type !== 'set' || !d || !which) return;
    const base = custom ?? (periodRange('month', today) as { from: string; to: string });
    const next = { ...base, [which]: iso(d) };
    setCustom(periodRange('custom', today, next) as { from: string; to: string });
  };

  const scope = view ? view.filters.from === null ? 'Tout l’historique' : `Du ${day(view.filters.from)} au ${day(view.filters.to!)}` : '';

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Statistiques" subtitle={part === 'stock' ? 'Stock de poussins et mouvements' : 'Production terminée et vagues en cours'}
        actions={[{ icon: 'cog-outline', label: 'Réglages', onPress: app.openSettings }]} />
      <View style={[s.chips, s.parts]} accessibilityRole="tablist">
        {PARTS.map(([key, label]) => <Chip key={key} label={label} on={part === key} onPress={() => setPart(key)} />)}
      </View>
      {part === 'stock' ? <ScrollView contentContainerStyle={[s.body, { paddingBottom: 32 }]}><StockStats /></ScrollView> :
          <FlatList
            data={list && view ? rows : []}
            keyExtractor={(wave) => wave.waveId}
            contentContainerStyle={[s.body, { paddingBottom: 32 }]}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            removeClippedSubviews
            ListHeaderComponent={<View>
            <View style={s.chips}>
              {PERIODS.map(([key, label]) => <Chip key={key} label={label} on={period === key} onPress={() => {
                setPeriod(key);
                if (key === 'custom' && !custom) setCustom(periodRange('month', today) as { from: string; to: string });
              }} />)}
            </View>
            {period === 'custom' && range && <View style={s.chips}>
              <Chip label={`Du ${day(range.from)}`} on={false} onPress={() => setPicking('from')} icon="calendar" />
              <Chip label={`Au ${day(range.to)}`} on={false} onPress={() => setPicking('to')} icon="calendar" />
            </View>}
            {picking && range && <DateTimePicker value={new Date(`${range[picking]}T12:00:00`)} mode="date" onChange={onDate} />}
            {species.length > 1 || speciesId ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              <Chip label="Toutes les espèces" on={speciesId === null} onPress={() => setSpeciesId(null)} />
              {species.map((id) => {
                const sp = getSpecies(id);
                return <Chip key={id} label={`${sp.emoji} ${shortName(sp)}`} on={speciesId === id} onPress={() => setSpeciesId(id)} />;
              })}
            </ScrollView> : null}
            {view && <Text style={s.scope}>{scope} · production terminée selon la date de fin réelle</Text>}

            {failed && <View style={[s.card, s.errorCard]} accessibilityLiveRegion="assertive">
              <Text style={s.emptyTitle}>Statistiques indisponibles</Text>
              <Text style={s.muted}>Les données n’ont pas pu être lues. Vos vagues ne sont pas modifiées. {failed}</Text>
              <Pressable onPress={() => setAttempt(attempt + 1)} style={s.retry} accessibilityRole="button">
                <Icon name="refresh" size={20} color={c.onPrimary} />
                <Text style={s.retryText}>Réessayer</Text>
              </Pressable>
            </View>}
            {!view && !failed && <ActivityIndicator color={c.link} style={{ marginTop: 24 }} accessibilityLabel="Calcul des statistiques" />}
            {view && closed && open && (closed.waves.length === 0 && open.waves.length === 0 ? <View style={s.card}>
              <Text style={s.emptyTitle}>Aucune vague pour cette sélection</Text>
              <Text style={s.muted}>{loaded?.results.length ? 'Changez la période ou l’espèce. Une vague compte ici une fois clôturée, à sa date de fin réelle.'
                : 'Les statistiques apparaîtront après la clôture d’une première incubation.'}</Text>
            </View> : <>
              <Text style={s.section}>Production terminée</Text>
              <View style={s.card}>
                <View style={s.tiles}>
                  <Tile label="Vagues clôturées" value={num(closed.waves.length)} />
                  <Tile label={COUNT_LABELS.initial} value={countText(closed.counts.initial)} unknown={closed.counts.initial.unknown} />
                  <Tile label={COUNT_LABELS.hatched} value={countText(closed.counts.hatched)} unknown={closed.counts.hatched.unknown} />
                  <Tile label={COUNT_LABELS.alive} value={countText(closed.counts.alive)} unknown={closed.counts.alive.unknown} />
                </View>
                {closed.waves.length > 0 && KEY_RATES.map((key) => <RateLine key={key} rate={closed.rates[key]} />)}
                {closed.incomplete > 0 && <Text style={s.note}>{closed.incomplete} bilan(s) de clôture incomplet(s) : leurs taux restent provisoires et séparés.</Text>}
                <Pressable onPress={() => setDetails(!details)} style={s.more} accessibilityRole="button">
                  <Text style={s.moreText}>{details ? 'Masquer le détail des indicateurs' : 'Tous les indicateurs et leurs populations'}</Text>
                  <Icon name={details ? 'chevron-up' : 'chevron-down'} size={22} color={c.link} />
                </Pressable>
                {details && <View>
                  {(['excluded', 'deaths', 'nonHatched'] as const).map((key) => <View key={key} style={s.detailRow}>
                    <Text style={s.detailLabel}>{COUNT_LABELS[key]}</Text>
                    <Text style={s.detailValue}>{countText(closed.counts[key])}{closed.counts[key].unknown ? ` · inconnu pour ${closed.counts[key].unknown} vague(s)` : ''}</Text>
                  </View>)}
                  {(Object.keys(RATE_LABELS) as RateKey[]).map((key) => <RateLine key={key} rate={closed.rates[key]} detailed />)}
                  <Text style={s.note}>Taux agrégé = somme des numérateurs / somme des dénominateurs des seules vagues au résultat définitif.
                    Les poussins vivants à la clôture sont un résultat de production, pas le nombre de poussins présents aujourd’hui.</Text>
                </View>}
              </View>

              {open.waves.length > 0 && <>
                <Text style={s.section}>En cours · résultats provisoires</Text>
                <View style={s.card}>
                  <View style={s.tiles}>
                    <Tile label="Vagues en cours" value={num(open.waves.length)} />
                    <Tile label={COUNT_LABELS.initial} value={countText(open.counts.initial)} unknown={open.counts.initial.unknown} />
                    <Tile label="Éclosions à ce jour" value={countText(open.counts.hatched)} unknown={open.counts.hatched.unknown} />
                    <Tile label="Vivants à ce jour" value={countText(open.counts.alive)} unknown={open.counts.alive.unknown} />
                  </View>
                  <Text style={s.note}>Non comptées dans la production terminée tant qu’elles ne sont pas clôturées. Une vague rouverte revient ici.</Text>
                </View>
              </>}

              {closed.waves.length > 0 && <>
                <Text style={s.section}>Graphiques</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
                  {CHARTS.map(([key, label]) => <Chip key={key} label={label} on={chart === key} onPress={() => setChart(key)} />)}
                </ScrollView>
                <View style={s.card} onLayout={(e) => setWidth(e.nativeEvent.layout.width - 32)}>
                  {width > 0 && chart === 'production' && <ProductionChart points={view.series.points} width={width} />}
                  {width > 0 && chart === 'rates' && <RatesChart points={view.series.points} width={width} />}
                  {chart === 'species' && <SpeciesChart rows={view.bySpecies} />}
                  {chart === 'breakdown' && <BreakdownChart data={view.breakdown} />}
                  {chart === 'quality' && <QualityChart data={view.quality} />}
                </View>
              </>}

              <Pressable onPress={() => setList(!list)} style={[s.more, s.moreOut]} accessibilityRole="button">
                <Text style={s.moreText}>{list ? 'Masquer les vagues' : `Vagues de la sélection (${closed.waves.length + open.waves.length})`}</Text>
                <Icon name={list ? 'chevron-up' : 'chevron-down'} size={22} color={c.link} />
              </Pressable>
            </>)}
            </View>}
            renderItem={({ item, index }) => <WaveRow wave={item} first={index === 0} last={index === rows.length - 1}
              onPress={() => openWave(item.waveId, { section: 'summary' })} />}
            ListFooterComponent={loaded && view ? <Text style={s.footer}>Calculé hors connexion sur {num(loaded.results.length)} vague(s) en {num(loaded.elapsedMs)} ms.</Text> : undefined}
          />}
    </SafeAreaView>
  );
}

function Chip({ label, on, onPress, icon }: { label: string; on: boolean; onPress: () => void; icon?: 'calendar' }) {
  const { c } = useTheme();
  const s = useStyles();
  return <Pressable onPress={onPress} style={[s.chip, on && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
    {icon && <Icon name="calendar-outline" size={16} color={c.link} />}
    <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
  </Pressable>;
}

function Tile({ label, value, unknown = 0 }: { label: string; value: string; unknown?: number }) {
  const s = useStyles();
  return <View style={s.tile} accessible accessibilityLabel={`${label} : ${value}${unknown ? `, inconnu pour ${unknown} vague(s)` : ''}`}>
    <Text style={s.tileValue}>{value}</Text>
    <Text style={s.tileLabel}>{label}</Text>
    {unknown > 0 && value !== 'Inconnu' && <Text style={s.tileUnknown}>inconnu pour {unknown} vague(s)</Text>}
  </View>;
}

function reasonsText(rate: RateAggregate) {
  return Object.entries(rate.reasons).map(([reason, n]) => `${REASON_TEXT[reason as keyof typeof REASON_TEXT]} (${n})`).join(', ');
}

function RateLine({ rate, detailed }: { rate: RateAggregate; detailed?: boolean }) {
  const s = useStyles();
  const part = rate.definitive;
  const applicable = !(part.waves === 0 && rate.partial.waves === 0 && Object.keys(rate.reasons).every((r) => r === 'no_physical_transfer'));
  const label = `${RATE_LABELS[rate.key]}${rate.key === 'fertility' ? ' observé' : ''}`;
  if (!detailed) {
    return <View style={s.rate}>
      <Text style={s.rateLabel}>{label}</Text>
      <Text style={s.rateValue}>{part.value === null ? 'Non disponible' : percentText(part.value)}</Text>
    </View>;
  }
  return <View style={s.detailRow}>
    <Text style={s.detailLabel}>{label} · {!applicable ? 'sans objet' : part.value === null ? 'non disponible' : percentText(part.value)}</Text>
    {applicable && <Text style={s.detailValue}>
      {part.waves ? `${num(part.numerator)} / ${num(part.denominator)} ${POPULATION_TEXT[rate.population]} · ${part.waves} vague(s)` : `Population : ${POPULATION_TEXT[rate.population]}`}
      {rate.excluded ? ` · ${rate.excluded} exclue(s) : ${reasonsText(rate)}` : ''}
    </Text>}
    {applicable && rate.partial.waves > 0 && rate.partial.value !== null && <Text style={s.partial}>
      Provisoire, à part : {percentText(rate.partial.value)} · {num(rate.partial.numerator)} / {num(rate.partial.denominator)} · {rate.partial.waves} vague(s) au résultat partiel
    </Text>}
    {!applicable && <Text style={s.detailValue}>Aucune vague avec transfert physique dans la sélection.</Text>}
  </View>;
}

function WaveRow({ wave, onPress, first, last }: { wave: ProductionResult; onPress: () => void; first: boolean; last: boolean }) {
  const { c } = useTheme();
  const s = useStyles();
  const sp = getSpecies(wave.speciesId);
  const { hatched, initial } = wave.counts;
  const state = wave.status === 'open' ? wave.closures ? 'rouverte' : 'en cours'
    : wave.production === 'complete' ? 'bilan complet' : 'bilan incomplet';
  const biology = wave.biology === 'complete' ? 'fécondation connue' : wave.biology === 'incomplete' ? 'fécondation incomplète' : 'fécondation inconnue';
  return <Pressable onPress={onPress} style={[s.waveRow, first && s.rowFirst, last && s.rowLast, !last && s.sep]} accessibilityRole="button"
    accessibilityLabel={`Ouvrir la vague ${shortName(sp)} du ${day(wave.j0)}`}>
    <View style={{ flex: 1 }}>
      <Text style={s.waveTitle}>{sp.emoji} {shortName(sp)} · J0 {day(wave.j0)}</Text>
      <Text style={s.muted}>
        {wave.end ? `Fin ${day(wave.end)} · ` : ''}{hatched === null ? 'éclosions inconnues' : `${num(hatched)} éclos`}
        {initial === null ? ' · quantité initiale inconnue' : ` / ${num(initial)} œufs`} · {state} · {biology}
        {wave.historicalTiming ? ' · date historique à corriger' : ''}{wave.source === 'recomputed' && wave.status === 'closed' ? ' · sans bilan figé' : ''}
      </Text>
    </View>
    <Icon name="chevron-right" size={22} color={c.muted} />
  </Pressable>;
}

const useStyles = themedStyles((c) => ({
  safe: { flex: 1, backgroundColor: c.bg },
  body: { paddingHorizontal: 20 },
  parts: { paddingHorizontal: 20, marginTop: 0, marginBottom: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: c.card, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { fontSize: 14, fontWeight: '700', color: c.text },
  chipTextOn: { color: c.onPrimary, fontWeight: '800' },
  scope: { fontSize: 13, color: c.muted, marginTop: 12 },
  section: { fontSize: 13, fontWeight: '700', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 22, marginBottom: 8 },
  card: { backgroundColor: c.card, borderRadius: 20, padding: 16, marginTop: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexGrow: 1, flexBasis: '45%', backgroundColor: c.primaryTint, borderRadius: 14, padding: 12 },
  tileValue: { fontSize: 26, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: 13, color: c.soft, marginTop: 2 },
  tileUnknown: { fontSize: 12, color: c.warnText, marginTop: 4 },
  rate: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 12 },
  rateLabel: { flex: 1, fontSize: 15, color: c.text },
  rateValue: { fontSize: 18, fontWeight: '800', color: c.link, fontVariant: ['tabular-nums'] },
  note: { fontSize: 13, color: c.muted, marginTop: 12 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, marginTop: 8 },
  moreOut: { marginTop: 18, paddingHorizontal: 4 },
  moreText: { fontSize: 15, fontWeight: '700', color: c.link },
  detailRow: { paddingVertical: 8 },
  detailLabel: { fontSize: 15, fontWeight: '700', color: c.text },
  detailValue: { fontSize: 13, color: c.soft, marginTop: 2 },
  partial: { fontSize: 13, color: c.warnText, marginTop: 2 },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: c.text },
  muted: { fontSize: 13, color: c.muted, marginTop: 2 },
  waveRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 16, minHeight: 56, backgroundColor: c.card },
  rowFirst: { borderTopLeftRadius: 20, borderTopRightRadius: 20, marginTop: 4, paddingTop: 16 },
  rowLast: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20, paddingBottom: 16 },
  errorCard: { gap: 8, backgroundColor: c.dangerBg, marginTop: 16 },
  retry: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 8, backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 16, minHeight: 48 },
  retryText: { color: c.onPrimary, fontSize: 15, fontWeight: '800' },
  sep: { borderBottomWidth: 1, borderBottomColor: c.border },
  waveTitle: { fontSize: 15, fontWeight: '700', color: c.text },
  footer: { fontSize: 12, color: c.muted, marginTop: 18, textAlign: 'center' },
}));
