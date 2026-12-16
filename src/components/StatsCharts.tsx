/**
 * Graphiques du tableau de bord (react-native-svg, déjà embarqué). Une donnée
 * inconnue n’est jamais tracée à zéro : la marque est absente et signalée « — ».
 * Toucher une colonne affiche ses valeurs exactes.
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { Breakdown, Quality, SeriesPoint, SpeciesRow } from '../lib/analytics';
import { percentText } from '../lib/indicatorText';
import { getSpecies, shortName } from '../lib/species';
import { themedStyles, useTheme, type Palette } from '../theme';
import { Text } from './ui';

const H = 150;
const AXIS = 22;
/** Marge gauche réservée aux repères de l’axe vertical. */
const GUTTER = 38;
const num = (n: number) => n.toLocaleString('fr-FR');

export function chartColors(c: Palette) {
  return {
    initial: c.dark ? '#6E604F' : '#D6C8B4',
    hatched: c.primary,
    alive: c.success,
    deaths: c.dark ? '#9A8A78' : '#5E5143',
    excluded: c.dark ? '#4A3E33' : '#E6DCCD',
    nonHatched: c.primary,
    grid: c.border,
  };
}

function Legend({ items }: { items: { color: string; label: string }[] }) {
  const s = useStyles();
  return <View style={s.legend}>{items.map((item) => <View key={item.label} style={s.legendItem}>
    <View style={[s.swatch, { backgroundColor: item.color }]} /><Text style={s.legendText}>{item.label}</Text>
  </View>)}</View>;
}

function Columns({ points, width, selected, onSelect, render, ticks }: {
  points: SeriesPoint[]; width: number; selected: number | null; onSelect: (i: number) => void; ticks: [string, string];
  render: (point: SeriesPoint, x: number, slot: number, index: number) => React.ReactNode;
}) {
  const { c } = useTheme();
  const slot = (width - GUTTER) / Math.max(points.length, 1);
  return <View>
    <Svg width={width} height={H + AXIS}>
      {[0, 0.5, 1].map((f) => <Line key={f} x1={GUTTER} x2={width} y1={H - f * (H - 8)} y2={H - f * (H - 8)} stroke={c.border} strokeWidth={1} />)}
      {ticks.map((tick, i) => <SvgText key={`t-${tick}`} x={GUTTER - 6} y={H - (i ? 1 : 0.5) * (H - 8) + 4} fontSize={11} fill={c.muted} textAnchor="end">{tick}</SvgText>)}
      {points.map((point, i) => <Rect key={`sel-${point.key}`} x={GUTTER + i * slot + 1} y={0} width={slot - 2} height={H} rx={6}
        fill={selected === i ? c.primaryTint : 'transparent'} />)}
      {points.map((point, i) => render(point, GUTTER + i * slot, slot, i))}
      {points.map((point, i) => (points.length <= 7 || i % 2 === 0 || i === points.length - 1) &&
        <SvgText key={`l-${point.key}`} x={GUTTER + i * slot + slot / 2} y={H + 15} fontSize={11} fill={c.muted} textAnchor="middle">{point.label}</SvgText>)}
    </Svg>
    <View style={{ position: 'absolute', left: GUTTER, top: 0, flexDirection: 'row' }}>
      {points.map((point, i) => <Pressable key={point.key} style={{ width: slot, height: H + AXIS }} onPress={() => onSelect(i)}
        accessibilityRole="button" accessibilityLabel={`${point.label} : afficher les valeurs`} />)}
    </View>
  </View>;
}

const countValue = (total: { total: number; waves: number; unknown: number }) =>
  total.waves === 0 ? 'inconnu' : `${num(total.total)}${total.unknown ? ` (+ ${total.unknown} vague(s) inconnue(s))` : ''}`;

export function ProductionChart({ points, width }: { points: SeriesPoint[]; width: number }) {
  const { c } = useTheme();
  const s = useStyles();
  const k = chartColors(c);
  const [selected, setSelected] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => p.initial.total), ...points.map((p) => p.hatched.total));
  const y = (v: number) => H - (v / max) * (H - 8);
  const bars = [['initial', k.initial], ['hatched', k.hatched], ['alive', k.alive]] as const;
  const point = selected === null ? null : points[selected];
  return <View>
    <Text style={s.caption}>Œufs, éclosions et poussins vivants à la clôture, par date de fin réelle · échelle max. {num(max)}</Text>
    <Columns points={points} width={width} selected={selected} onSelect={setSelected} ticks={[num(Math.round(max / 2)), num(max)]} render={(p, x, slot) => {
      if (p.waves === 0) return <SvgText key={p.key} x={x + slot / 2} y={H - 4} fontSize={12} fill={c.muted} textAnchor="middle">—</SvgText>;
      const bar = Math.min(12, (slot - 8) / 3 - 2);
      const left = x + slot / 2 - (bar * 3 + 4) / 2;
      return bars.map(([key, color], j) => p[key].waves === 0 ? null :
        <Rect key={`${p.key}-${key}`} x={left + j * (bar + 2)} y={y(p[key].total)} width={bar} height={Math.max(1, H - y(p[key].total))} rx={3} fill={color} />);
    }} />
    <Legend items={[{ color: k.initial, label: 'Œufs mis en incubation' }, { color: k.hatched, label: 'Éclosions' }, { color: k.alive, label: 'Vivants à la clôture' }]} />
    <Text style={s.detail}>{point ? point.waves === 0 ? `${point.label} : aucune vague clôturée, pas de donnée.`
      : `${point.label} · ${point.waves} vague(s) · œufs ${countValue(point.initial)} · éclosions ${countValue(point.hatched)} · vivants ${countValue(point.alive)}`
      : 'Touchez une colonne pour lire ses valeurs.'}</Text>
  </View>;
}

export function RatesChart({ points, width }: { points: SeriesPoint[]; width: number }) {
  const { c } = useTheme();
  const s = useStyles();
  const k = chartColors(c);
  const [selected, setSelected] = useState<number | null>(null);
  const y = (v: number) => H - v * (H - 8);
  const lines = [['fertility', k.alive], ['hatching', k.hatched]] as const;
  const point = selected === null ? null : points[selected];
  const rateText = (part: SeriesPoint['fertility']) => part.value === null ? 'aucune valeur définitive' : `${percentText(part.value)} (${num(part.numerator)}/${num(part.denominator)})`;
  return <View>
    <Text style={s.caption}>Taux définitifs agrégés (somme des numérateurs / somme des dénominateurs), 0 à 100 %</Text>
    <Columns points={points} width={width} selected={selected} onSelect={setSelected} ticks={['50 %', '100 %']} render={(p, x, slot, i) => {
      return lines.map(([key, color]) => {
        const v = p[key].value;
        if (v === null) return null;
        const prev = points[i - 1]?.[key].value;
        if (prev === null || prev === undefined) return null;
        const cx = x + slot / 2;
        return <Path key={`${p.key}-${key}`} d={`M ${cx - slot} ${y(prev)} L ${cx} ${y(v)}`}
          stroke={color} strokeWidth={2} fill="none" />;
      }).concat(lines.map(([key, color]) => p[key].value === null ? null
        : <Circle key={`${p.key}-${key}-d`} cx={x + slot / 2} cy={y(p[key].value!)} r={4.5} fill={color} stroke={c.card} strokeWidth={2} />));
    }} />
    <Legend items={[{ color: k.alive, label: 'Fécondation (Mirage 1)' }, { color: k.hatched, label: 'Éclosion sur œufs mis en incubation' }]} />
    <Text style={s.detail}>{point ? `${point.label} · fécondation ${rateText(point.fertility)} · éclosion ${rateText(point.hatching)}`
      : 'Une période sans taux définitif n’a pas de point. Touchez une colonne pour lire ses valeurs.'}</Text>
  </View>;
}

function HBar({ label, value, max, text, color }: { label: string; value: number | null; max: number; text: string; color: string }) {
  const s = useStyles();
  return <View style={s.hrow} accessible accessibilityLabel={`${label} : ${text}`}>
    <Text style={s.hlabel} numberOfLines={1}>{label}</Text>
    <View style={s.htrack}>{value !== null && <View style={[s.hfill, { width: `${Math.max(1.5, (value / max) * 100)}%`, backgroundColor: color }]} />}</View>
    <Text style={s.hvalue}>{text}</Text>
  </View>;
}

export function SpeciesChart({ rows }: { rows: SpeciesRow[] }) {
  const { c } = useTheme();
  const s = useStyles();
  return <View>
    <Text style={s.caption}>Éclosion sur œufs mis en incubation, taux définitif par espèce</Text>
    {rows.map((row) => {
      const part = row.hatchingOnInitial.definitive;
      const species = getSpecies(row.speciesId);
      return <HBar key={row.speciesId} label={`${species.emoji} ${shortName(species)}`} value={part.value} max={1} color={c.primary}
        text={part.value === null ? `pas de taux définitif · ${row.waves} vague(s)`
          : `${percentText(part.value)} · ${num(part.numerator)}/${num(part.denominator)} · ${part.waves}/${row.waves} vague(s)`} />;
    })}
  </View>;
}

export function BreakdownChart({ data }: { data: Breakdown }) {
  const { c } = useTheme();
  const s = useStyles();
  const k = chartColors(c);
  if (!data.waves) return <Text style={s.detail}>Aucun bilan complet aux catégories connues dans cette sélection{data.skipped ? ` (${data.skipped} vague(s) non représentée(s))` : ''}.</Text>;
  const parts = [
    { key: 'excluded', label: 'Écartés', value: data.excluded, color: k.excluded },
    { key: 'alive', label: 'Vivants à la clôture', value: data.alive, color: k.alive },
    { key: 'deaths', label: 'Morts (à l’éclosion ou après)', value: data.deaths, color: k.deaths },
    { key: 'nonHatched', label: 'Non éclos classés', value: data.nonHatched, color: k.nonHatched },
  ];
  return <View>
    <Text style={s.caption}>Devenir des {num(data.initial)} œufs de {data.waves} bilan(s) complet(s), catégories disjointes</Text>
    <View style={s.stack}>{parts.filter((p) => p.value > 0).map((p) => <View key={p.key} style={{ flex: p.value, backgroundColor: p.color }} />)}</View>
    {parts.map((p) => <View key={p.key} style={s.legendRow}>
      <View style={[s.swatch, { backgroundColor: p.color }]} />
      <Text style={s.legendLabel}>{p.label}</Text>
      <Text style={s.legendValue}>{num(p.value)} · {percentText(p.value / data.initial)}</Text>
    </View>)}
    {!!data.skipped && <Text style={s.detail}>{data.skipped} vague(s) non représentée(s) : bilan incomplet ou quantités inconnues.</Text>}
  </View>;
}

export function QualityChart({ data }: { data: Quality }) {
  const { c } = useTheme();
  const s = useStyles();
  const rows: [string, number][] = [
    ['Bilan et fécondation complets', data.complete],
    ['Bilan complet, fécondation incomplète', data.biologyIncomplete],
    ['Bilan de clôture incomplet', data.productionIncomplete],
    ['Clôture sans bilan figé (avant M3R)', data.noSnapshot],
    ['Dates historiques à corriger', data.historical],
    ['Quantité initiale inconnue', data.unknownInitial],
    ['Clôtures corrigées', data.corrected],
    ['Vagues en cours', data.open],
  ];
  const max = Math.max(1, data.closed, data.open);
  return <View>
    <Text style={s.caption}>Nombre de vagues par état des observations · {data.closed} clôturée(s), {data.open} en cours</Text>
    {rows.map(([label, value]) => <HBar key={label} label={label} value={value} max={max} text={num(value)} color={c.primarySoft} />)}
  </View>;
}

const useStyles = themedStyles((c) => ({
  caption: { fontSize: 13, color: c.muted, marginBottom: 10 },
  detail: { fontSize: 13, color: c.soft, marginTop: 8 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  legendText: { fontSize: 13, color: c.text },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  legendLabel: { flex: 1, fontSize: 14, color: c.text },
  legendValue: { fontSize: 14, fontWeight: '700', color: c.text, fontVariant: ['tabular-nums'] },
  stack: { flexDirection: 'row', height: 22, borderRadius: 6, overflow: 'hidden', gap: 2, marginBottom: 8, backgroundColor: c.card },
  hrow: { marginBottom: 10 },
  hlabel: { fontSize: 14, color: c.text, fontWeight: '700' },
  htrack: { height: 10, borderRadius: 5, backgroundColor: c.neutralBg, marginVertical: 4, overflow: 'hidden' },
  hfill: { height: 10, borderRadius: 5 },
  hvalue: { fontSize: 13, color: c.soft, fontVariant: ['tabular-nums'] },
}));
