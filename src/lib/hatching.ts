import { isTrackingDate, summarizeTracking, uncertainTrackingDates, type Assessment, type Discard, type Tracking } from './tracking';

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
export type HatchClosure = ClosureInput & {
  id: string; closedAt: string; reopenedAt: string | null; reopenNote: string | null; completeness: 'complete' | 'incomplete';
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
  | { kind: 'reopen'; reason: string };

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

export function hatchIndicators(data: Tracking, cycle: HatchCycle, timing: HatchTiming) {
  const steps = summarizeTracking(data, timing);
  const result = hatchSummary(data, cycle, timing);
  const complete = result.closure?.completeness === 'complete';
  // Le résultat du premier mirage représente toute la vague uniquement
  // si sa population connue est identique à la quantité initiale.
  const comparableFertile = complete && steps.mirage1.available === result.initial &&
    steps.mirage1.qualifying !== null && result.totalHatched <= steps.mirage1.qualifying;
  return {
    fertility: ratio(steps.mirage1.qualifying, steps.mirage1.available),
    development: ratio(steps.mirage2.qualifying, steps.mirage2.available),
    excluded: ratio(result.totalExcluded, result.initial),
    hatchingOnInitial: complete ? ratio(result.totalHatched, result.initial) : null,
    hatchingOnTransferred: complete && cycle.transfer?.mode === 'physical' ? ratio(result.totalHatched, cycle.transfer.count) : null,
    hatchingOnFertile: comparableFertile ? ratio(result.totalHatched, steps.mirage1.qualifying) : null,
    survivalAtClosure: complete ? ratio(result.alive, result.totalHatched) : null,
    liveYield: complete ? ratio(result.alive, result.initial) : null,
    completeness: result.closure?.completeness ?? null,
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
  const result = hatchSummary(data, cycle, timing);
  mortalityOrder(cycle);
  const outsideLimit = result.maxAtTransfer === null || transfer?.count == null ? null : result.maxAtTransfer - transfer.count;
  if ((outsideLimit !== null && outsideLimit < result.outside) ||
      (result.globalRemaining !== null && result.globalRemaining < 0) || (result.phaseLimit !== null && result.phaseLimit < 0)) {
    throw new Error('Le transfert, les retraits ou les éclosions dépassent la population disponible.');
  }

  let previous: HatchClosure | undefined;
  for (const closure of closures) {
    actualDate(closure.actualEnd, timing);
    stamp(closure.closedAt);
    note(closure.note);
    classification(closure.nonHatched);
    if (previous && (!previous.reopenedAt || previous.reopenedAt > closure.closedAt)) throw new Error('L’historique des réouvertures est incohérent.');
    if (closure.reopenedAt !== null) {
      stamp(closure.reopenedAt);
      note(closure.reopenNote);
      if (closure.reopenedAt < closure.closedAt || !closure.reopenNote?.trim()) throw new Error('La réouverture doit être datée et motivée.');
    } else {
      if (closure.reopenNote !== null || closure.completeness !== closureCompleteness(closure, data, cycle, timing)) {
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
  if (change.kind === 'mortality' && previous?.reopenedAt && change.value.occurredAt > previous.actualEnd) {
    throw new Error('Les décès postérieurs à la fin réelle précédente ne font pas partie de cette incubation.');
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
      next = { ...cycle, closures: [...cycle.closures, { ...change.value, id, closedAt: now, reopenedAt: null, reopenNote: null, completeness }] };
      break;
    }
  }
  validateHatching(next, data, timing);
  return next;
}
