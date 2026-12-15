import { shortName, speciesForWave } from './species';
import { lotLabel, planWave, reminderDate } from './stages';
import { waveReminderMinutes, type Wave } from './storage';

type Scheduled = { identifier: string; content: { data?: Record<string, unknown> | null } };
type ReminderPort = {
  allowed(): Promise<boolean>;
  list(): Promise<Scheduled[]>;
  cancel(id: string): Promise<void>;
  schedule(id: string, date: Date, title: string, body: string): Promise<string>;
};
export type ReminderStatus = 'ok' | 'blocked' | 'failed';

export async function reconcileReminders(
  history: Wave[], port: ReminderPort, now: () => number = Date.now, force = true,
): Promise<{ history: Wave[]; status: ReminderStatus }> {
  const knownIds = new Set(history.flatMap((w) => w.notificationIds ?? []));
  const waves = history.map((w) => ({ ...w, notificationIds: [] as string[] }));
  const expected = new Map(waves.flatMap((w) => {
    if (w.closed) return [];
    const species = speciesForWave(w);
    return planWave(w.j0, species).flatMap(({ stage, day }) => {
      const date = reminderDate(day, waveReminderMinutes(w));
      if (date.getTime() <= now()) return [];
      const id = `eier:wave:${w.id}:${stage.key}`;
      const body = `${shortName(species)} · ${lotLabel(w.j0)} — ${stage.span === `J${stage.offsetDays}` ? `J${stage.offsetDays} de l'incubation.` : `J${stage.offsetDays} (fenêtre ${stage.span}).`}`;
      return [[id, { w, date, title: `${stage.emoji} ${stage.label} aujourd'hui`, body }] as const];
    });
  }));

  const reusable = new Set<string>();
  let allowed: boolean;
  try {
    allowed = await port.allowed();
    for (const { identifier, content: { data } } of await port.list()) {
      const isWave = identifier.startsWith('eier:wave:') || knownIds.has(identifier) ||
        data?.kind === 'eier-wave-reminder' || (typeof data?.lot === 'string' && typeof data.stage === 'string' && typeof data.species === 'string');
      const reminder = expected.get(identifier);
      if (isWave && (!allowed || !reminder)) await port.cancel(identifier);
      if (!force && reminder && data?.reminderAt === reminder.date.getTime()) reusable.add(identifier);
    }
  } catch {
    // Aucun nouvel identifiant tant que les rappels précédents n’ont pas pu être réconciliés.
    return { history, status: 'failed' };
  }
  if (!allowed) return { history: waves, status: expected.size ? 'blocked' : 'ok' };

  let status: ReminderStatus = 'ok';
  for (const [id, { w, date, title, body }] of expected) {
    if (date.getTime() <= now()) continue;
    try {
      // Même identifiant, y compris si Android a effacé l’alarme après un arrêt forcé.
      w.notificationIds.push(reusable.has(id) ? id : await port.schedule(id, date, title, body));
    } catch {
      status = 'failed';
    }
  }
  return { history: waves, status };
}
