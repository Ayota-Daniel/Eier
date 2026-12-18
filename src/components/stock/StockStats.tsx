/**
 * Statistiques du stock (M5), partie distincte de la production. Elles distinguent le solde
 * actuel, le solde à la fin de la période et les flux de la période. La mortalité après
 * incubation est un nombre de poussins : aucun taux n’est calculé sur une population de
 * référence ambiguë. Les statistiques de production (M3R, M4) ne sont pas modifiées.
 */
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { router } from 'expo-router';
import { periodRange, type PeriodKind } from '../../lib/analytics';
import { getSpecies, shortName } from '../../lib/species';
import type { MovementType } from '../../lib/stock';
import { loadStockFlows, loadStockOverview } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { useTheme } from '../../theme';
import { useApp } from '../AppProvider';
import { Text } from '../ui';
import { ErrorCard, frenchDay, isoDay, LinkRow, LoadingCard, lotName, num, Section, signedNum, speciesText, Tile, useStockLoad, useStockStyles } from './kit';

const PERIODS: [PeriodKind, string][] = [['month', 'Ce mois'], ['year', 'Cette année'], ['all', 'Tout'], ['custom', 'Période']];
const ENTRIES: [MovementType, string][] = [['production', 'Production des incubations'], ['opening', 'Inventaire initial'], ['purchase', 'Achats'],
  ['donation_in', 'Dons reçus'], ['other_in', 'Autres entrées']];
const EXITS: [MovementType, string][] = [['sale', 'Ventes (quantité)'], ['mortality', 'Mortalité après incubation'], ['donation_out', 'Dons'],
  ['transfer_out', 'Transferts vers l’extérieur'], ['other_out', 'Autres sorties']];
const TOP_LOTS = 8;

export function StockStats() {
  const k = useStockStyles();
  const { c } = useTheme();
  const app = useApp();
  const today = dayKey(app.today).padStart(10, '0');
  const [period, setPeriod] = useState<PeriodKind>('month');
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [speciesId, setSpeciesId] = useState<string | null>(null);
  const range = periodRange(period, today, custom ?? undefined);
  const load = useStockLoad(() => Promise.all([loadStockFlows(range), loadStockOverview()]), `${range.from}/${range.to}`);
  const [flows, overview] = load.data ?? [null, null];

  const view = useMemo(() => {
    if (!flows || !overview) return null;
    const match = (id: string) => !speciesId || id === speciesId;
    const byType = new Map<string, number>();
    let adjustIn = 0;
    let adjustOut = 0;
    let production = 0;
    for (const row of flows.byType.filter((item) => match(item.speciesId))) {
      if (row.type === 'production_adjust') production += row.direction * row.quantity;
      else if (row.type === 'adjust_in') adjustIn += row.quantity;
      else if (row.type === 'adjust_out') adjustOut += row.quantity;
      else byType.set(row.type, (byType.get(row.type) ?? 0) + row.quantity);
    }
    const balances = flows.balances.filter((row) => match(row.speciesId));
    const sum = (key: 'current' | 'atEnd' | 'atStart') => balances.reduce((total, row) => total + row[key], 0);
    const lots = overview.lots.filter((lot) => match(lot.speciesId) && lot.balance > 0).sort((a, b) => b.balance - a.balance);
    return {
      byType, adjustIn, adjustOut, production, current: sum('current'), atEnd: sum('atEnd'), atStart: sum('atStart'), lots,
      species: [...new Set(flows.balances.filter((row) => row.current !== 0 || row.atEnd !== 0).map((row) => row.speciesId))],
      initialized: !!overview.meta,
    };
  }, [flows, overview, speciesId]);

  const endLabel = !range.to || range.to >= today ? 'Solde à ce jour' : `Solde au ${frenchDay(range.to)}`;
  return <View>
    <View style={[k.chips, { marginTop: 12 }]}>
      {PERIODS.map(([key, label]) => <Pressable key={key} onPress={() => {
        setPeriod(key);
        if (key === 'custom' && !custom) setCustom(periodRange('month', today) as { from: string; to: string });
      }} style={[k.chip, period === key && k.chipOn]} accessibilityRole="button" accessibilityState={{ selected: period === key }}>
        <Text style={[k.chipText, period === key && k.chipTextOn]}>{label}</Text>
      </Pressable>)}
    </View>
    {period === 'custom' && custom && <View style={[k.chips, { marginTop: 8 }]}>
      {(['from', 'to'] as const).map((which) => <Pressable key={which} onPress={() => setPicking(which)} style={k.chip} accessibilityRole="button">
        <Icon name="calendar-outline" size={16} color={c.link} />
        <Text style={k.chipText}>{which === 'from' ? 'Du' : 'Au'} {frenchDay(custom[which])}</Text>
      </Pressable>)}
    </View>}
    {picking && custom && <DateTimePicker value={new Date(`${custom[picking]}T12:00:00`)} mode="date" onChange={(event, date) => {
      const which = picking;
      setPicking(Platform.OS === 'ios' ? which : null);
      if (event.type === 'set' && date) setCustom(periodRange('custom', today, { ...custom, [which]: isoDay(date) }) as { from: string; to: string });
    }} />}
    {view && view.species.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[k.chips, { marginTop: 8 }]}>
      <Pressable onPress={() => setSpeciesId(null)} style={[k.chip, !speciesId && k.chipOn]} accessibilityRole="button"><Text style={[k.chipText, !speciesId && k.chipTextOn]}>Toutes les espèces</Text></Pressable>
      {view.species.map((id) => <Pressable key={id} onPress={() => setSpeciesId(id)} style={[k.chip, speciesId === id && k.chipOn]} accessibilityRole="button">
        <Text style={[k.chipText, speciesId === id && k.chipTextOn]}>{getSpecies(id).emoji} {shortName(getSpecies(id))}</Text>
      </Pressable>)}
    </ScrollView>}
    <Text style={k.muted}>{range.from ? `Du ${frenchDay(range.from)} au ${frenchDay(range.to!)}` : 'Tout l’historique du stock'} · mouvements selon leur date effective</Text>

    {load.status === 'loading' && <LoadingCard label="Calcul des statistiques du stock…" />}
    {load.error && <ErrorCard title="Statistiques du stock indisponibles" message={load.error} onRetry={load.retry} />}
    {view && !view.initialized && <View style={[k.card, { marginTop: 12 }]}>
      <Text style={k.cardTitle}>Stock non initialisé</Text>
      <Text style={k.body}>Les statistiques du stock apparaîtront après l’initialisation, dans l’onglet Stock. La production ci-contre n’en dépend pas.</Text>
    </View>}
    {view?.initialized && <>
      <Section>Soldes</Section>
      <View style={k.tiles}>
        <Tile label="Solde actuel" value={num(view.current)} />
        <Tile label={endLabel} value={num(view.atEnd)} />
        {range.from && <Tile label={`Solde au début (${frenchDay(range.from)})`} value={num(view.atStart)} />}
        {range.from && <Tile label="Variation sur la période" value={signedNum(view.atEnd - view.atStart)} />}
      </View>

      <Section>Entrées de la période</Section>
      <View style={k.card}>
        {ENTRIES.map(([type, label]) => <Line key={type} label={label} value={view.byType.get(type) ?? 0} />)}
        <Line label="Ajustements de production (bilans corrigés)" value={view.production} signed />
      </View>
      <Section>Sorties de la période</Section>
      <View style={k.card}>
        {EXITS.map(([type, label]) => <Line key={type} label={label} value={view.byType.get(type) ?? 0} />)}
      </View>
      <Section>Ajustements d’inventaire</Section>
      <View style={k.card}>
        <Line label="Poussins en plus constatés" value={view.adjustIn} />
        <Line label="Poussins manquants constatés" value={view.adjustOut} />
        <Text style={k.muted}>Les mouvements corrigés et leurs corrections s’annulent : ils ne comptent pas dans les flux.</Text>
      </View>
      <Text style={[k.muted, { marginTop: 10 }]}>
        La mortalité après incubation est un nombre de poussins, sans taux : les lots n’ont pas de population de référence commune. La production des vagues
        (onglet Production) reste celle de leurs bilans de clôture.
      </Text>

      <Section>Stock actuel par lot</Section>
      {view.lots.slice(0, TOP_LOTS).map((lot, index, list) => <Pressable key={lot.id} onPress={() => router.push({ pathname: '/stock/lot/[id]', params: { id: lot.id } })}
        style={[k.row, index === 0 && k.rowFirst, index === list.length - 1 && k.rowLast, index < list.length - 1 && k.sep]} accessibilityRole="button">
        <View style={{ flex: 1 }}>
          <Text style={k.rowTitle} numberOfLines={1}>{speciesText(lot.speciesId)} · {lotName(lot)}</Text>
          <Text style={k.muted}>Depuis le {frenchDay(lot.originDate)}</Text>
        </View>
        <Text style={k.amount}>{num(lot.balance)}</Text>
      </Pressable>)}
      {!view.lots.length && <Text style={k.empty}>Aucun poussin disponible.</Text>}
      {view.lots.length > TOP_LOTS && <LinkRow icon="format-list-bulleted" label={`Tous les lots (${num(view.lots.length)} avec des poussins)`} onPress={() => router.push('/stock/lots')} />}
    </>}
  </View>;
}

function Line({ label, value, signed }: { label: string; value: number; signed?: boolean }) {
  const k = useStockStyles();
  return <View style={[k.dateRow, { minHeight: 40 }]} accessible accessibilityLabel={`${label} : ${signed ? signedNum(value) : num(value)}`}>
    <Text style={[k.body, { flex: 1, marginTop: 0 }]}>{label}</Text>
    <Text style={k.amount}>{signed ? signedNum(value) : num(value)}</Text>
  </View>;
}
