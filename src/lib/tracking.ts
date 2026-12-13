export const ASSESSMENT_STAGES = { mirage1: 'Mirage 1', mirage2: 'Mirage 2' } as const;
export const DISCARD_STAGES = {
  before_mirage1: 'Avant le Mirage 1', mirage1: 'Au Mirage 1', between_mirages: 'Entre les deux mirages',
  mirage2: 'Au Mirage 2', after_mirage2: 'Après le Mirage 2', eclosoir: 'Mise en éclosoir',
  eclosion: 'Éclosion', other: 'Autre moment',
} as const;
export const DISCARD_CATEGORIES = {
  unfertilized: 'Non fécondé / œuf clair', embryonic_death: 'Développement arrêté / embryon mort',
  poor_development: 'Croissance insuffisante', damaged: 'Œuf fêlé ou endommagé',
  contaminated: 'Contamination / fuite', other: 'Autre',
} as const;
export type AssessmentStage = keyof typeof ASSESSMENT_STAGES;
export type DiscardStage = keyof typeof DISCARD_STAGES;
export type DiscardCategory = keyof typeof DISCARD_CATEGORIES;

type Recorded = { id: string; occurredAt: string; createdAt: string; updatedAt: string };
export type Assessment = Recorded & { stage: AssessmentStage; qualifyingCount: number; note: string | null };
export type Discard = Recorded & { stage: DiscardStage; category: DiscardCategory; quantity: number; note: string | null };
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

export function summarizeTracking(data: Tracking) {
  const { initialEggCount, assessments, discards } = data;
  const totalDiscarded = discards.reduce((total, entry) => total + entry.quantity, 0);
  const discardedAt = (stage: DiscardStage) => discards.reduce((sum, entry) => sum + (entry.stage === stage ? entry.quantity : 0), 0);
  const beforeFirst = discardedAt('before_mirage1');
  const first = discardedAt('mirage1');
  function assessment(stage: AssessmentStage, excludedBefore: number) {
    const qualifying = assessments.find((record) => record.stage === stage)?.qualifyingCount ?? null;
    const available = initialEggCount === null ? null : initialEggCount - excludedBefore;
    const excluded = discardedAt(stage);
    const unclassified = available === null || qualifying === null ? null : available - qualifying - excluded;
    return { available, qualifying, excluded, unclassified };
  }
  return {
    totalDiscarded, remaining: initialEggCount === null ? null : initialEggCount - totalDiscarded,
    mirage1: assessment('mirage1', beforeFirst),
    mirage2: assessment('mirage2', beforeFirst + first + discardedAt('between_mirages')),
  };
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

export function validateTracking(data: Tracking): void {
  if (data.initialEggCount !== null) checkCount(data.initialEggCount, 1, 'La quantité initiale');
  checkRecords(data.assessments, true);
  checkRecords(data.discards, true);
  checkRecords(data.observations, false);
  const stages = new Set<AssessmentStage>();
  for (const item of data.assessments) {
    if (!Object.hasOwn(ASSESSMENT_STAGES, item.stage) || stages.has(item.stage)) throw new Error('Un mirage est invalide ou en double.');
    stages.add(item.stage);
    checkCount(item.qualifyingCount, 0, 'Le résultat du mirage');
    checkNote(item.note);
  }
  for (const item of data.discards) {
    if (!Object.hasOwn(DISCARD_STAGES, item.stage) || !Object.hasOwn(DISCARD_CATEGORIES, item.category)) {
      throw new Error('Choisissez un moment et une catégorie d’exclusion.');
    }
    checkCount(item.quantity, 1, 'La quantité écartée');
    checkNote(item.note);
    if (item.category === 'other' && !item.note?.trim()) throw new Error('Précisez le motif de cette exclusion.');
  }
  for (const item of data.observations) {
    if (item.stage !== null && !Object.hasOwn(DISCARD_STAGES, item.stage)) throw new Error('Le moment de l’observation est invalide.');
    if (!item.content.trim() || item.content.length > OBSERVATION_LIMIT) throw new Error(`Saisissez une observation de 1 à ${OBSERVATION_LIMIT} caractères.`);
  }

  const summary = summarizeTracking(data);
  if (!Number.isSafeInteger(summary.totalDiscarded) || (summary.remaining !== null && summary.remaining < 0)) {
    throw new Error('Le total des œufs écartés dépasse la quantité initiale ou la capacité de calcul. Vérifiez les exclusions.');
  }
  for (const stage of Object.keys(ASSESSMENT_STAGES) as AssessmentStage[]) {
    const { qualifying, available, excluded } = summary[stage];
    if (available !== null && (qualifying ?? 0) > available - excluded) {
      throw new Error(`${ASSESSMENT_STAGES[stage]} est incohérent avec le nombre d’œufs disponibles. Corrigez le résultat ou les exclusions de cette étape ou d’une étape précédente.`);
    }
  }
}

type EntryInput<T extends Recorded> = Omit<T, 'id' | 'createdAt' | 'updatedAt'>;
export type TrackingChange =
  | { kind: 'quantity'; count: number | null }
  | { kind: 'assessment'; value: EntryInput<Assessment> }
  | { kind: 'discard'; id?: string; value: EntryInput<Discard> }
  | { kind: 'observation'; id?: string; value: EntryInput<Observation> }
  | { kind: 'deleteDiscard' | 'deleteObservation'; id: string };

export function applyTrackingChange(data: Tracking, change: TrackingChange, id: string, now: string): Tracking {
  function replace<T extends Recorded>(list: T[], target: string | undefined, fields: EntryInput<T>): T[] {
    const previous = list.find((value) => value.id === target);
    if (target && !previous) throw new Error('Cette entrée n’existe plus. Rouvrez le suivi de la vague.');
    const saved = { ...fields, id: previous?.id ?? id, createdAt: previous?.createdAt ?? now, updatedAt: now } as T;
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
  validateTracking(next);
  return next;
}
