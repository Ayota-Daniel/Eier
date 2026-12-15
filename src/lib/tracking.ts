import { dayFromDate, dayKey } from './stages';

export const ASSESSMENT_STAGES = { mirage1: 'Mirage 1', mirage2: 'Mirage 2' } as const;
export const DISCARD_STAGES = {
  before_mirage1: 'Avant le Mirage 1', mirage1: 'Au Mirage 1', between_mirages: 'Entre les deux mirages',
  mirage2: 'Au Mirage 2', after_mirage2: 'Après le Mirage 2', eclosoir: 'Mise en éclosoir',
  eclosion: 'Éclosion', other: 'Autre moment',
} as const;
export const DISCARD_CATEGORIES = {
  unfertilized_confirmed: 'Non fécondé confirmé', clear_undetermined: 'Œuf clair / fécondation indéterminée',
  unfertilized: 'Non fécondé / œuf clair (ancien, indéterminé)', embryonic_death: 'Développement arrêté / embryon mort',
  poor_development: 'Croissance insuffisante', damaged: 'Œuf fêlé ou endommagé',
  contaminated: 'Contamination / fuite', other: 'Autre',
} as const;
export type AssessmentStage = keyof typeof ASSESSMENT_STAGES;
export type DiscardStage = keyof typeof DISCARD_STAGES;
export type DiscardCategory = keyof typeof DISCARD_CATEGORIES;
export const HATCH_ALLOCATIONS = { before: 'Avant le transfert', inside: 'Parmi les œufs transférés', outside: 'Parmi les œufs non transférés' } as const;
export type HatchAllocation = keyof typeof HATCH_ALLOCATIONS;

type Recorded = { id: string; occurredAt: string; createdAt: string; updatedAt: string };
type TimedRecord = Recorded & { legacyTiming?: true };
export type Assessment = TimedRecord & { stage: AssessmentStage; qualifyingCount: number; note: string | null };
export type Discard = TimedRecord & {
  stage: DiscardStage; category: DiscardCategory; quantity: number; note: string | null; qualifiedDiscardCount: number | null;
  hatchAllocation?: HatchAllocation;
};
export type Observation = Recorded & { stage: DiscardStage | null; content: string };
export type TrackingRecords = { assessments: Assessment[]; discards: Discard[]; observations: Observation[] };
export type Tracking = TrackingRecords & { initialEggCount: number | null };
export type WaveRecords = TrackingRecords & { waveId: string };

export const NOTE_LIMIT = 2000;
export const OBSERVATION_LIMIT = 4000;

export function emptyTracking(initialEggCount: number | null = null): Tracking {
  return { initialEggCount, assessments: [], discards: [], observations: [] };
}

export function parseEggCount(raw: string, minimum: 0 | 1): number {
  const count = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isSafeInteger(count) || count < minimum) {
    throw new Error(minimum === 0 ? 'Saisissez un nombre entier positif ou nul.' : 'Saisissez un nombre entier strictement positif.');
  }
  return count;
}

type Timing = { j0: string; today: string };
type Relation = 'before' | 'during' | 'after' | 'unknown';
const stageOrders: Record<Exclude<DiscardStage, 'other'>, number> = {
  before_mirage1: 0, mirage1: 1, between_mirages: 2, mirage2: 3, after_mirage2: 4, eclosoir: 5, eclosion: 6,
};
const stages = Object.keys(ASSESSMENT_STAGES) as AssessmentStage[];

export function trackingToday(now = new Date()): string {
  return dayKey(dayFromDate(now)).padStart(10, '0');
}

function chronology(data: Tracking, timing?: Timing) {
  const first = data.assessments.find((entry) => entry.stage === 'mirage1');
  const second = data.assessments.find((entry) => entry.stage === 'mirage2');
  const issues: { message: string; entries: TimedRecord[] }[] = [];
  const uncertain = new Set<Assessment | Discard>();
  const j0 = timing?.j0.padStart(10, '0');
  function recordIssue(message: string, entries: TimedRecord[], untrusted: (Assessment | Discard)[]) {
    issues.push({ message, entries });
    untrusted.forEach((entry) => uncertain.add(entry));
  }
  if (timing && j0) for (const entry of [...data.assessments, ...data.discards]) {
    if (entry.occurredAt < j0 || entry.occurredAt > timing.today) {
      const label = 'qualifyingCount' in entry ? ASSESSMENT_STAGES[entry.stage] : 'Exclusion';
      recordIssue(entry.occurredAt < j0 ? `${label} : la date réelle précède la mise en incubation.` :
        `${label} : la date réelle ne peut pas être dans le futur.`, [entry], [entry]);
    }
  }
  if (first && second && !uncertain.has(first) && !uncertain.has(second) && second.occurredAt < first.occurredAt) {
    recordIssue('Le Mirage 2 ne peut pas avoir eu lieu avant le Mirage 1.', [first, second], [first, second]);
  }
  for (const entry of data.discards) {
    if (entry.stage === 'other' || uncertain.has(entry)) continue;
    for (const assessment of [first, second]) {
      if (!assessment || uncertain.has(assessment)) continue;
      const order = stageOrders[entry.stage] - stageOrders[assessment.stage];
      if ((order < 0 && entry.occurredAt > assessment.occurredAt) || (order > 0 && entry.occurredAt < assessment.occurredAt) ||
          (order === 0 && entry.occurredAt !== assessment.occurredAt)) {
        recordIssue(`Le moment de l’exclusion du ${entry.occurredAt} contredit la date réelle du ${ASSESSMENT_STAGES[assessment.stage]}.`,
          [entry, assessment], [entry]);
      }
    }
  }
  return { first, second, issues, uncertain };
}

function classify(entry: Discard, stage: AssessmentStage, dates: ReturnType<typeof chronology>): Relation {
  if (dates.uncertain.has(entry)) return 'unknown';
  if (entry.stage !== 'other') {
    const order = stageOrders[entry.stage] - stageOrders[stage];
    return order < 0 ? 'before' : order > 0 ? 'after' : 'during';
  }
  const actual = stage === 'mirage1' ? dates.first : dates.second;
  if (actual && !dates.uncertain.has(actual)) {
    return entry.occurredAt < actual.occurredAt ? 'before' : entry.occurredAt > actual.occurredAt ? 'after' : 'unknown';
  }
  if (stage === 'mirage1' && dates.second && !dates.uncertain.has(dates.second) && entry.occurredAt > dates.second.occurredAt) return 'after';
  if (stage === 'mirage2' && dates.first && !dates.uncertain.has(dates.first) && entry.occurredAt < dates.first.occurredAt) return 'before';
  return 'unknown';
}

export function uncertainTrackingDates(data: Tracking, timing: Timing): ReadonlySet<Assessment | Discard> {
  return chronology(data, timing).uncertain;
}

function summarize(data: Tracking, dates: ReturnType<typeof chronology>) {
  const { initialEggCount, assessments, discards } = data;
  const totalDiscarded = discards.reduce((total, entry) => total + entry.quantity, 0);
  function assessment(stage: AssessmentStage) {
    const record = assessments.find((entry) => entry.stage === stage);
    const qualifying = record?.qualifyingCount ?? null;
    let timingUncertain = !!record && dates.uncertain.has(record);
    let excludedBefore = 0;
    let historicalOtherBefore = 0;
    let excluded = 0;
    let qualifiedExcluded = 0;
    let unknownOverlap = 0;
    // Seuls les « non fécondés confirmés » ont une fécondation connue parmi les retraits.
    let confirmedInfertile = 0;
    for (const entry of discards) {
      const relation = classify(entry, stage, dates);
      if (relation === 'unknown') timingUncertain = true;
      if (relation === 'before') {
        excludedBefore += entry.quantity;
        if (record?.legacyTiming && entry.legacyTiming && entry.stage === 'other') historicalOtherBefore += entry.quantity;
      }
      if (relation !== 'during') continue;
      excluded += entry.quantity;
      if (entry.category === 'unfertilized_confirmed') {
        confirmedInfertile += entry.quantity;
        continue;
      }
      if (entry.qualifiedDiscardCount === null) unknownOverlap += entry.quantity;
      else qualifiedExcluded += entry.qualifiedDiscardCount;
    }
    let maxAvailable = initialEggCount === null ? null : initialEggCount - excludedBefore;
    let historicalStockConflict = 0;
    if (maxAvailable !== null && qualifying !== null && historicalOtherBefore) {
      const maxOverlap = Math.min(qualifying, qualifiedExcluded + unknownOverlap);
      historicalStockConflict = Math.max(0, qualifying - (maxAvailable - (excluded - maxOverlap)));
      if (historicalStockConflict) {
        timingUncertain = true;
        maxAvailable += historicalOtherBefore;
      }
    }
    const available = timingUncertain ? null : maxAvailable;
    const unclassified = available === null || qualifying === null || unknownOverlap ? null : available - qualifying - (excluded - qualifiedExcluded);
    return {
      available, qualifying, excluded, unclassified, timingUncertain, qualifiedExcluded, unknownOverlap, maxAvailable, historicalStockConflict,
      confirmedInfertile,
    };
  }
  return {
    totalDiscarded, remaining: initialEggCount === null ? null : initialEggCount - totalDiscarded,
    historicalTimingIssue: dates.issues.length > 0,
    mirage1: assessment('mirage1'), mirage2: assessment('mirage2'),
  };
}

export function summarizeTracking(data: Tracking, timing?: Timing) {
  return summarize(data, chronology(data, timing));
}

function checkCount(value: number, min: 0 | 1, label: string) {
  if (!Number.isSafeInteger(value) || value < min) throw new Error(`${label} doit être un nombre entier ${min ? 'strictement positif' : 'positif ou nul'}.`);
}

export function isTrackingDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const time = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === value;
}

function isTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value;
}

function checkRecords(records: Recorded[], civilDay: boolean) {
  const ids = new Set<string>();
  for (const record of records) {
    if (!/^[\w.:+-]{1,128}$/.test(record.id) || ids.has(record.id)) throw new Error('Un identifiant de suivi est invalide ou en double.');
    ids.add(record.id);
    if (!(civilDay ? isTrackingDate(record.occurredAt) : isTimestamp(record.occurredAt)) ||
        !isTimestamp(record.createdAt) || !isTimestamp(record.updatedAt) || record.updatedAt < record.createdAt) {
      throw new Error('Une date du suivi est invalide.');
    }
  }
}

function checkNote(note: string | null) {
  if (note !== null && note.length > NOTE_LIMIT) throw new Error(`L’observation doit faire au plus ${NOTE_LIMIT} caractères.`);
}

export function validateTracking(data: Tracking, timing?: Timing): void {
  if (data.initialEggCount !== null) checkCount(data.initialEggCount, 1, 'La quantité initiale');
  checkRecords(data.assessments, true);
  checkRecords(data.discards, true);
  checkRecords(data.observations, false);
  const reported = new Set<AssessmentStage>();
  for (const item of data.assessments) {
    if (!Object.hasOwn(ASSESSMENT_STAGES, item.stage) || reported.has(item.stage)) throw new Error('Un mirage est invalide ou en double.');
    reported.add(item.stage);
    checkCount(item.qualifyingCount, 0, 'Le résultat du mirage');
    checkNote(item.note);
  }
  for (const item of data.discards) {
    if (!Object.hasOwn(DISCARD_STAGES, item.stage) || !Object.hasOwn(DISCARD_CATEGORIES, item.category)) {
      throw new Error('Choisissez un moment et une catégorie d’exclusion.');
    }
    checkCount(item.quantity, 1, 'La quantité écartée');
    checkNote(item.note);
    if (item.hatchAllocation !== undefined && !Object.hasOwn(HATCH_ALLOCATIONS, item.hatchAllocation)) throw new Error('Choisissez un groupe valide par rapport au transfert.');
    if (item.category === 'other' && !item.note?.trim()) throw new Error('Précisez le motif de cette exclusion.');
    if (item.qualifiedDiscardCount !== null) {
      checkCount(item.qualifiedDiscardCount, 0, 'Le nombre d’œufs comptés et écartés');
      if (!Object.hasOwn(ASSESSMENT_STAGES, item.stage) || item.qualifiedDiscardCount > item.quantity ||
          (item.category === 'unfertilized_confirmed' && item.qualifiedDiscardCount !== 0)) {
        throw new Error('Le nombre compté dans le mirage doit correspondre aux œufs écartés à cette étape.');
      }
    }
  }
  for (const item of data.observations) {
    if (item.stage !== null && !Object.hasOwn(DISCARD_STAGES, item.stage)) throw new Error('Le moment de l’observation est invalide.');
    if (!item.content.trim() || item.content.length > OBSERVATION_LIMIT) throw new Error(`Saisissez une observation de 1 à ${OBSERVATION_LIMIT} caractères.`);
  }

  const dates = chronology(data, timing);
  const issue = dates.issues.find(({ entries }) => entries.some((entry) => !entry.legacyTiming));
  if (issue) throw new Error(issue.message);
  const summary = summarize(data, dates);
  if (!Number.isSafeInteger(summary.totalDiscarded) || (summary.remaining !== null && summary.remaining < 0)) {
    throw new Error('Le total des œufs écartés dépasse la quantité initiale ou la capacité de calcul. Vérifiez les exclusions.');
  }
  for (const stage of stages) {
    const { qualifying, maxAvailable, excluded, qualifiedExcluded, unknownOverlap } = summary[stage];
    const maxOverlap = qualifying === null ? excluded : Math.min(qualifying, qualifiedExcluded + unknownOverlap);
    if (qualifiedExcluded > maxOverlap || (maxAvailable !== null && (qualifying ?? 0) > maxAvailable - (excluded - maxOverlap))) {
      throw new Error(`${ASSESSMENT_STAGES[stage]} est incohérent avec le nombre d’œufs disponibles. Corrigez le résultat ou les exclusions de cette étape ou d’une étape précédente.`);
    }
  }
}

type EntryInput<T extends Recorded> = Omit<T, 'id' | 'createdAt' | 'updatedAt' | 'legacyTiming'>;
export type TrackingChange =
  | { kind: 'quantity'; count: number | null }
  | { kind: 'assessment'; value: EntryInput<Assessment> }
  | { kind: 'discard'; id?: string; value: EntryInput<Discard> }
  | { kind: 'observation'; id?: string; value: EntryInput<Observation> }
  | { kind: 'deleteDiscard' | 'deleteObservation'; id: string };

export function applyTrackingChange(data: Tracking, change: TrackingChange, id: string, now: string, timing: Timing): Tracking {
  function replace<T extends TimedRecord & { stage: DiscardStage | null }>(list: T[], target: string | undefined, fields: EntryInput<T>): T[] {
    const previous = list.find((value) => value.id === target);
    if (target && !previous) throw new Error('Cette entrée n’existe plus. Rouvrez le suivi de la vague.');
    const sameTiming = previous?.occurredAt === fields.occurredAt && previous.stage === fields.stage;
    const saved = { ...fields, id: previous?.id ?? id, createdAt: previous?.createdAt ?? now, updatedAt: now,
      ...(previous?.legacyTiming && sameTiming ? { legacyTiming: true } : {}),
    } as T;
    return previous ? list.map((value) => value.id === previous.id ? saved : value) : [...list, saved];
  }
  function remove<T extends Recorded>(list: T[], target: string): T[] {
    if (!list.some((item) => item.id === target)) throw new Error('Cette entrée n’existe plus.');
    return list.filter((item) => item.id !== target);
  }
  let next: Tracking;
  switch (change.kind) {
    case 'quantity': next = { ...data, initialEggCount: change.count }; break;
    case 'assessment': next = { ...data, assessments: replace(data.assessments, data.assessments.find((a) => a.stage === change.value.stage)?.id, change.value) }; break;
    case 'discard': next = { ...data, discards: replace(data.discards, change.id, change.value) }; break;
    case 'observation': next = { ...data, observations: replace(data.observations, change.id, change.value) }; break;
    case 'deleteDiscard': next = { ...data, discards: remove(data.discards, change.id) }; break;
    case 'deleteObservation': next = { ...data, observations: remove(data.observations, change.id) }; break;
  }
  validateTracking(next, timing);
  const after = summarizeTracking(next, timing);
  if (stages.some((stage) => after[stage].historicalStockConflict > 0)) {
    const before = summarizeTracking(data, timing);
    if (stages.some((stage) => after[stage].historicalStockConflict > before[stage].historicalStockConflict)) {
      throw new Error('Ce changement rend un résultat incompatible avec une exclusion antérieure. Vérifiez le moment des exclusions.');
    }
  }
  return next;
}
