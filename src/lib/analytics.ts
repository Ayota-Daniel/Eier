/**
 * Statistiques de production (M4). Couche en lecture seule, indépendante de l’interface :
 * les résultats sont dérivés des données SQLite par les contrats métier existants
 * (hatchSummary, hatchIndicators, activeClosure, effectiveEnd, bilans figés).
 * Aucune donnée inconnue n’est assimilée à zéro et aucun taux n’est une moyenne de pourcentages.
 */
import {
  activeClosure, effectiveEnd, emptyHatching, hatchChronologyConflicts, hatchIndicators, hatchSummary,
  type HatchCycle, type Indicator, type IndicatorPopulation, type IndicatorReason, type WaveHatching,
} from './hatching';
import type { KeyValueStore } from './persistenceCore';
import { readHistory, type Wave } from './storage';
import type { Tracking, WaveRecords } from './tracking';

export const RATE_KEYS = [
  'fertility', 'development', 'hatchingOnInitial', 'hatchingOnFertile', 'hatchingOnTransferred', 'survivalAtClosure', 'liveYield',
] as const;
export type RateKey = (typeof RATE_KEYS)[number];
export const COUNT_KEYS = ['initial', 'excluded', 'hatched', 'alive', 'deaths', 'nonHatched'] as const;
export type CountKey = (typeof COUNT_KEYS)[number];
export type Counts = Record<CountKey, number | null>;

export type ProductionData = { waves: Wave[]; tracking: WaveRecords[]; hatching: WaveHatching[] };

/**
 * Résultat de production d’une vague, identifié par son identifiant stable.
 * Pour une vague clôturée, il reflète la clôture active : une clôture corrective
 * remplace la précédente. Ce n’est pas un stock physique de poussins.
 */
export type ProductionResult = {
  waveId: string;
  speciesId: string;
  j0: string;
  status: 'closed' | 'open';
  /** Fin réelle effective de la clôture active (date locale AAAA-MM-JJ). */
  end: string | null;
  closureId: string | null;
  /** Clôtures successives, y compris celles qui ont été rouvertes. */
  closures: number;
  /** Bilan lu dans le bilan figé de la clôture, ou recalculé (clôture M3 sans bilan figé, vague ouverte). */
  source: 'snapshot' | 'recomputed';
  production: 'complete' | 'incomplete' | 'open';
  biology: 'complete' | 'incomplete' | 'unknown';
  historicalTiming: boolean;
  counts: Counts;
  rates: Record<RateKey, Indicator>;
};

/** Lecture cohérente : à appeler dans une seule opération de stockage. */
export async function readProductionData(store: KeyValueStore): Promise<ProductionData> {
  const waves = await readHistory(store);
  const tracking = (await store.tracking?.readAll()) ?? [];
  const hatching = (await store.hatching?.readAll()) ?? [];
  return { waves, tracking, hatching };
}

function total(values: number[]) {
  const result = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(result)) throw new Error('Le total dépasse la capacité de calcul.');
  return result;
}

export function productionResults(data: ProductionData, today: string): ProductionResult[] {
  const records = new Map(data.tracking.map((entry) => [entry.waveId, entry]));
  const cycles = new Map(data.hatching.map((entry) => [entry.waveId, entry]));
  return data.waves.map((wave) => {
    const record = records.get(wave.id);
    const tracking: Tracking = {
      initialEggCount: wave.initialEggCount ?? null,
      assessments: record?.assessments ?? [], discards: record?.discards ?? [], observations: record?.observations ?? [],
    };
    const found = cycles.get(wave.id);
    const cycle: HatchCycle = found
      ? { transfer: found.transfer, events: found.events, mortalities: found.mortalities, closures: found.closures } : emptyHatching();
    const timing = { j0: wave.key, today };
    const result = hatchIndicators(tracking, cycle, timing);
    const summary = hatchSummary(tracking, cycle, timing);
    const closure = activeClosure(cycle);
    const snapshot = closure?.snapshot ?? null;
    const counts: Counts = snapshot ? {
      initial: snapshot.initial, excluded: snapshot.excluded, hatched: snapshot.hatched,
      alive: snapshot.alive, deaths: snapshot.dead, nonHatched: snapshot.nonHatched,
    } : {
      initial: summary.initial, excluded: summary.totalExcluded,
      hatched: summary.observed ? summary.totalHatched : null, alive: summary.observed ? summary.alive : null,
      deaths: summary.observed ? summary.deaths : null,
      nonHatched: closure?.nonHatched ? total(closure.nonHatched.map((row) => row.count)) : null,
    };
    return {
      waveId: wave.id, speciesId: wave.speciesId, j0: wave.key,
      status: closure ? 'closed' : 'open', end: closure ? effectiveEnd(closure) : null, closureId: closure?.id ?? null,
      closures: cycle.closures.length, source: snapshot ? 'snapshot' : 'recomputed',
      production: result.production, biology: result.biology.status,
      historicalTiming: hatchChronologyConflicts(cycle, tracking).length > 0,
      counts, rates: result.indicators,
    };
  });
}

// ---- Période -------------------------------------------------------------------------

export type PeriodKind = 'month' | 'year' | 'all' | 'custom';
export type Filters = { from: string | null; to: string | null; speciesId: string | null };

const pad = (n: number) => String(n).padStart(2, '0');
function lastDay(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Bornes incluses, en dates locales AAAA-MM-JJ comme les dates réelles du suivi. */
export function periodRange(kind: PeriodKind, today: string, custom?: { from: string; to: string }): { from: string | null; to: string | null } {
  const [year, month] = today.split('-').map(Number);
  if (kind === 'month') return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(lastDay(year, month))}` };
  if (kind === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
  if (kind === 'custom' && custom) return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from };
  return { from: null, to: null };
}

const within = (date: string, filters: Filters) => (filters.from === null || date >= filters.from) && (filters.to === null || date <= filters.to);

// ---- Agrégation ----------------------------------------------------------------------

export type CountTotal = { total: number; waves: number; unknown: number };
export type RatePart = { numerator: number; denominator: number; value: number | null; waves: number };
export type RateAggregate = {
  key: RateKey; population: IndicatorPopulation;
  /** Somme des numérateurs / somme des dénominateurs des seules valeurs définitives. */
  definitive: RatePart;
  /** Statistique provisoire séparée : valeurs partielles uniquement, jamais mêlées aux définitives. */
  partial: RatePart;
  /** Vagues exclues du taux définitif et leurs raisons. */
  excluded: number;
  reasons: Partial<Record<IndicatorReason, number>>;
};

export function countTotal(results: ProductionResult[], key: CountKey): CountTotal {
  const known = results.map((entry) => entry.counts[key]).filter((value): value is number => value !== null);
  return { total: total(known), waves: known.length, unknown: results.length - known.length };
}

export function ratePart(indicators: Indicator[]): RatePart {
  const numerator = total(indicators.map((entry) => entry.numerator!));
  const denominator = total(indicators.map((entry) => entry.denominator!));
  return { numerator, denominator, value: denominator > 0 ? numerator / denominator : null, waves: indicators.length };
}

export function aggregateRate(results: ProductionResult[], key: RateKey): RateAggregate {
  const all = results.map((entry) => entry.rates[key]);
  const reasons: Partial<Record<IndicatorReason, number>> = {};
  for (const entry of all) {
    if (entry.nature === 'definitive') continue;
    const reason = entry.reason ?? 'population_unknown';
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const definitive = all.filter((entry) => entry.nature === 'definitive');
  return {
    key, population: all[0]?.population ?? POPULATIONS[key],
    definitive: ratePart(definitive),
    partial: ratePart(all.filter((entry) => entry.nature === 'partial')),
    excluded: all.length - definitive.length, reasons,
  };
}

const POPULATIONS: Record<RateKey, IndicatorPopulation> = {
  fertility: 'mirage1_available', development: 'mirage2_available', hatchingOnInitial: 'initial', hatchingOnFertile: 'fertile_known',
  hatchingOnTransferred: 'transferred', survivalAtClosure: 'hatched', liveYield: 'initial',
};

export type Section = {
  waves: ProductionResult[];
  counts: Record<CountKey, CountTotal>;
  rates: Record<RateKey, RateAggregate>;
  /** Vagues dont le bilan de clôture est incomplet. */
  incomplete: number;
};

export function section(results: ProductionResult[]): Section {
  return {
    waves: results,
    counts: Object.fromEntries(COUNT_KEYS.map((key) => [key, countTotal(results, key)])) as Record<CountKey, CountTotal>,
    rates: Object.fromEntries(RATE_KEYS.map((key) => [key, aggregateRate(results, key)])) as Record<RateKey, RateAggregate>,
    incomplete: results.filter((entry) => entry.production === 'incomplete').length,
  };
}

// ---- Séries des graphiques -----------------------------------------------------------

export type SeriesPoint = {
  key: string; label: string; waves: number;
  initial: CountTotal; hatched: CountTotal; alive: CountTotal;
  fertility: RatePart; hatching: RatePart;
};
export type SpeciesRow = { speciesId: string; waves: number; hatchingOnInitial: RateAggregate; liveYield: RateAggregate };
/** Catégories disjointes dont la somme vaut la quantité initiale. */
export type Breakdown = { waves: number; skipped: number; initial: number; excluded: number; alive: number; deaths: number; nonHatched: number };
export type Quality = {
  closed: number; open: number; complete: number; biologyIncomplete: number; productionIncomplete: number;
  noSnapshot: number; historical: number; unknownInitial: number; corrected: number;
};

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export function series(results: ProductionResult[], filters: Filters, today: string): { unit: 'month' | 'year'; points: SeriesPoint[] } {
  const ends = results.map((entry) => entry.end!).sort();
  const first = filters.from ?? ends[0];
  let last = filters.to ?? ends.at(-1);
  if (!first || !last) return { unit: 'month', points: [] };
  if (last > today && today >= first) last = today;
  const [y0, m0] = first.split('-').map(Number);
  const [y1, m1] = last.split('-').map(Number);
  const months = (y1 - y0) * 12 + (m1 - m0) + 1;
  const unit = months <= 12 ? 'month' as const : 'year' as const;
  const keys: string[] = [];
  if (unit === 'month') for (let i = 0; i < months; i += 1) keys.push(`${y0 + Math.floor((m0 - 1 + i) / 12)}-${pad(((m0 - 1 + i) % 12) + 1)}`);
  else for (let y = y0; y <= y1; y += 1) keys.push(String(y));
  const groups = new Map(keys.map((key) => [key, [] as ProductionResult[]]));
  for (const entry of results) groups.get(unit === 'month' ? entry.end!.slice(0, 7) : entry.end!.slice(0, 4))?.push(entry);
  return {
    unit,
    points: keys.map((key) => {
      const list = groups.get(key)!;
      const definitive = (rate: RateKey) => ratePart(list.map((entry) => entry.rates[rate]).filter((entry) => entry.nature === 'definitive'));
      return {
        key, waves: list.length,
        label: unit === 'month' ? `${MONTHS[Number(key.slice(5)) - 1]}${keys.length > 1 && key.slice(0, 4) !== keys[0].slice(0, 4) ? ` ${key.slice(2, 4)}` : ''}` : key,
        initial: countTotal(list, 'initial'), hatched: countTotal(list, 'hatched'), alive: countTotal(list, 'alive'),
        fertility: definitive('fertility'), hatching: definitive('hatchingOnInitial'),
      };
    }),
  };
}

export function bySpecies(results: ProductionResult[]): SpeciesRow[] {
  const groups = new Map<string, ProductionResult[]>();
  for (const entry of results) groups.set(entry.speciesId, [...(groups.get(entry.speciesId) ?? []), entry]);
  return [...groups].map(([speciesId, list]) => ({
    speciesId, waves: list.length, hatchingOnInitial: aggregateRate(list, 'hatchingOnInitial'), liveYield: aggregateRate(list, 'liveYield'),
  })).sort((a, b) => b.waves - a.waves || a.speciesId.localeCompare(b.speciesId));
}

/** Répartition des œufs pour les seuls bilans complets dont les catégories sont connues et équilibrées. */
export function breakdown(results: ProductionResult[]): Breakdown {
  const out: Breakdown = { waves: 0, skipped: 0, initial: 0, excluded: 0, alive: 0, deaths: 0, nonHatched: 0 };
  for (const { production, counts: c } of results) {
    const known = production === 'complete' && c.initial !== null && c.excluded !== null && c.alive !== null && c.deaths !== null && c.nonHatched !== null;
    if (!known || c.excluded! + c.alive! + c.deaths! + c.nonHatched! !== c.initial) {
      out.skipped += 1;
      continue;
    }
    out.waves += 1;
    out.initial = total([out.initial, c.initial!]);
    out.excluded += c.excluded!;
    out.alive += c.alive!;
    out.deaths += c.deaths!;
    out.nonHatched += c.nonHatched!;
  }
  return out;
}

export function quality(closed: ProductionResult[], open: ProductionResult[]): Quality {
  const count = (test: (entry: ProductionResult) => boolean) => closed.filter(test).length;
  return {
    closed: closed.length, open: open.length,
    complete: count((entry) => entry.production === 'complete' && entry.biology === 'complete'),
    biologyIncomplete: count((entry) => entry.production === 'complete' && entry.biology !== 'complete'),
    productionIncomplete: count((entry) => entry.production === 'incomplete'),
    noSnapshot: count((entry) => entry.source === 'recomputed'),
    historical: count((entry) => entry.historicalTiming),
    unknownInitial: count((entry) => entry.counts.initial === null),
    corrected: count((entry) => entry.closures > 1),
  };
}

// ---- Tableau de bord -----------------------------------------------------------------

export type Dashboard = {
  filters: Filters;
  /** Production terminée : clôture active dont la fin réelle effective est dans la période. */
  closed: Section;
  /** Vagues en cours pendant la période, résultats provisoires. */
  open: Section;
  species: string[];
  series: { unit: 'month' | 'year'; points: SeriesPoint[] };
  bySpecies: SpeciesRow[];
  breakdown: Breakdown;
  quality: Quality;
};

export function productionDashboard(results: ProductionResult[], filters: Filters, today: string): Dashboard {
  const species = [...new Set(results.map((entry) => entry.speciesId))].sort();
  const scoped = filters.speciesId === null ? results : results.filter((entry) => entry.speciesId === filters.speciesId);
  const closed = scoped.filter((entry) => entry.status === 'closed' && within(entry.end!, filters));
  // Une vague ouverte (jamais clôturée ou rouverte) est en cours de J0 à aujourd’hui.
  const open = scoped.filter((entry) => entry.status === 'open' && (filters.to === null || entry.j0 <= filters.to) &&
    (filters.from === null || today >= filters.from));
  return {
    filters, species, closed: section(closed), open: section(open),
    series: series(closed, filters, today), bySpecies: bySpecies(closed), breakdown: breakdown(closed), quality: quality(closed, open),
  };
}
