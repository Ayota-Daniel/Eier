/**
 * Historique chronologique d’une vague : résultats, observations, exclusions, éclosions,
 * corrections, clôtures, réouvertures et bilans figés successifs. Les bilans des clôtures
 * antérieures à M3R ne sont pas reconstruits : leur absence est indiquée.
 */
import { View } from 'react-native';
import { NON_HATCHED_CATEGORIES, type HatchCycle } from '../lib/hatching';
import { dayFromDate, formatDay, formatTime } from '../lib/stages';
import type { Wave } from '../lib/storage';
import { ASSESSMENT_STAGES, DISCARD_CATEGORIES, DISCARD_STAGES, HATCH_ALLOCATIONS, type Tracking } from '../lib/tracking';
import { themedStyles } from '../theme';
import { Text } from './ui';
import { snapshotText } from './WaveHatchingPanel';

type Entry = { key: string; sort: string; when: string; title: string; lines: string[]; tone?: 'closure' | 'correction' };

const civil = (iso: string) => iso.split('-').reverse().join('/');
function stamp(iso: string) {
  const date = new Date(iso);
  return `${formatDay(dayFromDate(date))} à ${formatTime(date.getHours() * 60 + date.getMinutes())}`;
}
/** Clé de tri : jour local, puis horodatage d’enregistrement pour départager. */
function localKey(iso: string) {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function timelineEntries(wave: Wave, tracking: Tracking, cycle: HatchCycle): Entry[] {
  const entries: Entry[] = [{
    key: 'j0', sort: `${wave.key}T00:00 0`, when: civil(wave.key), title: 'Mise en incubation (J0)',
    lines: [tracking.initialEggCount === null ? 'Quantité initiale non renseignée' : `${tracking.initialEggCount} œufs`, `Vague ajoutée le ${stamp(wave.addedAt)}`],
  }];
  for (const a of tracking.assessments) entries.push({
    key: `a-${a.id}`, sort: `${a.occurredAt}T12:00 ${a.createdAt}`, when: civil(a.occurredAt), title: ASSESSMENT_STAGES[a.stage],
    lines: [`${a.qualifyingCount} ${a.stage === 'mirage1' ? 'œufs fécondés' : 'œufs bien développés'}`, ...(a.note ? [a.note] : []),
      `Enregistré le ${stamp(a.createdAt)}${a.updatedAt !== a.createdAt ? ` · modifié le ${stamp(a.updatedAt)}` : ''}`,
      ...(a.legacyTiming ? ['Date historique à vérifier'] : [])],
  });
  for (const d of tracking.discards) entries.push({
    key: `d-${d.id}`, sort: `${d.occurredAt}T12:00 ${d.createdAt}`, when: civil(d.occurredAt), title: `Exclusion · ${d.quantity} œuf(s)`,
    lines: [DISCARD_CATEGORIES[d.category], DISCARD_STAGES[d.stage], ...(d.hatchAllocation ? [HATCH_ALLOCATIONS[d.hatchAllocation]] : []), ...(d.note ? [d.note] : []),
      ...(d.updatedAt !== d.createdAt ? [`Corrigée le ${stamp(d.updatedAt)}`] : [])],
  });
  for (const o of tracking.observations) entries.push({
    key: `o-${o.id}`, sort: `${localKey(o.occurredAt)} ${o.createdAt}`, when: stamp(o.occurredAt), title: 'Observation',
    lines: [...(o.stage ? [DISCARD_STAGES[o.stage]] : []), o.content],
  });
  if (cycle.transfer) {
    const t = cycle.transfer;
    entries.push({
      key: 'transfer', sort: `${t.occurredAt}T13:00 ${t.createdAt}`, when: civil(t.occurredAt), title: 'Mise en éclosoir',
      lines: [t.mode === 'same_equipment' ? 'Sans transfert physique' : `${t.count ?? '?'} œufs transférés`, ...(t.note ? [t.note] : [])],
    });
  }
  for (const h of cycle.events) entries.push({
    key: `h-${h.id}`, sort: `${h.occurredAt}T${h.minute === null ? '14:00' : formatTime(h.minute).replace('h', ':').padStart(5, '0')} ${h.createdAt}`,
    when: `${civil(h.occurredAt)}${h.minute === null ? '' : ` à ${formatTime(h.minute)}`}`, title: 'Éclosions',
    lines: [`${h.alive} vivant(s), ${h.dead} mort(s) au premier constat`, ...(h.note ? [h.note] : [])],
  });
  for (const m of cycle.mortalities) entries.push({
    key: `m-${m.id}`, sort: `${m.occurredAt}T15:00 ${m.createdAt}`, when: civil(m.occurredAt), title: `Mortalité · ${m.count}`,
    lines: ['Décès après constat vivant', ...(m.note ? [m.note] : [])],
  });
  cycle.closures.forEach((c, index) => {
    entries.push({
      key: `c-${c.id}`, sort: `${localKey(c.closedAt)} ${c.closedAt}`, when: stamp(c.closedAt), tone: 'closure',
      title: index === 0 ? 'Clôture' : 'Clôture corrective',
      lines: [`Fin réelle ${civil(c.actualEnd)} · bilan ${c.completeness === 'complete' ? 'complet' : 'incomplet'}`, snapshotText(c.snapshot),
        ...(c.zeroConfirmed ? ['Aucune éclosion confirmée'] : []),
        ...(c.nonHatched ?? []).map((row) => `${NON_HATCHED_CATEGORIES[row.category]} · ${row.count}${row.note ? ` · ${row.note}` : ''}`),
        ...(c.note ? [c.note] : [])],
    });
    if (c.reopenedAt) entries.push({
      key: `r-${c.id}`, sort: `${localKey(c.reopenedAt)} ${c.reopenedAt}`, when: stamp(c.reopenedAt), title: 'Réouverture', tone: 'correction',
      lines: [c.reopenNote ?? ''],
    });
    if (c.endCorrection) entries.push({
      key: `e-${c.id}`, sort: `${localKey(c.endCorrection.correctedAt)} ${c.endCorrection.correctedAt}`, when: stamp(c.endCorrection.correctedAt),
      title: 'Correction de la fin réelle', tone: 'correction', lines: [`Nouvelle fin réelle ${civil(c.endCorrection.actualEnd)}`, c.endCorrection.reason],
    });
  });
  return entries.sort((a, b) => a.sort.localeCompare(b.sort));
}

export function WaveTimeline({ wave, tracking, cycle }: { wave: Wave; tracking: Tracking; cycle: HatchCycle }) {
  const s = useStyles();
  const entries = timelineEntries(wave, tracking, cycle);
  return <View style={s.list}>
    {entries.map((entry, index) => <View key={entry.key} style={s.row}>
      <View style={s.rail}>
        <View style={[s.dot, entry.tone === 'closure' && s.dotClosure, entry.tone === 'correction' && s.dotCorrection]} />
        {index < entries.length - 1 && <View style={s.line} />}
      </View>
      <View style={s.body}>
        <Text style={s.when}>{entry.when}</Text>
        <Text style={s.title}>{entry.title}</Text>
        {entry.lines.filter(Boolean).map((line, i) => <Text key={i} style={s.text}>{line}</Text>)}
      </View>
    </View>)}
    {entries.length === 1 && <Text style={s.text}>Aucun résultat enregistré pour l’instant.</Text>}
  </View>;
}

const useStyles = themedStyles((c) => ({
  list: { paddingTop: 4 },
  row: { flexDirection: 'row', gap: 12 },
  rail: { width: 16, alignItems: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.primary, marginTop: 5 },
  dotClosure: { backgroundColor: c.success },
  dotCorrection: { backgroundColor: c.warnText },
  line: { flex: 1, width: 2, backgroundColor: c.border, marginVertical: 2 },
  body: { flex: 1, paddingBottom: 16, gap: 2 },
  when: { fontSize: 13, color: c.muted, fontWeight: '700' },
  title: { fontSize: 16, fontWeight: '800', color: c.text },
  text: { fontSize: 14, color: c.soft },
}));
