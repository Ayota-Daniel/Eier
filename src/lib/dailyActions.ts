/**
 * Actions quotidiennes (M4UX). Couche métier pure, sans stockage propre : les tâches sont
 * recalculées à partir des vagues, du suivi et des éclosions déjà enregistrés (SQLite),
 * en réutilisant le calendrier de chaque vague, ses fenêtres et les contrats métier
 * existants (hatchSummary, activeClosure, hatchChronologyConflicts). Une tâche disparaît
 * uniquement quand l’opération réelle est enregistrée ; une date passée ne vaut jamais
 * résultat. Aucun accès réseau, agenda ou notification.
 */
import { activeClosure, emptyHatching, firstHatchDate, hatchChronologyConflicts, hatchSummary, type HatchCycle } from './hatching';
import type { ProductionData } from './analytics';
import { speciesForWave, type StageKey } from './species';
import { addDays, dayKey, type Day } from './stages';
import type { Wave } from './storage';
import { summarizeTracking, trackingToday, type Tracking } from './tracking';

/**
 * État d’une étape du calendrier d’une vague :
 * - upcoming : à venir ;
 * - today : premier jour (ou jour unique) de la fenêtre prévue, aujourd’hui ;
 * - window : dans sa fenêtre prévue, après le premier jour ;
 * - overdue : fenêtre dépassée sans résultat, l’opération reste possible ;
 * - recorded : résultat réel enregistré ;
 * - in_progress : éclosions commencées, non clôturées ;
 * - missed : l’opération ne peut plus être réalisée physiquement (étape suivante engagée) :
 *   seul un résultat historique peut encore être saisi ;
 * - closed : vague clôturée sans résultat pour cette étape.
 */
export type StepStatus = 'upcoming' | 'today' | 'window' | 'overdue' | 'recorded' | 'in_progress' | 'missed' | 'closed';
export type WaveSection = 'summary' | 'incubation' | 'hatching' | 'history';
export type ActionFocus = 'mirage1' | 'mirage2' | 'transfer' | 'hatch' | 'close' | 'chronology';
export type ActionKind =
  | 'mirage1' | 'mirage2' | 'transfer' | 'hatch' | 'close'
  | 'missing_mirage1' | 'missing_mirage2' | 'missing_transfer' | 'chronology';

export type WaveStep = { key: StageKey; from: string; to: string; status: StepStatus };

export type DailyAction = {
  /** Identifiant stable : vague + étape. Deux vagues identiques ne sont jamais fusionnées. */
  id: string;
  waveId: string;
  speciesId: string;
  j0: string;
  kind: ActionKind;
  step: StageKey | null;
  /** Section de l’accueil : à vérifier (retard, historique) ou aujourd’hui. */
  section: 'attention' | 'today';
  /** urgent : opération en retard encore possible ; info : vérification historique ; normal : à faire. */
  tone: 'urgent' | 'info' | 'normal';
  status: StepStatus;
  from: string | null;
  to: string | null;
  /**
   * Raison d’une étape manquée, pour l’explication affichée ; pour un bilan de clôture,
   * `reopened` indique que la priorité repart de la réouverture.
   */
  reason: 'hatched' | 'transferred' | 'mirage2' | 'window' | 'reopened' | null;
  target: { section: WaveSection; focus: ActionFocus };
};

export type WaveOps = {
  waveId: string;
  state: 'incubating' | 'hatching' | 'to_close' | 'closed';
  reopened: boolean;
  /** Date locale de la dernière réouverture (vague rouverte non reclôturée), sinon null. */
  reopenedOn: string | null;
  steps: WaveStep[];
  /** Prochaine étape pertinente, ou null (vague clôturée ou toutes étapes renseignées). */
  next: WaveStep | null;
  actions: DailyAction[];
  /** Jour d’incubation (J0 = 0), négatif avant la mise en incubation. */
  day: number;
  /** Avancement dans la durée théorique (0 à 1). */
  progress: number;
};

export type UpcomingStep = { id: string; waveId: string; speciesId: string; j0: string; key: StageKey; from: string; to: string; inDays: number };

export type DailyDashboard = {
  today: string;
  /** Vagues non clôturées. */
  open: number;
  attention: DailyAction[];
  todayActions: DailyAction[];
  upcoming: UpcomingStep[];
  byWave: Map<string, WaveOps>;
};

const STEP_KEYS: StageKey[] = ['mirage1', 'mirage2', 'eclosoir', 'eclosion'];
/**
 * Jours pendant lesquels un bilan de clôture manquant reste prioritaire, comptés depuis la
 * fin de la fenêtre d’éclosion ou depuis la dernière réouverture si elle est plus récente
 * (J+7 inclus : encore prioritaire ; J+8 : vérification historique). Ce délai ne règle que
 * la priorité d’affichage : la tâche n’est jamais supprimée, la vague jamais clôturée
 * automatiquement et aucun résultat n’est inventé.
 */
export const CLOSE_GRACE_DAYS = 7;
const iso = (d: Day) => dayKey(d).padStart(10, '0');
const toDay = (value: string): Day => {
  const [year, month, day] = value.split('-').map(Number);
  return { year, month, day };
};
export const daysFrom = (from: string, to: string) => Math.round((Date.UTC(...ymd(to)) - Date.UTC(...ymd(from))) / 86400000);
function ymd(value: string): [number, number, number] {
  const [year, month, day] = value.split('-').map(Number);
  return [year, month - 1, day];
}

/** Opérations d’une vague à une date locale donnée (AAAA-MM-JJ). */
export function waveOperations(wave: Wave, tracking: Tracking, cycle: HatchCycle, today: string): WaveOps {
  const species = speciesForWave(wave);
  const j0 = toDay(wave.key);
  const windows = Object.fromEntries(STEP_KEYS.map((key) => [key, {
    from: iso(addDays(j0, species.days[key])), to: iso(addDays(j0, species.until?.[key] ?? species.days[key])),
  }])) as Record<StageKey, { from: string; to: string }>;
  const closure = activeClosure(cycle);
  const reopened = !closure && cycle.closures.length > 0;
  const reopenedOn = reopened
    ? cycle.closures.reduce<string | null>((last, entry) => {
      const on = entry.reopenedAt ? trackingToday(new Date(entry.reopenedAt)) : null;
      return on && (!last || on > last) ? on : last;
    }, null)
    : null;
  const firstHatch = firstHatchDate(cycle.events);
  const transfer = cycle.transfer;
  const assessed = (stage: 'mirage1' | 'mirage2') => tracking.assessments.some((entry) => entry.stage === stage);
  const timing = { j0: wave.key, today };
  const summary = hatchSummary(tracking, cycle, timing);

  /** Étape suivante déjà engagée : l’opération ne peut plus être faite physiquement. */
  const overtaken = (key: StageKey): DailyAction['reason'] => {
    if (firstHatch && key !== 'eclosion') return 'hatched';
    if (transfer && (key === 'mirage1' || key === 'mirage2')) return 'transferred';
    if (key === 'mirage1' && assessed('mirage2')) return 'mirage2';
    return null;
  };
  /** Dernier jour où l’opération en retard reste possible : début de l’étape suivante. */
  const cutoff: Record<StageKey, string> = {
    mirage1: windows.mirage2.from, mirage2: windows.eclosoir.from, eclosoir: windows.eclosion.to, eclosion: windows.eclosion.to,
  };

  const reasons = new Map<StageKey, DailyAction['reason']>();
  const steps: WaveStep[] = STEP_KEYS.map((key) => {
    const { from, to } = windows[key];
    let status: StepStatus;
    if (key === 'eclosion') {
      if (closure) status = cycle.events.length || closure.zeroConfirmed ? 'recorded' : 'closed';
      else if (firstHatch) status = 'in_progress';
      else if (today < from) status = 'upcoming';
      else if (today <= to) status = today === from ? 'today' : 'window';
      else status = 'overdue';
    } else {
      const recorded = key === 'eclosoir' ? !!transfer : assessed(key);
      const reason = overtaken(key);
      if (recorded) status = 'recorded';
      else if (closure) status = 'closed';
      else if (reason) {
        status = 'missed';
        reasons.set(key, reason);
      } else if (today < from) status = 'upcoming';
      else if (today <= to) status = today === from ? 'today' : 'window';
      else if (today < cutoff[key]) status = 'overdue';
      else {
        status = 'missed';
        reasons.set(key, 'window');
      }
    }
    return { key, from, to, status };
  });

  const actions: DailyAction[] = [];
  if (!closure) {
    const base = { waveId: wave.id, speciesId: wave.speciesId, j0: wave.key };
    const add = (kind: ActionKind, step: WaveStep | null, section: DailyAction['section'], tone: DailyAction['tone'],
      target: DailyAction['target'], reason: DailyAction['reason'] = null) => actions.push({
      ...base, id: `${wave.id}:${kind}`, kind, step: step?.key ?? null, section, tone, status: step?.status ?? 'missed',
      from: step?.from ?? null, to: step?.to ?? null, reason, target,
    });
    for (const step of steps) {
      if (step.key === 'eclosion') continue;
      const kind = step.key === 'eclosoir' ? 'transfer' : step.key;
      const target = step.key === 'eclosoir'
        ? { section: 'hatching' as const, focus: 'transfer' as const }
        : { section: 'incubation' as const, focus: step.key };
      if (step.status === 'today' || step.status === 'window') add(kind, step, 'today', 'normal', target);
      else if (step.status === 'overdue') add(kind, step, 'attention', 'urgent', target);
      else if (step.status === 'missed') add(`missing_${kind}` as ActionKind, step, 'attention', 'info', target, reasons.get(step.key) ?? null);
    }
    const hatch = steps[3];
    // Bilan de clôture : prioritaire jusqu’à J+7 après la fin de la fenêtre d’éclosion, ou
    // après la dernière réouverture si elle est plus récente ; au-delà, vérification historique.
    const graceFrom = reopenedOn && reopenedOn > hatch.to ? reopenedOn : hatch.to;
    const stale = today > graceFrom && daysFrom(graceFrom, today) > CLOSE_GRACE_DAYS;
    const closeReason: DailyAction['reason'] = graceFrom === reopenedOn ? 'reopened' : null;
    if (summary.state === 'to_close') {
      // Tous les œufs sont comptés : confirmer le bilan.
      if (stale) add('close', hatch, 'attention', 'info', { section: 'hatching', focus: 'close' }, closeReason);
      else add('close', hatch, 'today', 'normal', { section: 'hatching', focus: 'close' }, closeReason);
    } else if (today > hatch.to) {
      // Fenêtre d’éclosion terminée sans clôture : enregistrer les éclosions ou confirmer zéro à la clôture.
      add('close', hatch, 'attention', stale ? 'info' : 'urgent', { section: 'hatching', focus: firstHatch ? 'close' : 'hatch' }, closeReason);
    } else if (hatch.status === 'today' || hatch.status === 'window' || hatch.status === 'in_progress') {
      add('hatch', hatch, 'today', 'normal', { section: 'hatching', focus: 'hatch' });
    }
    if (hatchChronologyConflicts(cycle, tracking).length || summarizeTracking(tracking, timing).historicalTimingIssue) {
      add('chronology', null, 'attention', 'info', { section: 'incubation', focus: 'chronology' });
    }
  }

  const relevant: StepStatus[] = ['overdue', 'today', 'window', 'in_progress', 'upcoming'];
  const next = closure ? null : steps.find((step) => relevant.includes(step.status)) ?? null;
  const day = daysFrom(wave.key, today);
  const length = daysFrom(wave.key, windows.eclosion.to) || 1;
  return {
    waveId: wave.id, state: summary.state, reopened, reopenedOn, steps, next, actions, day,
    progress: closure ? 1 : Math.max(0, Math.min(1, day / length)),
  };
}

const KIND_ORDER: ActionKind[] = ['close', 'hatch', 'transfer', 'mirage2', 'mirage1', 'missing_transfer', 'missing_mirage2', 'missing_mirage1', 'chronology'];
const toneOrder = { urgent: 0, normal: 1, info: 2 } as const;

/** Tableau de bord opérationnel : une seule passe sur les données lues ensemble. */
export function dailyDashboard(data: ProductionData, today: string, horizon = 7): DailyDashboard {
  const records = new Map(data.tracking.map((entry) => [entry.waveId, entry]));
  const cycles = new Map(data.hatching.map((entry) => [entry.waveId, entry]));
  const byWave = new Map<string, WaveOps>();
  const attention: DailyAction[] = [];
  const todayActions: DailyAction[] = [];
  const upcoming: UpcomingStep[] = [];
  let open = 0;
  for (const wave of data.waves) {
    const record = records.get(wave.id);
    const tracking: Tracking = {
      initialEggCount: wave.initialEggCount ?? null,
      assessments: record?.assessments ?? [], discards: record?.discards ?? [], observations: record?.observations ?? [],
    };
    const found = cycles.get(wave.id);
    const cycle: HatchCycle = found
      ? { transfer: found.transfer, events: found.events, mortalities: found.mortalities, closures: found.closures } : emptyHatching();
    const ops = waveOperations(wave, tracking, cycle, today);
    byWave.set(wave.id, ops);
    if (ops.state === 'closed') continue;
    open++;
    for (const action of ops.actions) (action.section === 'today' ? todayActions : attention).push(action);
    for (const step of ops.steps) {
      if (step.status !== 'upcoming') continue;
      const inDays = daysFrom(today, step.from);
      if (inDays > 0 && inDays <= horizon) {
        upcoming.push({ id: `${wave.id}:${step.key}`, waveId: wave.id, speciesId: wave.speciesId, j0: wave.key, key: step.key, from: step.from, to: step.to, inDays });
      }
    }
  }
  const byPriority = (a: DailyAction, b: DailyAction) => toneOrder[a.tone] - toneOrder[b.tone] ||
    (a.from ?? a.j0).localeCompare(b.from ?? b.j0) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id);
  attention.sort(byPriority);
  todayActions.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.j0.localeCompare(b.j0) || a.id.localeCompare(b.id));
  upcoming.sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id));
  return { today, open, attention, todayActions, upcoming, byWave };
}
