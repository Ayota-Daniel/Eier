/**
 * Libellés des actions quotidiennes et des états d’étape (M4UX). Une action urgente
 * (opération en retard encore possible) se distingue d’une simple information historique.
 */
import type { DailyAction, StepStatus, WaveOps, WaveStep } from './dailyActions';
import { daysFrom } from './dailyActions';
import type { StageKey } from './species';
import { formatDayShort } from './stages';

export const STEP_LABEL: Record<StageKey, string> = {
  mirage1: 'Mirage 1', mirage2: 'Mirage 2', eclosoir: 'Mise en éclosoir', eclosion: 'Éclosion',
};
export const STEP_EMOJI: Record<StageKey, string> = { mirage1: '🔦', mirage2: '🔦', eclosoir: '🧺', eclosion: '🐣' };

const day = (value: string) => {
  const [year, month, d] = value.split('-').map(Number);
  return formatDayShort({ year, month, day: d });
};

export function relativeDays(n: number): string {
  if (n === 0) return 'aujourd’hui';
  if (n === 1) return 'demain';
  if (n === -1) return 'hier';
  return n > 0 ? `dans ${n} j` : `il y a ${-n} j`;
}

export function actionTitle(action: DailyAction): string {
  const late = action.status === 'overdue';
  switch (action.kind) {
    case 'mirage1':
    case 'mirage2': return `${STEP_LABEL[action.kind]} ${late ? 'en retard' : 'à effectuer'}`;
    case 'transfer': return late ? 'Mise en éclosoir en retard' : 'Mise en éclosoir à effectuer';
    case 'hatch': return action.status === 'in_progress' ? 'Éclosion en cours' : 'Surveiller les éclosions';
    case 'close':
      if (action.section === 'today') return 'Bilan de clôture à renseigner';
      if (action.tone === 'info') return 'Bilan de clôture non renseigné';
      return action.target.focus === 'hatch' ? 'Éclosions non renseignées' : 'Clôture en attente';
    case 'missing_mirage1': return 'Mirage 1 non renseigné';
    case 'missing_mirage2': return 'Mirage 2 non renseigné';
    case 'missing_transfer': return 'Mise en éclosoir non renseignée';
    case 'chronology': return 'Dates historiques à vérifier';
  }
}

export function actionDetail(action: DailyAction, today: string): string {
  const window = action.from && action.to && action.from !== action.to;
  switch (action.kind) {
    case 'mirage1':
    case 'mirage2':
    case 'transfer':
      if (action.status === 'today') return window ? `Fenêtre ouverte aujourd’hui · jusqu’au ${day(action.to!)}` : 'Prévu aujourd’hui';
      if (action.status === 'window') return `Fenêtre en cours · jusqu’au ${day(action.to!)}`;
      return `Prévu le ${day(action.from!)} (${relativeDays(daysFrom(today, action.from!))}) · aucun résultat enregistré`;
    case 'hatch':
      return action.status === 'in_progress' ? 'Enregistrez les nouvelles éclosions · la vague n’est pas clôturée'
        : window ? `Fenêtre d’éclosion jusqu’au ${day(action.to!)} · enregistrez chaque relevé` : 'Éclosion prévue aujourd’hui · enregistrez chaque relevé';
    case 'close':
      if (action.reason === 'reopened' && action.tone !== 'info') return 'Vague rouverte pour correction · confirmez à nouveau le bilan';
      if (action.section === 'today') return 'Tous les œufs sont comptés · vérifiez puis confirmez le bilan';
      if (action.tone === 'info') return `Fenêtre terminée le ${day(action.to!)} · bilan jamais confirmé, rien n’a été clôturé automatiquement`;
      return action.target.focus === 'hatch'
        ? `Fenêtre terminée le ${day(action.to!)} · enregistrez les éclosions ou confirmez zéro à la clôture`
        : `Fenêtre terminée le ${day(action.to!)} · des œufs restent à classer au bilan`;
    case 'missing_mirage1':
    case 'missing_mirage2':
    case 'missing_transfer': {
      const why = { hatched: 'Les éclosions ont commencé', transferred: 'La mise en éclosoir est faite', mirage2: 'Le Mirage 2 est enregistré', window: 'La période est passée' }[action.reason === null || action.reason === 'reopened' ? 'window' : action.reason];
      return `${why} · saisissez le résultat réel s’il est connu`;
    }
    case 'chronology': return 'Une date du suivi contredit les éclosions ou la mise en incubation';
  }
}

export function stepStatusText(step: WaveStep): string {
  const labels: Record<StepStatus, string> = {
    upcoming: 'Prévu', today: 'Aujourd’hui', window: 'Fenêtre en cours', overdue: 'Date prévue dépassée · non renseigné',
    recorded: step.key === 'eclosoir' ? 'Mise en éclosoir renseignée' : 'Résultat enregistré', in_progress: 'Éclosion en cours',
    missed: 'Non renseigné · à vérifier', closed: 'Non renseigné · vague clôturée',
  };
  return labels[step.status];
}

/** État affiché d’une vague dans la liste et l’en-tête du détail. */
export function waveStateText(ops: WaveOps | undefined): string {
  if (!ops) return '…';
  if (ops.state === 'closed') return 'Clôturée';
  if (ops.state === 'to_close') return 'À clôturer';
  if (pendingClosure(ops)) return ops.reopened ? 'Rouverte · clôture en attente' : 'Clôture en attente';
  if (ops.state === 'hatching') return ops.reopened ? 'Rouverte · éclosion' : 'Éclosion en cours';
  if (ops.day < 0) return 'Planifiée';
  return `${ops.reopened ? 'Rouverte · ' : ''}Incubation · J${ops.day}`;
}

export function nextStepText(ops: WaveOps | undefined, today: string): string {
  if (!ops) return '';
  if (ops.state === 'closed') return 'Incubation clôturée';
  if (pendingClosure(ops) || ops.state === 'to_close') return '📋 Bilan de clôture à renseigner';
  const next = ops.next;
  if (!next) return 'Toutes les étapes sont renseignées';
  const label = `${STEP_EMOJI[next.key]} ${STEP_LABEL[next.key]}`;
  if (next.status === 'in_progress') return `${label} · en cours`;
  if (next.status === 'overdue') return `${label} · en retard depuis le ${day(next.from)}`;
  if (next.status === 'today' || next.status === 'window') return `${label} · ${next.status === 'today' ? 'aujourd’hui' : `jusqu’au ${day(next.to)}`}`;
  return `${label} · ${day(next.from)} (${relativeDays(daysFrom(today, next.from))})`;
}

/** Intervention attendue sur la vague : à faire (aujourd’hui ou en retard) ou simple vérification. */
export function waveAttention(ops: WaveOps | undefined): 'todo' | 'check' | null {
  if (!ops?.actions.length) return null;
  return ops.actions.some((action) => action.tone !== 'info') ? 'todo' : 'check';
}

/** Fenêtre d’éclosion terminée sans clôture : le bilan reste à faire. */
function pendingClosure(ops: WaveOps): boolean {
  return ops.actions.some((action) => action.kind === 'close' && action.section === 'attention');
}
