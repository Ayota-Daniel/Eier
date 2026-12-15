import { ASSESSMENT_STAGES, isTrackingDate, summarizeTracking, uncertainTrackingDates, type Assessment, type Discard, type Tracking } from './tracking';

export const NON_HATCHED_CATEGORIES = {
  unknown: 'Non éclos, cause inconnue',
  embryonic_death: 'Développement embryonnaire arrêté',
  shell_death: 'Mort avant sortie complète de la coquille',
  other: 'Autre cause',
} as const;
export type NonHatchedCategory = keyof typeof NON_HATCHED_CATEGORIES;
export type NonHatched = { category: NonHatchedCategory; count: number; note: string | null };
export const HATCH_NOTE_LIMIT = 400;
export const CLASSIFICATION_NOTE_LIMIT = 120;

type Dated = { occurredAt: string; createdAt: string; updatedAt: string; note: string | null };
export type HatchTransfer = Dated & { mode: 'physical' | 'same_equipment'; count: number | null };
export type HatchEvent = Dated & {
  id: string; minute: number | null; alive: number; dead: number; afterTransfer: boolean;
};
export type HatchMortality = Dated & { id: string; count: number; afterSameDayHatches: boolean };
export type ClosureInput = { actualEnd: string; zeroConfirmed: boolean; nonHatched: NonHatched[] | null; note: string | null };
/**
 * Bilan figé au moment d’une clôture (M3R). Il sert uniquement à la traçabilité :
 * le bilan courant reste calculé à partir des événements sources. `null` signale
 * une clôture M3 dont le bilan historique exact n’a pas été enregistré.
 */
export type ClosureSnapshot = {
  version: 1;
  /** La première clôture d’une vague est sa production ; les suivantes la corrigent. */
  kind: 'production' | 'correction';
  replaces: string | null;
  initial: number | null;
  excluded: number;
  transferMode: HatchTransfer['mode'] | null;
  transferred: number | null;
  /** `null` lorsque aucune éclosion n’a été observée ni confirmée nulle. */
  hatched: number | null;
  alive: number | null;
  dead: number | null;
  nonHatched: number | null;
  completeness: 'complete' | 'incomplete';
};
/** Correction explicite et motivée de la fin réelle d’une clôture rouverte. */
export type EndCorrection = { actualEnd: string; reason: string; correctedAt: string };
export type HatchClosure = ClosureInput & {
  id: string; closedAt: string; reopenedAt: string | null; reopenNote: string | null; completeness: 'complete' | 'incomplete';
  snapshot: ClosureSnapshot | null; endCorrection: EndCorrection | null;
};
export type HatchCycle = { transfer: HatchTransfer | null; events: HatchEvent[]; mortalities: HatchMortality[]; closures: HatchClosure[] };
export type WaveHatching = HatchCycle & { waveId: string };
export type HatchTiming = { j0: string; today: string };

export const emptyHatching = (): HatchCycle => ({ transfer: null, events: [], mortalities: [], closures: [] });
export const hasHatching = (cycle: HatchCycle) => !!(cycle.transfer || cycle.events.length || cycle.mortalities.length || cycle.closures.length);
export const activeClosure = (cycle: HatchCycle) => cycle.closures.find((entry) => entry.reopenedAt === null) ?? null;

export type HatchChange =
  | { kind: 'transfer'; value: Omit<HatchTransfer, 'createdAt' | 'updatedAt'> | null }
  | { kind: 'hatch'; editId?: string; value: Omit<HatchEvent, 'id' | 'createdAt' | 'updatedAt'> }
  | { kind: 'mortality'; editId?: string; value: Omit<HatchMortality, 'id' | 'createdAt' | 'updatedAt'> }
  | { kind: 'deleteHatch' | 'deleteMortality'; id: string }
  | { kind: 'close'; value: ClosureInput; expected: string; allowIncomplete: boolean }
  | { kind: 'reopen'; reason: string }
  | { kind: 'correctEnd'; actualEnd: string; reason: string };

/** Fin réelle à retenir pour une clôture : la date corrigée si elle existe. */
export const effectiveEnd = (closure: HatchClosure) => closure.endCorrection?.actualEnd ?? closure.actualEnd;

type Allocation = 'before' | 'inside' | 'outside' | 'unknown';

function allocation(entry: Discard, transfer: HatchTransfer, timing: HatchTiming, uncertain: ReadonlySet<Assessment | Discard>, full: boolean): Allocation {
  if (entry.occurredAt < timing.j0.padStart(10, '0') || entry.occurredAt > timing.today) return 'unknown';
  if (entry.hatchAllocation) return entry.hatchAllocation;
  if (uncertain.has(entry)) return 'unknown';
  if (entry.occurredAt < transfer.occurredAt) return 'before';
  if (entry.occurredAt === transfer.occurredAt) {
    return ['before_mirage1', 'mirage1', 'between_mirages', 'mirage2'].includes(entry.stage) ? 'before' : 'unknown';
  }
  return full || entry.stage === 'eclosoir' || entry.stage === 'eclosion' ? 'inside' : 'unknown';
}

function populations(data: Tracking, cycle: HatchCycle, timing: HatchTiming) {
  const { initialEggCount: initial } = data;
  const totalExcluded = sum(data.discards.map((entry) => entry.quantity));
  const transfer = cycle.transfer;
  if (!transfer || transfer.mode === 'same_equipment') {
    // Avec le même équipement, le bilan utilise la vague entière. Tout retrait
    // est compté une fois, indépendamment de la date de début d’éclosion.
    return { initial, totalExcluded, concerned: initial, availableAtTransfer: null, notTransferred: null,
      unexplained: null, inside: totalExcluded, outside: 0, before: 0, uncertain: 0, maxAtTransfer: null };
  }
  const concerned = transfer.count;
  const uncertainDates = uncertainTrackingDates(data, timing);
  let before = 0;
  let possiblyBefore = 0;
  for (const entry of data.discards) {
    const relation = allocation(entry, transfer, timing, uncertainDates, false);
    if (relation === 'before') before += entry.quantity;
    if (relation === 'unknown' && (uncertainDates.has(entry) || entry.occurredAt <= transfer.occurredAt || entry.occurredAt > timing.today)) possiblyBefore += entry.quantity;
  }
  const maxAtTransfer = initial === null ? null : initial - before;
  const availableAtTransfer = possiblyBefore ? null : maxAtTransfer;
  const full = availableAtTransfer !== null && availableAtTransfer === concerned;
  let inside = 0;
  let outside = 0;
  let uncertain = 0;
  for (const entry of data.discards) {
    const relation = allocation(entry, transfer, timing, uncertainDates, full);
    if (relation === 'inside') inside += entry.quantity;
    if (relation === 'outside') outside += entry.quantity;
    if (relation === 'unknown') uncertain += entry.quantity;
  }
  const notTransferred = availableAtTransfer === null || concerned === null ? null : availableAtTransfer - concerned;
  return { initial, totalExcluded, concerned, availableAtTransfer, notTransferred,
    unexplained: notTransferred === null ? null : notTransferred - outside, inside, outside, before, uncertain, maxAtTransfer };
}

function sum(values: number[]): number {
  const result = values.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(result)) throw new Error('Le total dépasse la capacité de calcul.');
  return result;
}

export function hatchSummary(data: Tracking, cycle: HatchCycle, timing: HatchTiming) {
  const population = populations(data, cycle, timing);
  const aliveAtHatch = sum(cycle.events.map((record) => record.alive));
  const deadAtHatch = sum(cycle.events.map((record) => record.dead));
  const laterDeaths = sum(cycle.mortalities.map((record) => record.count));
  const totalHatched = sum([aliveAtHatch, deadAtHatch]);
  const deaths = sum([deadAtHatch, laterDeaths]);
  const alive = aliveAtHatch - laterDeaths;
  const globalRemaining = population.initial === null ? null : population.initial - population.totalExcluded - totalHatched;
  const phaseLimit = population.concerned === null ? null : population.concerned - population.inside - totalHatched;
  const remaining = population.uncertain ? null : phaseLimit;
  const closure = activeClosure(cycle);
  const observed = cycle.events.length > 0 || !!closure?.zeroConfirmed;
  const state = closure ? 'closed' : (cycle.transfer || cycle.events.length) ? remaining === 0 && observed ? 'to_close' : 'hatching' : 'incubating';
  return { ...population, aliveAtHatch, deadAtHatch, laterDeaths, totalHatched, deaths, alive, globalRemaining, phaseLimit, remaining, closure, observed, state } as const;
}

function ratio(n: number | null, d: number | null) {
  return n === null || d === null || d <= 0 ? null : n / d;
}

export type IndicatorNature = 'definitive' | 'partial' | 'unknown';
export type IndicatorReason =
  | 'missing_initial' | 'missing_assessment' | 'population_unknown' | 'fertility_unknown' | 'production_open'
  | 'production_incomplete' | 'no_physical_transfer' | 'not_observed' | 'empty_population' | 'inconsistent' | 'unclassified'
  | 'historical_timing';
export type IndicatorPopulation = 'initial' | 'mirage1_available' | 'mirage2_available' | 'fertile_known' | 'transferred' | 'hatched';
/** Contrat d’un indicateur : M4 doit afficher la nature et la population de référence avec la valeur. */
export type Indicator = {
  numerator: number | null; denominator: number | null; value: number | null;
  nature: IndicatorNature; reason: IndicatorReason | null; population: IndicatorPopulation;
};

function indicator(population: IndicatorPopulation, numerator: number | null, denominator: number | null,
  nature: IndicatorNature, reason: IndicatorReason | null): Indicator {
  const value = nature === 'unknown' ? null : ratio(numerator, denominator);
  if (value === null) {
    return { numerator, denominator, value: null, nature: 'unknown',
      reason: reason ?? (denominator === 0 ? 'empty_population' : 'population_unknown'), population };
  }
  return { numerator, denominator, value, nature, reason, population };
}

/**
 * Ce que le Mirage 1 permet de savoir sur la fécondation de la vague entière.
 * La fécondation n’est connue que pour les œufs comptés fécondés et les retraits
 * « non fécondé confirmé ». Un retrait d’une autre catégorie, un œuf non classé ou
 * un œuf écarté avant le mirage laissent la population fécondée inconnue.
 */
export function fertilityKnowledge(data: Tracking, timing: HatchTiming) {
  const { mirage1 } = summarizeTracking(data, timing);
  const initial = data.initialEggCount;
  const fertile = mirage1.qualifying;
  const infertile = mirage1.confirmedInfertile;
  const reason: IndicatorReason | null = initial === null ? 'missing_initial' : fertile === null ? 'missing_assessment'
    : mirage1.available === null ? 'population_unknown' : null;
  const undetermined = reason || mirage1.unknownOverlap ? null : mirage1.available! - fertile! - infertile;
  const complete = undetermined === 0 && mirage1.available === initial;
  return {
    status: complete ? 'complete' as const : reason ? 'unknown' as const : 'incomplete' as const,
    reason: complete ? null : reason ?? 'fertility_unknown' as const,
    initial, availableAtMirage1: mirage1.available, fertile, infertile, undetermined,
    /** Œufs dont la fécondation est connue (fécondés + non fécondés confirmés). */
    known: fertile === null ? null : fertile + infertile,
  };
}

/**
 * Indicateurs de production d’une vague. La complétude du bilan de production
 * (clôture) et celle des observations biologiques (fécondation) sont distinctes.
 * Une valeur « partielle » est un taux observé sur une population encore ouverte.
 */
export function hatchIndicators(data: Tracking, cycle: HatchCycle, timing: HatchTiming) {
  const steps = summarizeTracking(data, timing);
  const result = hatchSummary(data, cycle, timing);
  const production = !result.closure ? 'open' as const : result.closure.completeness;
  const productionNature: IndicatorNature = production === 'complete' ? 'definitive' : 'partial';
  const productionReason = production === 'complete' ? null : production === 'open' ? 'production_open' as const : 'production_incomplete' as const;
  const inherited = hatchChronologyConflicts(cycle, data).length > 0;
  const known = fertilityKnowledge(data, timing);
  // Une date héritée contradictoire rend la population des mirages incertaine.
  const biology = inherited && known.status === 'complete' ? { ...known, status: 'incomplete' as const, reason: 'historical_timing' as const }
    : inherited && known.reason === 'fertility_unknown' ? { ...known, reason: 'historical_timing' as const } : known;
  const hatched = result.observed ? result.totalHatched : null;
  const alive = result.observed ? result.alive : null;
  const notObserved = hatched === null ? 'not_observed' as const : null;
  const outcome = (population: IndicatorPopulation, numerator: number | null, denominator: number | null) =>
    indicator(population, numerator, denominator, notObserved ? 'unknown' : productionNature, notObserved ?? productionReason);
  const mirage = (stage: 'mirage1' | 'mirage2', definitive: boolean) => {
    const row = steps[stage];
    const reason = row.qualifying === null ? 'missing_assessment' as const : row.available === null ? 'population_unknown' as const : null;
    const sure = definitive && !inherited;
    return indicator(stage === 'mirage1' ? 'mirage1_available' : 'mirage2_available', row.qualifying, row.available,
      reason ? 'unknown' : sure ? 'definitive' : 'partial',
      reason ?? (sure ? null : inherited ? 'historical_timing' : stage === 'mirage1' ? 'fertility_unknown' : 'unclassified'));
  };
  const physical = cycle.transfer?.mode === 'physical' ? cycle.transfer.count : null;
  let onFertile: Indicator;
  if (biology.status !== 'complete') {
    onFertile = indicator('fertile_known', hatched, null, 'unknown', biology.reason);
  } else if (hatched !== null && hatched > biology.fertile!) {
    onFertile = indicator('fertile_known', hatched, biology.fertile, 'unknown', 'inconsistent');
  } else {
    onFertile = outcome('fertile_known', hatched, biology.fertile);
  }
  return {
    production,
    biology,
    populations: {
      initial: result.initial, availableAtMirage1: steps.mirage1.available, fertilityKnown: biology.known,
      fertile: biology.status === 'complete' ? biology.fertile : null, transferred: physical, hatched, alive,
    },
    indicators: {
      // Définitif sur les œufs disponibles au Mirage 1 ; la vague entière exige aussi biology.status === 'complete'.
      fertility: mirage('mirage1', biology.undetermined === 0),
      development: mirage('mirage2', steps.mirage2.unclassified === 0),
      excluded: indicator('initial', result.totalExcluded, result.initial, productionNature, productionReason),
      hatchingOnInitial: outcome('initial', hatched, result.initial),
      hatchingOnTransferred: physical === null ? indicator('transferred', hatched, null, 'unknown', 'no_physical_transfer')
        : outcome('transferred', hatched, physical),
      hatchingOnFertile: onFertile,
      survivalAtClosure: outcome('hatched', alive, hatched),
      liveYield: outcome('initial', alive, result.initial),
    },
  };
}

/**
 * Quantités de la vague entière pour l’affichage. `notExcluded` est un total
 * historique (initiale − exclusions) : il comprend les œufs déjà éclos.
 */
export function eggBalance(data: Tracking, cycle: HatchCycle, timing: HatchTiming) {
  const result = hatchSummary(data, cycle, timing);
  const initial = result.initial;
  const notExcluded = initial === null ? null : initial - result.totalExcluded;
  const started = result.observed || !!result.closure;
  const pending = result.globalRemaining;
  const classified = result.closure?.nonHatched ? sum(result.closure.nonHatched.map((row) => row.count)) : null;
  return {
    initial, excluded: result.totalExcluded, notExcluded, started, hatched: result.observed ? result.totalHatched : null,
    /** Œufs ni éclos ni écartés (vague entière). */
    notHatchedNotExcluded: started ? pending : null,
    closed: !!result.closure,
    /** Œufs non éclos classés lors de la clôture active. */
    classifiedNonHatched: classified,
    /** Œufs restant à classer : tous les non éclos tant que la vague est ouverte, l’écart inexpliqué après clôture. */
    toClassify: !started || pending === null ? null : result.closure ? classified === null ? null : pending - classified : pending,
  };
}

function count(value: number, min: 0 | 1) {
  if (!Number.isSafeInteger(value) || value < min) throw new Error('Vérifiez les quantités. Elles doivent être des nombres entiers valides.');
}

function note(value: string | null, limit = HATCH_NOTE_LIMIT) {
  if (value !== null && (typeof value !== 'string' || value.length > limit)) throw new Error(`La note est limitée à ${limit} caractères.`);
}

function stamp(value: string) {
  const time = new Date(value);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== value) throw new Error('Un horodatage du suivi des éclosions est invalide.');
}

function actualDate(value: string, timing: HatchTiming) {
  if (!isTrackingDate(value) || value < timing.j0.padStart(10, '0') || value > timing.today) {
    throw new Error('La date réelle doit être comprise entre la mise en incubation et aujourd’hui.');
  }
}

function dated(entry: Dated, timing: HatchTiming) {
  actualDate(entry.occurredAt, timing);
  stamp(entry.createdAt);
  stamp(entry.updatedAt);
  if (entry.updatedAt < entry.createdAt) throw new Error('La modification ne peut pas précéder la création.');
  note(entry.note);
}

function identifiers(records: { id: string }[]) {
  const ids = new Set<string>();
  for (const record of records) {
    if (!/^[\w.:+-]{1,128}$/.test(record.id) || ids.has(record.id)) throw new Error('Un identifiant d’éclosion est invalide ou en double.');
    ids.add(record.id);
  }
}

function mortalityOrder(cycle: HatchCycle) {
  const days = new Map<string, { hatch: number; priorDeaths: number; confirmedDeaths: number }>();
  function day(date: string) {
    let entry = days.get(date);
    if (!entry) {
      entry = { hatch: 0, priorDeaths: 0, confirmedDeaths: 0 };
      days.set(date, entry);
    }
    return entry;
  }
  for (const event of cycle.events) day(event.occurredAt).hatch += event.alive;
  for (const event of cycle.mortalities) {
    day(event.occurredAt)[event.afterSameDayHatches ? 'confirmedDeaths' : 'priorDeaths'] += event.count;
  }
  let alive = 0;
  for (const [, entry] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    if (entry.priorDeaths > alive || entry.confirmedDeaths > alive - entry.priorDeaths + entry.hatch) {
      throw new Error('La mortalité dépasse les poussins déjà constatés vivants. Précisez l’ordre des constats du même jour si vous le connaissez.');
    }
    alive += entry.hatch - entry.priorDeaths - entry.confirmedDeaths;
  }
}

function classification(entries: NonHatched[] | null): number | null {
  if (entries === null) return null;
  const categories = new Set<NonHatchedCategory>();
  for (const entry of entries) {
    if (!Object.hasOwn(NON_HATCHED_CATEGORIES, entry.category) || categories.has(entry.category)) throw new Error('Une catégorie des œufs non éclos est invalide ou en double.');
    categories.add(entry.category);
    count(entry.count, 1);
    note(entry.note, CLASSIFICATION_NOTE_LIMIT);
    if (entry.category === 'other' && !entry.note?.trim()) throw new Error('Précisez la cause « Autre » pour ces œufs non éclos.');
  }
  return sum(entries.map((entry) => entry.count));
}

export function closureCompleteness(input: ClosureInput, data: Tracking, cycle: HatchCycle, timing: HatchTiming): 'complete' | 'incomplete' {
  actualDate(input.actualEnd, timing);
  note(input.note);
  if (input.zeroConfirmed && cycle.events.length) throw new Error('Des éclosions sont déjà enregistrées. Le résultat ne peut pas être zéro.');
  const uncertain = uncertainTrackingDates(data, timing);
  const dates = [
    ...(cycle.transfer ? [cycle.transfer.occurredAt] : []),
    ...cycle.events.map((entry) => entry.occurredAt), ...cycle.mortalities.map((entry) => entry.occurredAt),
    ...data.assessments.filter((entry) => !uncertain.has(entry)).map((entry) => entry.occurredAt),
    ...data.discards.filter((entry) => !uncertain.has(entry)).map((entry) => entry.occurredAt),
  ];
  if (dates.some((date) => date > input.actualEnd)) throw new Error('La fin réelle ne peut pas précéder un constat de la vague.');
  const nonHatched = classification(input.nonHatched);
  const result = hatchSummary(data, cycle, timing);
  if (nonHatched !== null && ((result.globalRemaining !== null && nonHatched > result.globalRemaining) ||
      (result.phaseLimit !== null && nonHatched > result.phaseLimit) ||
      (result.remaining !== null && nonHatched !== result.remaining))) {
    throw new Error('Le nombre d’œufs non éclos doit équilibrer le bilan. Les retraits déjà comptés restent dans les exclusions.');
  }
  const observed = input.zeroConfirmed || cycle.events.length > 0;
  return observed && nonHatched !== null && result.initial !== null && result.remaining !== null &&
    (cycle.transfer?.mode !== 'physical' || result.unexplained === 0) ? 'complete' : 'incomplete';
}

const SNAPSHOT_FIELDS = ['version', 'kind', 'replaces', 'initial', 'excluded', 'transferMode', 'transferred', 'hatched', 'alive', 'dead', 'nonHatched', 'completeness'] as const;

/** Bilan à figer lors d’une clôture, calculé sur le suivi précédant cette clôture. */
export function closureSnapshot(input: ClosureInput, data: Tracking, cycle: HatchCycle, timing: HatchTiming,
  completeness: 'complete' | 'incomplete'): ClosureSnapshot {
  const result = hatchSummary(data, cycle, timing);
  const observed = input.zeroConfirmed || cycle.events.length > 0;
  const previous = cycle.closures.at(-1);
  return {
    version: 1, kind: previous ? 'correction' : 'production', replaces: previous?.id ?? null,
    initial: result.initial, excluded: result.totalExcluded, transferMode: cycle.transfer?.mode ?? null, transferred: cycle.transfer?.count ?? null,
    hatched: observed ? result.totalHatched : null, alive: observed ? result.alive : null, dead: observed ? result.deaths : null,
    nonHatched: classification(input.nonHatched), completeness,
  };
}

function checkSnapshot(closure: HatchClosure, index: number, closures: HatchClosure[]) {
  const value = closure.snapshot;
  if (value === null) {
    if (closures.slice(0, index).some((entry) => entry.snapshot !== null)) throw new Error('Le bilan enregistré d’une clôture est manquant.');
    return;
  }
  const optional = (n: number | null) => n === null || (Number.isSafeInteger(n) && n >= 0);
  if (Object.keys(value).length !== SNAPSHOT_FIELDS.length || SNAPSHOT_FIELDS.some((key) => !Object.hasOwn(value, key)) ||
      value.version !== 1 || value.kind !== (index ? 'correction' : 'production') || value.replaces !== (closures[index - 1]?.id ?? null) ||
      value.completeness !== closure.completeness || !optional(value.excluded) || !optional(value.initial) ||
      ![null, 'physical', 'same_equipment'].includes(value.transferMode) || (value.transferMode === 'physical') !== (value.transferred !== null) ||
      ![value.transferred, value.hatched, value.alive, value.dead, value.nonHatched].every(optional) ||
      (value.hatched === null) !== (value.alive === null) || (value.hatched === null) !== (value.dead === null)) {
    throw new Error('Le bilan enregistré d’une clôture est invalide.');
  }
}

/**
 * Un mirage ou un retrait rattaché aux mirages ne peut pas avoir été réalisé
 * après les premières éclosions, même sans transfert renseigné. Une saisie tardive
 * reste possible : seule la date réelle compte. Le même jour, sans ordre déclaré,
 * l’incertitude est conservée. Les dates historiques M2 mises en doute sont préservées.
 */
const MIRAGE_DISCARD_STAGES = new Set(['before_mirage1', 'mirage1', 'between_mirages', 'mirage2']);

/** Date de la première éclosion enregistrée (données éventuellement non validées). */
export function firstHatchDate(events: unknown): string | null {
  if (!Array.isArray(events)) return null;
  let first: string | null = null;
  for (const entry of events) {
    const date = entry && typeof entry === 'object' ? (entry as { occurredAt?: unknown }).occurredAt : undefined;
    if (typeof date === 'string' && (first === null || date < first)) first = date;
  }
  return first;
}

/**
 * Mirage ou retrait rattaché aux mirages daté après la première éclosion.
 * M3 acceptait ces dates sans transfert renseigné : à la migration, à la lecture
 * d’une sauvegarde M3 ou à l’export d’un point de récupération, elles sont marquées
 * `legacyTiming` (mécanisme historique M2R) au lieu d’être refusées. Les dates,
 * quantités et identifiants ne changent pas.
 */
export function inheritedHatchConflict(entry: { occurredAt?: unknown; stage?: unknown }, firstHatch: string | null, discard: boolean) {
  return firstHatch !== null && typeof entry.occurredAt === 'string' && entry.occurredAt > firstHatch &&
    (!discard || MIRAGE_DISCARD_STAGES.has(entry.stage as string));
}

export function markInheritedHatchTiming<T extends { assessments: A[]; discards: D[] }, A extends object, D extends object>(records: T, events: unknown): T {
  const first = firstHatchDate(events);
  const mark = <E extends object>(list: E[], discard: boolean) => list.map((entry) =>
    inheritedHatchConflict(entry as { occurredAt?: unknown; stage?: unknown }, first, discard) ? { ...entry, legacyTiming: true } : entry);
  return first === null ? records : { ...records, assessments: mark(records.assessments, false), discards: mark(records.discards, true) };
}

/** Incohérences chronologiques héritées encore présentes, à signaler et à régulariser. */
export function hatchChronologyConflicts(cycle: HatchCycle, data: Tracking): (Assessment | Discard)[] {
  const first = firstHatchDate(cycle.events);
  return [
    ...data.assessments.filter((entry) => inheritedHatchConflict(entry, first, false)),
    ...data.discards.filter((entry) => inheritedHatchConflict(entry, first, true)),
  ];
}
function hatchChronology(cycle: HatchCycle, data: Tracking, timing: HatchTiming) {
  const firstHatch = cycle.events.reduce<string | null>((first, entry) => first === null || entry.occurredAt < first ? entry.occurredAt : first, null);
  if (firstHatch === null) return;
  const uncertain = uncertainTrackingDates(data, timing);
  const trusted = (entry: Assessment | Discard) => !entry.legacyTiming && !uncertain.has(entry) && entry.occurredAt > firstHatch;
  const mirage = data.assessments.find(trusted);
  if (mirage) {
    throw new Error(`Le ${ASSESSMENT_STAGES[mirage.stage]} daté du ${mirage.occurredAt.split('-').reverse().join('/')} ne peut pas suivre les premières éclosions. Corrigez la date réelle du mirage ou des éclosions.`);
  }
  if (data.discards.some((entry) => MIRAGE_DISCARD_STAGES.has(entry.stage) && trusted(entry))) {
    throw new Error('Un retrait rattaché aux mirages ne peut pas suivre les premières éclosions. Corrigez sa date ou son moment.');
  }
}

export function validateHatching(cycle: HatchCycle, data: Tracking, timing: HatchTiming) {
  const { transfer, events, mortalities, closures } = cycle;
  if (transfer) {
    dated(transfer, timing);
    if (transfer.mode === 'physical' && transfer.count !== null) count(transfer.count, 1);
    else if (transfer.mode !== 'same_equipment' || transfer.count !== null) throw new Error('Précisez le nombre transféré ou choisissez la mise en éclosoir sans transfert physique.');
    const uncertain = uncertainTrackingDates(data, timing);
    if (data.assessments.some((entry) => !uncertain.has(entry) && entry.occurredAt > transfer.occurredAt)) {
      throw new Error('La mise en éclosoir ne peut pas précéder un mirage déjà réalisé.');
    }
    if (transfer.mode === 'same_equipment' && data.discards.some((entry) => entry.hatchAllocation === 'outside')) {
      throw new Error('Sans transfert physique, aucun retrait ne peut concerner des œufs non transférés. Corrigez le groupe de ce retrait.');
    }
    if (transfer.mode === 'physical') for (const entry of data.discards) {
      if (!entry.hatchAllocation) continue;
      if ((entry.hatchAllocation === 'before' && entry.occurredAt > transfer.occurredAt) ||
          (entry.hatchAllocation !== 'before' && entry.occurredAt < transfer.occurredAt)) {
        throw new Error('Vérifiez le moment des retraits par rapport au transfert réel.');
      }
    }
  }
  identifiers(events);
  identifiers(mortalities);
  identifiers(closures);
  for (const event of events) {
    dated(event, timing);
    count(event.alive, 0);
    count(event.dead, 0);
    if (!event.alive && !event.dead) throw new Error('Renseignez au moins une nouvelle éclosion. Le zéro se confirme lors de la clôture.');
    if (event.minute !== null && (!Number.isInteger(event.minute) || event.minute < 0 || event.minute > 1439)) throw new Error('L’heure de l’éclosion est invalide.');
    if (transfer && (event.occurredAt < transfer.occurredAt ||
      (transfer.mode === 'physical' && event.occurredAt === transfer.occurredAt && !event.afterTransfer))) {
      throw new Error('Vérifiez que l’éclosion suit la mise en éclosoir. Si elle a eu lieu le même jour, confirmez l’ordre.');
    }
  }
  for (const event of mortalities) {
    dated(event, timing);
    count(event.count, 1);
  }
  hatchChronology(cycle, data, timing);
  const result = hatchSummary(data, cycle, timing);
  mortalityOrder(cycle);
  const outsideLimit = result.maxAtTransfer === null || transfer?.count == null ? null : result.maxAtTransfer - transfer.count;
  if ((outsideLimit !== null && outsideLimit < result.outside) ||
      (result.globalRemaining !== null && result.globalRemaining < 0) || (result.phaseLimit !== null && result.phaseLimit < 0)) {
    throw new Error('Le transfert, les retraits ou les éclosions dépassent la population disponible.');
  }

  let previous: HatchClosure | undefined;
  for (const [index, closure] of closures.entries()) {
    actualDate(closure.actualEnd, timing);
    stamp(closure.closedAt);
    note(closure.note);
    classification(closure.nonHatched);
    if (previous && (!previous.reopenedAt || previous.reopenedAt > closure.closedAt ||
        (previous.endCorrection && previous.endCorrection.correctedAt > closure.closedAt))) throw new Error('L’historique des réouvertures est incohérent.');
    checkSnapshot(closure, index, closures);
    if (closure.endCorrection) {
      const correction = closure.endCorrection;
      actualDate(correction.actualEnd, timing);
      stamp(correction.correctedAt);
      note(correction.reason);
      if (!closure.reopenedAt || correction.correctedAt < closure.reopenedAt || !correction.reason.trim()) {
        throw new Error('La correction de la fin réelle doit suivre la réouverture et être motivée.');
      }
    }
    if (closure.reopenedAt !== null) {
      stamp(closure.reopenedAt);
      note(closure.reopenNote);
      if (closure.reopenedAt < closure.closedAt || !closure.reopenNote?.trim()) throw new Error('La réouverture doit être datée et motivée.');
    } else {
      const before = { ...cycle, closures: closures.slice(0, index) };
      if (closure.reopenNote !== null || closure.completeness !== closureCompleteness(closure, data, before, timing) ||
          (closure.snapshot && JSON.stringify(SNAPSHOT_FIELDS.map((key) => closure.snapshot![key])) !==
            JSON.stringify(SNAPSHOT_FIELDS.map((key) => closureSnapshot(closure, data, before, timing, closure.completeness)[key])))) {
        throw new Error('La complétude du bilan clôturé est incohérente.');
      }
    }
    if (closure.completeness !== 'complete' && closure.completeness !== 'incomplete') throw new Error('L’état du bilan est invalide.');
    previous = closure;
  }
}

export function closureRevision(cycle: HatchCycle, data: Tracking): string {
  return JSON.stringify([cycle, data.initialEggCount, data.assessments, data.discards]);
}

export function applyHatchChange(cycle: HatchCycle, data: Tracking, change: HatchChange, id: string, now: string, timing: HatchTiming): HatchCycle {
  const closure = activeClosure(cycle);
  if (closure && change.kind !== 'reopen') throw new Error('Rouvrez l’incubation avant de modifier le bilan clôturé.');
  const previous = cycle.closures.at(-1);
  // Les décès après la fin réelle relèvent de l’élevage (futur module M5), pas de l’incubation.
  if (change.kind === 'mortality' && previous?.reopenedAt && change.value.occurredAt > effectiveEnd(previous)) {
    throw new Error('Les décès postérieurs à la fin réelle précédente ne font pas partie de cette incubation. Si cette date était erronée, corrigez d’abord la fin réelle.');
  }
  function replace<T extends Dated & { id: string }>(entries: T[], target: string | undefined, fields: Omit<T, 'id' | 'createdAt' | 'updatedAt'>) {
    const prior = entries.find((entry) => entry.id === (target ?? id));
    if (target && !prior) throw new Error('Cette entrée n’existe plus.');
    if (!target && prior) throw new Error('Cette entrée a déjà été enregistrée.');
    const next = { ...fields, id: target ?? id, createdAt: prior?.createdAt ?? now, updatedAt: now } as T;
    return prior ? entries.map((entry) => entry.id === prior.id ? next : entry) : [...entries, next];
  }
  function remove<T extends { id: string }>(entries: T[], target: string) {
    if (!entries.some((entry) => entry.id === target)) throw new Error('Cette entrée n’existe plus.');
    return entries.filter((entry) => entry.id !== target);
  }
  let next: HatchCycle;
  switch (change.kind) {
    case 'transfer':
      next = { ...cycle, transfer: change.value ? { ...change.value, createdAt: cycle.transfer?.createdAt ?? now, updatedAt: now } : null };
      break;
    case 'hatch': next = { ...cycle, events: replace(cycle.events, change.editId, change.value) }; break;
    case 'mortality': next = { ...cycle, mortalities: replace(cycle.mortalities, change.editId, change.value) }; break;
    case 'deleteHatch': next = { ...cycle, events: remove(cycle.events, change.id) }; break;
    case 'deleteMortality': next = { ...cycle, mortalities: remove(cycle.mortalities, change.id) }; break;
    case 'reopen':
      if (!closure) throw new Error('Cette incubation est déjà ouverte.');
      next = { ...cycle, closures: cycle.closures.map((entry) => entry.id === closure.id ? { ...entry, reopenedAt: now, reopenNote: change.reason } : entry) };
      break;
    case 'close': {
      if (change.expected !== closureRevision(cycle, data)) throw new Error('Le suivi a changé. Vérifiez le nouveau bilan avant de confirmer.');
      const completeness = closureCompleteness(change.value, data, cycle, timing);
      if (completeness === 'incomplete' && !change.allowIncomplete) throw new Error('Confirmez explicitement la clôture du bilan incomplet.');
      const snapshot = closureSnapshot(change.value, data, cycle, timing, completeness);
      next = { ...cycle, closures: [...cycle.closures, {
        ...change.value, id, closedAt: now, reopenedAt: null, reopenNote: null, completeness, snapshot, endCorrection: null,
      }] };
      break;
    }
    case 'correctEnd': {
      if (!previous?.reopenedAt) throw new Error('Aucune fin réelle précédente à corriger.');
      if (!change.reason.trim()) throw new Error('Indiquez pourquoi la fin réelle précédente était erronée.');
      actualDate(change.actualEnd, timing);
      if (change.actualEnd === effectiveEnd(previous)) throw new Error('Choisissez une date différente de la fin réelle retenue.');
      // Aucun constat n’est déplacé implicitement d’une période à l’autre.
      if ([...cycle.events, ...cycle.mortalities].some((entry) => entry.occurredAt > change.actualEnd)) {
        throw new Error('Des éclosions ou des décès sont enregistrés après cette date. Corrigez-les d’abord : ils ne sont jamais déplacés automatiquement.');
      }
      const endCorrection = { actualEnd: change.actualEnd, reason: change.reason, correctedAt: now };
      next = { ...cycle, closures: cycle.closures.map((entry) => entry.id === previous.id ? { ...entry, endCorrection } : entry) };
      break;
    }
  }
  validateHatching(next, data, timing);
  return next;
}
