import type { CalendarOption } from './calendar';
import { KEYS, type KeyValueStore } from './persistenceCore';
import { speciesForWave, type StageKey } from './species';
import { compareDays, dayKey, planWave, type Day, type PlannedEvent } from './stages';
import { readDestination, readHistory, waveReminderMinutes, writeHistory, type Wave } from './storage';

// Ce journal est propre à l’appareil et survit même à un remplacement de l’historique.
const INTENTS = KEYS.transfer;
export type Intent = { waveId: string; stage: StageKey; calendarId: string; account: string; day: Day };
type TransferJob = { wave: Wave; steps: PlannedEvent[] };
export type CalendarTransferPort = {
  allowed(): Promise<boolean>;
  calendars(): Promise<CalendarOption[]>;
  find(id: string, day: Day, marker: string): Promise<string | null | 'ambiguous'>;
  create(id: string, wave: Wave, stage: StageKey, marker: string): Promise<string>;
  verify(id: string, calendarId: string, minutes: number): Promise<void>;
  requestSync(id: string): Promise<string | null>;
};
export type TransferPreview = {
  state: 'permission' | 'unselected' | 'unavailable' | 'empty' | 'ready';
  calendar?: CalendarOption;
  label?: string;
  waves: number;
  events: number;
  conflicts: number;
  revision: string;
};
export type UncertainStep = { key: string; title: string; allowRetry: boolean };
export type TransferResult = {
  history: Wave[];
  created: number;
  recovered: number;
  completed: number;
  pending: number;
  conflicts: number;
  failed: number;
  uncertain: UncertainStep[];
};

const transferKey = (waveId: string, stage: string) => `${waveId}/${stage}`;
const markerFor = (waveId: string, stage: StageKey) => `Référence Eier : ${transferKey(waveId, stage)}`;

async function readIntents(store: KeyValueStore): Promise<Map<string, Intent>> {
  const raw = await store.getItem(INTENTS);
  if (!raw) return new Map();
  const list: Intent[] = JSON.parse(raw);
  if (!Array.isArray(list) || list.some((i) => !i?.waveId || !i.stage || !i.calendarId || !i.day)) {
    throw new Error('La progression des transferts d’agenda est illisible.');
  }
  return new Map(list.map((i) => [transferKey(i.waveId, i.stage), i]));
}

function writeIntents(store: KeyValueStore, intents: Map<string, Intent>) {
  return store.setItem(INTENTS, JSON.stringify([...intents.values()]));
}

async function inspect(store: KeyValueStore, port: CalendarTransferPort, today: Day) {
  const dest = await readDestination(store);
  const history = await readHistory(store);
  const summary: TransferPreview = { state: 'unselected', waves: 0, events: 0, conflicts: 0, revision: '' };
  const jobs: TransferJob[] = [];
  const intents = await readIntents(store);
  if (dest?.kind !== 'calendar') return { summary, history, intents, jobs };
  summary.label = [dest.title, dest.account !== dest.title && dest.account].filter(Boolean).join(' · ');
  if (!(await port.allowed())) {
    summary.state = 'permission';
    return { summary, history, intents, jobs };
  }
  const calendar = (await port.calendars()).find((c) => c.id === dest.id && (!dest.account || c.account === dest.account));
  if (!calendar) {
    summary.state = 'unavailable';
    return { summary, history, intents, jobs };
  }
  summary.calendar = calendar;
  summary.label = [calendar.title, calendar.account !== calendar.title && calendar.account].filter(Boolean).join(' · ');
  for (const wave of history) {
    if (wave.closed || !wave.restored || wave.destination !== 'local') continue;
    const all = planWave(wave.j0, speciesForWave(wave));
    const blockedTarget = (wave.calendarId && (wave.calendarId !== calendar.id ||
      (wave.calendarAccount && wave.calendarAccount !== calendar.account))) || all.some(({ stage }) => {
      const i = intents.get(transferKey(wave.id, stage.key));
      return i && (i.calendarId !== calendar.id || i.account !== calendar.account);
    });
    const steps = all.filter(({ stage, day }) => !wave.events.some((event) => event.stageKey === stage.key) &&
      (compareDays(day, today) >= 0 || intents.has(transferKey(wave.id, stage.key))));
    if (!steps.length && !wave.events.length) continue;
    if (blockedTarget) {
      summary.conflicts++;
      continue;
    }
    jobs.push({ wave, steps });
    summary.events += steps.filter(({ day }) => compareDays(day, today) >= 0).length;
  }
  summary.waves = jobs.length;
  summary.state = jobs.length ? 'ready' : 'empty';
  summary.revision = JSON.stringify([calendar.id, calendar.account, dayKey(today), jobs.map(({ wave, steps }) => [
    wave.id, waveReminderMinutes(wave), wave.events,
    steps.map(({ stage, day, title }) => [stage.key, stage.span, dayKey(day), title, intents.get(transferKey(wave.id, stage.key))]),
  ])]);
  return { summary, history, intents, jobs };
}

export async function previewCalendarTransfer(store: KeyValueStore, port: CalendarTransferPort, today: Day) {
  return (await inspect(store, port, today)).summary;
}

export async function transferRestoredWaves(
  store: KeyValueStore, port: CalendarTransferPort, preview: TransferPreview | null, today: Day,
  confirmedRetries: ReadonlySet<string> = new Set(), currentDay: () => Day = () => today,
): Promise<TransferResult | null> {
  if (!preview) return null;
  const { summary, history, intents, jobs } = await inspect(store, port, today);
  if (summary.state !== 'ready' || summary.revision !== preview.revision || !summary.calendar) {
    throw new Error('Le calendrier, les droits ou les vagues ont changé. Ouvrez un nouvel aperçu.');
  }
  const calendar = summary.calendar;
  const result: TransferResult = { history, created: 0, recovered: 0, completed: 0, pending: 0, conflicts: summary.conflicts, failed: 0, uncertain: [] };
  for (const { wave, steps } of jobs) {
    const minutes = waveReminderMinutes(wave);
    if (wave.events.length && wave.calendarReminderMinutes !== minutes) {
      try {
        for (const event of wave.events) await port.verify(event.eventId, calendar.id, minutes);
      } catch {
        result.failed++;
        continue;
      }
      wave.calendarReminderMinutes = minutes;
      await writeHistory(store, history);
    }
    let incomplete = false;
    for (const step of steps) {
      const { stage, day, title } = step;
      const key = transferKey(wave.id, stage.key);
      const marker = markerFor(wave.id, stage.key);
      const previous = intents.get(key);
      let found: string | null;
      try {
        found = await port.find(calendar.id, previous?.day ?? day, marker);
      } catch {
        result.failed++;
        incomplete = true;
        break;
      }
      const sameDay = !previous || dayKey(previous.day) === dayKey(day);
      if (found === 'ambiguous' || !sameDay || (previous && !found && !confirmedRetries.has(key))) {
        result.uncertain.push({ key, title: `${title} · ${dayKey(previous?.day ?? day)}`, allowRetry: !found && sameDay });
        incomplete = true;
        continue;
      }
      if (compareDays(day, currentDay()) < 0 && !found) {
        intents.delete(key);
        await writeIntents(store, intents);
        continue;
      }
      if (!found) {
        intents.set(key, { waveId: wave.id, stage: stage.key, calendarId: calendar.id, account: calendar.account, day });
        await writeIntents(store, intents);
      }
      let eventId: string;
      try {
        eventId = found ?? await port.create(calendar.id, wave, stage.key, marker);
        if (!eventId) throw new Error('Identifiant d’agenda manquant.');
        await port.verify(eventId, calendar.id, minutes);
      } catch {
        result.failed++;
        incomplete = true;
        break;
      }
      wave.events.push({ stageKey: stage.key, eventId });
      wave.calendarId = calendar.id;
      wave.calendarTitle = calendar.title;
      wave.calendarAccount = calendar.account;
      wave.calendarReminderMinutes = minutes;
      // Les écritures de persistance peuvent avoir abouti malgré un rejet JS. Un rejet
      // interrompt le lot pour éviter toute réécriture sur une copie d’historique incertaine.
      await writeHistory(store, history);
      if (intents.delete(key)) await writeIntents(store, intents);
      if (found) result.recovered++;
      else result.created++;
    }
    if (!incomplete && wave.events.length) {
      wave.destination = 'calendar';
      wave.sync = calendar.accountType.toUpperCase() === 'LOCAL' ? 'device' : 'pending';
      await writeHistory(store, history);
      let journalChanged = false;
      for (const event of wave.events) {
        if (intents.delete(transferKey(wave.id, event.stageKey))) journalChanged = true;
      }
      if (journalChanged) await writeIntents(store, intents);
      result.completed++;
      if (wave.sync === 'pending') result.pending++;
    }
  }
  if (result.pending) {
    const accountType = await port.requestSync(calendar.id).catch(() => null);
    if (accountType === 'LOCAL') {
      for (const { wave } of jobs) if (wave.sync === 'pending') wave.sync = 'device';
      await writeHistory(store, history);
      result.pending = 0;
    }
  }
  result.history = await readHistory(store);
  return result;
}
