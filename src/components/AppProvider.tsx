/**
 * État partagé de l’appli (M4UX) : historique des vagues, agenda, notifications, synchro,
 * rappels et actions quotidiennes. Repris tel quel de l’ancien écran unique (App.tsx) pour
 * que les écrans d’Expo Router (Accueil, Vagues, Statistiques, détail, création) partagent
 * les mêmes règles. Les feuilles globales (Réglages, heure d’un rappel) sont montées ici.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { setStatusBarStyle } from 'expo-status-bar';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import * as Haptics from 'expo-haptics';
import * as SystemUI from 'expo-system-ui';

import { Day, dayFromDate, dayKey, formatDay, DEFAULT_REMINDER_MINUTES } from '../lib/stages';
import { getKeepAlivePref, getReminderMinutes, getSeenExit, setKeepAlivePref, setReminderMinutes, setSeenExit } from '../lib/settings';
import { CalendarOption, addWaveToCalendar, askPermission, deleteEvents, hasPermission, isGoogleType, listWritableCalendars } from '../lib/calendar';
import { shareIcs } from '../lib/ics';
import {
  Destination, Wave, loadDestination, loadHistory, newWaveId, readHistory, saveDestination, updateWaves, waveReminderMinutes, writeHistory,
} from '../lib/storage';
import { askNotificationPermission, notificationsAllowed, scheduleTestNotification, setupNotifications } from '../lib/notifications';
import {
  checkPendingSyncs, keepAliveText, rearmReminders, rearmRemindersIn, refreshPendingSyncs, registerSyncTask, setWaveReminder,
  syncCalendarReminders, type ReminderResult,
} from '../lib/sync';
import {
  getLastExit, hasAutostartSettings, isIgnoringBatteryOptimizations, openAutostartSettings, requestCalendarSync,
  requestIgnoreBatteryOptimizations, setKeepAlive,
} from '../../modules/eier-sync';
import { withStorage } from '../lib/persistence';
import type { RestoreResult } from '../lib/backupService';
import type { ReminderStatus } from '../lib/reminderPlan';
import { clearDrafts } from '../lib/drafts';
import { shortName, speciesForWave, type Species } from '../lib/species';
import type { DailyDashboard } from '../lib/dailyActions';
import { loadDailyActions, type StockAttention } from '../lib/dailyActionsService';
import { loadWaveStock } from '../lib/stockService';
import { dataStatus } from '../lib/dataState';
import { useDialog } from './AppDialog';
import { SettingsSheet } from './SettingsSheet';
import { useTheme } from '../theme';

type PermState = 'unknown' | 'granted' | 'denied' | 'blocked';
export type NewWave = { j0: Day; species: Species; reminderMinutes: number; eggCount: number | undefined };

type AppValue = {
  initialized: boolean;
  history: Wave[];
  /** Jour local courant : suit le changement de date et le retour au premier plan. */
  today: Day;
  /**
   * Dernières actions quotidiennes calculées (lecture SQLite groupée). Elles peuvent dater
   * d’avant la dernière modification : seul `dashboardStatus === 'ready'` garantit qu’elles
   * correspondent aux données et au jour actuels.
   */
  dashboard: DailyDashboard | null;
  /** loading : calcul en cours (premier chargement, modification, restauration, changement de date). */
  dashboardStatus: 'loading' | 'ready' | 'error';
  dashboardError: string | null;
  /** Nouvelle tentative de lecture après une erreur. */
  retryDashboard: () => void;
  /** Rapprochements de stock à faire (M5), lus avec les actions du jour ; même statut que `dashboard`. */
  stockAttention: StockAttention | null;
  /** Augmente à chaque changement des données : les écrans dépendants se rechargent. */
  revision: number;
  /** À appeler après une saisie de suivi ou d’éclosion : historique et tâches sont relus ensemble. */
  dataChanged: () => void;
  applyReminderResult: (result: ReminderResult) => void;
  openSettings: () => void;
  editReminder: (wave: Wave) => void;
  exportWaves: (waves: Wave[]) => Promise<void>;
  /** Supprime une vague après confirmation ; `true` si elle a été supprimée. */
  removeWave: (wave: Wave) => Promise<boolean>;
  /** Crée une vague (agenda ou appli), avec protection contre les doublons ; null si annulé. */
  createWave: (input: NewWave) => Promise<Wave | null>;
  destination: Destination | null;
  destinationLabel: string;
  destinationIsGoogle: boolean;
  whereLabel: (wave: Wave) => string;
  notificationsOn: boolean;
  enableNotifications: () => void;
  defaultReminderMinutes: number;
  forceStopAt: number | null;
  dismissForceStop: () => void;
  showStorageError: (error: unknown) => void;
};

const AppCtx = createContext<AppValue | null>(null);

export function useApp(): AppValue {
  const value = useContext(AppCtx);
  if (!value) throw new Error('useApp hors du fournisseur Eier.');
  return value;
}

/** Délai jusqu’au prochain minuit local (changement de date). */
function untilMidnight(): number {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  return Math.max(1000, next.getTime() - now.getTime());
}

export function AppProvider({ children, onRestored }: { children: ReactNode; onRestored?: () => void }) {
  const { c: C, mode, applyPref } = useTheme();
  const showDialog = useDialog();
  const showStorageError = useCallback((error: unknown) => {
    void showDialog({ title: 'Opération impossible', variant: 'error', message: error instanceof Error ? error.message : 'Impossible d’accéder aux données d’Eier.' });
  }, [showDialog]);
  const [perm, setPerm] = useState<PermState>('unknown');
  const [notifOk, setNotifOk] = useState(true);
  const [dest, setDest] = useState<Destination | null>(null);
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [defaultMin, setDefaultMin] = useState(DEFAULT_REMINDER_MINUTES);
  const [timeEdit, setTimeEdit] = useState<{ waveId: string; minutes: number } | null>(null);
  const [keepAliveOn, setKeepAliveOn] = useState<boolean | null>(null);
  const [batteryOk, setBatteryOk] = useState(true);
  const [forceStopAt, setForceStopAt] = useState<number | null>(null);
  const [history, setHistory] = useState<Wave[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus>('ok');
  const [appActive, setAppActive] = useState(true);
  const [today, setToday] = useState<Day>(() => dayFromDate(new Date()));
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ board: DailyDashboard; stock: StockAttention; revision: number; day: string } | null>(null);
  const [failure, setFailure] = useState<{ message: string; revision: number; day: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const todayKey = dayKey(today).padStart(10, '0');

  const dataChanged = useCallback(() => setRevision((value) => value + 1), []);
  /** Historique remplacé par une écriture : les tâches et les écrans dépendants sont relus. */
  const replaceHistory = useCallback((list: Wave[]) => {
    setHistory(list);
    dataChanged();
  }, [dataChanged]);
  const applyReminderResult = useCallback((result: ReminderResult) => {
    replaceHistory(result.history);
    setReminderStatus(result.status);
  }, [replaceHistory]);
  const refreshToday = useCallback(() => {
    const now = dayFromDate(new Date());
    setToday((current) => (dayKey(current) === dayKey(now) ? current : now));
  }, []);

  // Fond de la fenêtre native (visible pendant les transitions) aux couleurs du thème
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(C.bg).catch(() => {});
    const t = setTimeout(() => setStatusBarStyle(mode === 'dark' ? 'light' : 'dark'), 400);
    return () => clearTimeout(t);
  }, [C.bg, mode]);

  // ---- Historique et actions quotidiennes : une seule lecture groupée par changement ----
  // Chaque modification (saisie, quantité, clôture, réouverture, suppression, restauration,
  // synchro) ou changement de date relit vagues, suivi et éclosions ensemble : cartes,
  // recherche, en-têtes et tâches partagent ainsi les mêmes données, sans redémarrage.
  useEffect(() => {
    if (!initialized) return;
    let live = true;
    loadDailyActions(todayKey).then((result) => {
      if (!live) return;
      setHistory(result.history);
      setLoaded({ board: result.board, stock: result.stock, revision, day: todayKey });
      setFailure(null);
    }).catch((error: unknown) => {
      // Erreur visible sur l’accueil, avec nouvelle tentative : jamais d’anciennes tâches présentées comme actuelles.
      if (live) setFailure({ message: error instanceof Error ? error.message : 'Lecture des données impossible.', revision, day: todayKey });
    });
    return () => { live = false; };
  }, [initialized, revision, todayKey, attempt]);
  const dashboard = loaded?.board ?? null;
  const stockAttention = loaded?.stock ?? null;
  const dashboardStatus = dataStatus(loaded, failure, { revision, day: todayKey });
  const dashboardError = dashboardStatus === 'error' ? failure!.message : null;
  const retryDashboard = useCallback(() => {
    setFailure(null);
    setAttempt((n) => n + 1);
  }, []);

  // Changement de date locale pendant que l’appli reste ouverte.
  useEffect(() => {
    const t = setTimeout(refreshToday, untilMidnight());
    return () => clearTimeout(t);
  }, [todayKey, refreshToday]);

  // ---- Accès agenda -----------------------------------------------------------
  const refreshCalendars = useCallback(async () => {
    try {
      const list = await listWritableCalendars();
      setCalendars(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const requestCalendarAccess = useCallback(async () => {
    const res = await askPermission();
    if (!res.granted) {
      setPerm(res.canAskAgain ? 'denied' : 'blocked');
      return false;
    }
    setPerm('granted');
    await refreshCalendars();
    return true;
  }, [refreshCalendars]);

  // ---- Premier lancement ------------------------------------------------------
  useEffect(() => {
    (async () => {
      await setupNotifications();
      setHistory(await loadHistory());
      const def = await getReminderMinutes();
      setDefaultMin(def);
      setKeepAliveOn(await getKeepAlivePref());
      setBatteryOk(isIgnoringBatteryOptimizations());
      // Eier a-t-il été arrêté de force depuis la dernière fois ? (alarmes effacées)
      const exit = getLastExit();
      const recent = exit ? Date.now() - exit.timestamp < 3 * 24 * 3600 * 1000 : false;
      if (exit?.forceStop && recent && exit.timestamp > (await getSeenExit())) setForceStopAt(exit.timestamp);
      const saved = await loadDestination();

      // 1) Agenda (comme demandé : au premier lancement)
      const granted = await requestCalendarAccess();
      let list: CalendarOption[] = [];
      if (granted) list = await refreshCalendars();

      // 2) Notifications (Android 13+)
      const n = await askNotificationPermission();
      setNotifOk(n.granted);

      if (saved?.kind === 'calendar' && !(granted && list.find((c) => c.id === saved.id))) setDest(null);
      else setDest(saved);
      if (!saved && granted && list.length > 0) setMenuOpen(true); // choisir son compte
      if (!saved && !granted) setDest({ kind: 'local' });

      await syncCalendarReminders(granted);
      applyReminderResult(await rearmReminders());

      await registerSyncTask();
      const r = await refreshPendingSyncs();
      setHistory(r.history);
      setInitialized(true);
    })().catch(showStorageError);
  }, [applyReminderResult, requestCalendarAccess, refreshCalendars, showStorageError]);

  // ---- Retour dans l’appli et suivi de la synchro ------------------------------
  const lastAppState = useRef(AppState.currentState);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      // Seul un vrai retour au premier plan relit les données : l’événement « active » émis
      // au lancement ne doit pas doubler la lecture initiale.
      const previous = lastAppState.current;
      lastAppState.current = state;
      if (state !== 'active' || previous === 'active' || !initialized) return;
      refreshToday();
      (async () => {
        setNotifOk(await notificationsAllowed());
        setBatteryOk(isIgnoringBatteryOptimizations());
        const granted = await hasPermission();
        if (granted) {
          setPerm('granted');
          await refreshCalendars();
        }
        await syncCalendarReminders(granted);
        setReminderStatus((await rearmReminders()).status);
        // Une seule relecture des données pour tout le retour au premier plan.
        replaceHistory((await checkPendingSyncs()).history);
      })().catch(showStorageError);
    });
    return () => sub.remove();
  }, [replaceHistory, initialized, refreshCalendars, refreshToday, showStorageError]);

  const pendingCount = history.filter((w) => w.sync === 'pending').length;
  useEffect(() => {
    if (!appActive || pendingCount === 0 || !initialized) return;
    const t = setInterval(() => {
      checkPendingSyncs().then((r) => {
        if (r.changed) {
          replaceHistory(r.history);
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }).catch(() => { /* Un nouvel essai aura lieu au prochain cycle. */ });
    }, 5000);
    return () => clearInterval(t);
  }, [appActive, initialized, pendingCount, replaceHistory]);

  // ---- Réglages -----------------------------------------------------------------
  const openPhoneSettings = useCallback(async (what: string) => {
    const choice = await showDialog({
      title: `${what} refusé`, variant: 'warning', message: 'Autorisez-le dans les paramètres de l’application Eier.',
      actions: [{ key: 'cancel', label: 'Plus tard', tone: 'secondary' }, { key: 'settings', label: 'Ouvrir les paramètres' }],
    });
    if (choice === 'settings') await Linking.openSettings();
  }, [showDialog]);

  const openSettings = useCallback(() => {
    (async () => {
      if (perm === 'granted') await refreshCalendars();
      setNotifOk(await notificationsAllowed());
      setMenuOpen(true);
    })().catch(showStorageError);
  }, [perm, refreshCalendars, showStorageError]);

  const enableNotifications = useCallback(() => {
    (async () => {
      const r = await askNotificationPermission();
      setNotifOk(r.granted);
      if (r.granted) applyReminderResult(await rearmReminders());
      else if (!r.canAskAgain) await openPhoneSettings('Les notifications');
    })().catch(showStorageError);
  }, [applyReminderResult, openPhoneSettings, showStorageError]);

  const onTimePicked = async (e: DateTimePickerEvent, d?: Date) => {
    const target = timeEdit;
    setTimeEdit(null);
    if (!target || e.type !== 'set' || !d) return;
    const m = d.getHours() * 60 + d.getMinutes();
    Haptics.selectionAsync();
    if (m === target.minutes) return;
    applyReminderResult(await setWaveReminder(target.waveId, m, perm === 'granted'));
  };

  useEffect(() => {
    if (keepAliveOn !== null) setKeepAlive(keepAliveOn, keepAliveText(history));
  }, [keepAliveOn, history]);

  const dismissForceStop = useCallback(() => {
    if (forceStopAt) setSeenExit(forceStopAt).catch(showStorageError);
    setForceStopAt(null);
  }, [forceStopAt, showStorageError]);

  // ---- Export .ics --------------------------------------------------------------
  const exportWaves = useCallback(async (waves: Wave[]) => {
    try {
      await shareIcs(waves.map((w) => ({ j0: w.j0, species: speciesForWave(w), reminderMinutes: waveReminderMinutes(w) })));
      const ids = new Set(waves.map((w) => w.id));
      const now = new Date().toISOString();
      replaceHistory(await updateWaves((w) => (ids.has(w.id) ? { ...w, exportedAt: now } : w)));
    } catch (e) {
      void showDialog({ title: 'Export impossible', message: String((e as Error)?.message ?? e), variant: 'error' });
    }
  }, [replaceHistory, showDialog]);

  // ---- Ajout d'une vague -------------------------------------------------------
  const busyCreating = useRef(false);
  const insertWave = useCallback(async (input: NewWave, target: Extract<Destination, { kind: 'calendar' }> | null) => {
    const waveId = newWaveId();
    const { j0, species, reminderMinutes, eggCount } = input;
    const result = await withStorage(async (store) => {
      const current = await readHistory(store);
      const events = target ? await addWaveToCalendar(target.id, j0, species, reminderMinutes) : [];
      const wave: Wave = {
        id: waveId, key: dayKey(j0), j0, speciesId: species.id, days: species.days, until: species.until, initialEggCount: eggCount,
        reminderMinutes, addedAt: new Date().toISOString(),
        destination: target ? 'calendar' : 'local', events, sync: target ? 'pending' : 'local',
      };
      if (target) {
        wave.calendarReminderMinutes = reminderMinutes;
        wave.calendarId = target.id;
        wave.calendarTitle = target.title;
        wave.calendarAccount = target.account;
      }
      let saved: Wave[];
      try {
        saved = await writeHistory(store, [...current, wave]);
      } catch (error) {
        const verified = await readHistory(store).catch(() => null);
        if (verified?.some((w) => w.id === waveId)) return rearmRemindersIn(store, verified, false);
        if (target && verified) await deleteEvents(events.map((e) => e.eventId));
        throw error;
      }
      if (target) {
        const accountType = await requestCalendarSync(target.id).catch(() => null);
        if (accountType === 'LOCAL') {
          wave.sync = 'device';
          await writeHistory(store, saved).catch(() => {});
        }
      }
      return rearmRemindersIn(store, saved, false);
    });
    applyReminderResult(result);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    return result.history.find((w) => w.id === waveId) ?? null;
  }, [applyReminderResult]);

  const createWave = useCallback(async (input: NewWave): Promise<Wave | null> => {
    if (!initialized || busyCreating.current) return null;
    busyCreating.current = true;
    const localFallback = async (title: string, message: string, variant: 'warning' | 'error') => {
      const choice = await showDialog({
        title, message, variant, actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' }, { key: 'local', label: 'Enregistrer dans l’appli' }],
      });
      return choice === 'local' ? insertWave(input, null) : null;
    };
    try {
      const existing = history.find((w) => w.key === dayKey(input.j0) && w.speciesId === input.species.id);
      if (existing) {
        const choice = await showDialog({
          title: 'Vague déjà ajoutée', variant: 'confirmation',
          message: `Le lot ${shortName(input.species)} du ${formatDay(input.j0)} existe déjà (ajouté le ${new Date(existing.addedAt).toLocaleDateString('fr-FR')}). L’ajouter quand même ?`,
          actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' }, { key: 'add', label: 'Oui, en double' }],
        });
        if (choice !== 'add') return null;
      }
      // Pas encore de destination : proposer le choix si des agendas existent.
      if (!dest && perm === 'granted' && calendars.length > 0) {
        setMenuOpen(true);
        return null;
      }
      if (dest?.kind === 'calendar') {
        if (perm !== 'granted' && !(await requestCalendarAccess())) {
          return await localFallback('Pas d’accès à l’agenda', 'Voulez-vous enregistrer la vague dans l’appli uniquement ? Vous pourrez l’exporter en .ics.', 'warning');
        }
        try {
          return await insertWave(input, dest);
        } catch (e) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          return await localFallback('Impossible d’écrire dans l’agenda', `${(e as Error)?.message ?? e}\n\nEnregistrer la vague dans l’appli uniquement ?`, 'error');
        }
      }
      return await insertWave(input, null);
    } catch (error) {
      showStorageError(error);
      return null;
    } finally {
      busyCreating.current = false;
    }
  }, [calendars.length, dest, history, initialized, insertWave, perm, requestCalendarAccess, showDialog, showStorageError]);

  // ---- Suppression ----------------------------------------------------------------
  const removeWave = useCallback(async (w: Wave) => {
    // M5 : une vague liée à un lot du stock n’est pas supprimable (le journal serait perdu).
    // Vérifié avant toute confirmation et avant de toucher à l’agenda.
    try {
      if ((await loadWaveStock(w.id)).lot) {
        await showDialog({
          title: 'Vague liée au stock', variant: 'warning',
          message: 'Cette vague est liée à un lot de poussins du stock. Elle ne peut pas être supprimée, car l’historique du lot (entrées, ventes, décès) serait perdu. Le lot reste consultable et peut être archivé une fois épuisé.',
        });
        return false;
      }
    } catch (error) {
      showStorageError(error);
      return false;
    }
    const inCal = w.destination === 'calendar' && w.events.length > 0 && w.sync !== 'missing';
    const choice = await showDialog({
      title: `Supprimer le lot du ${formatDay(w.j0)} ?`, variant: 'destructive',
      message: inCal
        ? `Le suivi, les éclosions et l’historique des bilans seront supprimés. Les rappels Eier seront annulés. Supprimer aussi les événements de l’agenda (${w.events.length}) ?`
        : 'Le suivi, les éclosions et l’historique des bilans seront supprimés. Les rappels Eier seront annulés.' +
          (w.exportedAt || w.events.length ? ' Les événements déjà écrits ou importés restent dans votre agenda.' : ''),
      actions: [
        { key: 'cancel', label: 'Annuler', tone: 'secondary' },
        ...(inCal ? [{ key: 'keep', label: 'Garder dans l’agenda', tone: 'secondary' as const }] : []),
        { key: 'delete', label: inCal ? 'Supprimer de l’agenda' : 'Supprimer', tone: 'destructive' },
      ],
    });
    if (choice !== 'delete' && choice !== 'keep') return false;
    try {
      const result = await withStorage(async (store) => {
        const current = await readHistory(store);
        const wave = current.find((x) => x.id === w.id);
        if (!wave) return { history: current, status: 'ok' } as const;
        if ((await store.stock?.waveStock(w.id))?.lot) throw new Error('Cette vague est liée à un lot de poussins du stock. Elle ne peut pas être supprimée.');
        if (choice === 'delete' && inCal) await deleteEvents(wave.events.map((e) => e.eventId));
        const remaining = await writeHistory(store, current.filter((x) => x.id !== w.id));
        return rearmRemindersIn(store, remaining, false);
      });
      // Le brouillon d’une vague supprimée ne peut être repris par aucune autre.
      clearDrafts(`${w.id}/`);
      applyReminderResult(result);
      return true;
    } catch (error) {
      showStorageError(error);
      return false;
    }
  }, [applyReminderResult, showDialog, showStorageError]);

  const restored = (result: RestoreResult) => {
    if (!result.changed) return;
    // Les données sont remplacées : aucun brouillon ni écran ne doit viser une vague disparue.
    clearDrafts();
    applyReminderResult(result);
    applyPref(result.preferences.appearance);
    setDefaultMin(result.preferences.defaultReminderMinutes);
    setMenuOpen(false);
    onRestored?.();
  };

  const destinationLabel = dest?.kind === 'calendar' ? dest.account || dest.title : 'Sur ce téléphone uniquement';
  const destinationIsGoogle = dest?.kind === 'calendar' && isGoogleType(calendars.find((c) => c.id === dest.id)?.accountType);
  const whereLabel = useCallback((wave: Wave) => wave.destination === 'calendar'
    ? `${isGoogleType(calendars.find((x) => x.id === wave.calendarId)?.accountType) ? 'Google Agenda' : "l'agenda"} · ${wave.calendarAccount || wave.calendarTitle || ''}`
    : '', [calendars]);
  const editReminder = useCallback((wave: Wave) => setTimeEdit({ waveId: wave.id, minutes: waveReminderMinutes(wave) }), []);

  const value = useMemo<AppValue>(() => ({
    initialized, history, today, dashboard, dashboardStatus, dashboardError, retryDashboard, stockAttention, revision, dataChanged, applyReminderResult,
    openSettings, editReminder, exportWaves, removeWave, createWave, destination: dest, destinationLabel, destinationIsGoogle, whereLabel, notificationsOn: notifOk,
    enableNotifications, defaultReminderMinutes: defaultMin, forceStopAt, dismissForceStop, showStorageError,
  }), [initialized, history, today, dashboard, dashboardStatus, dashboardError, retryDashboard, stockAttention, revision, dataChanged, applyReminderResult, openSettings, editReminder, exportWaves,
    removeWave, createWave, dest, destinationLabel, destinationIsGoogle, whereLabel, notifOk, enableNotifications, defaultMin,
    forceStopAt, dismissForceStop, showStorageError]);

  return (
    <AppCtx.Provider value={value}>
      {children}
      {timeEdit && (
        <DateTimePicker
          value={new Date(2000, 0, 1, Math.floor(timeEdit.minutes / 60), timeEdit.minutes % 60)}
          mode="time"
          is24Hour
          display="default"
          onChange={(e, d) => onTimePicked(e, d).catch(showStorageError)}
        />
      )}
      <SettingsSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        permission={perm}
        calendars={calendars}
        destination={dest}
        waveCount={history.length}
        restoredPending={history.filter((wave) => wave.restored && wave.destination === 'local').length}
        onCalendarTransfer={replaceHistory}
        onChoose={(d) => {
          (async () => {
            await saveDestination(d);
            if (!dest) setMenuOpen(false); // premier choix : on revient tout de suite à l’écran
            setDest(d);
            Haptics.selectionAsync();
          })().catch(showStorageError);
        }}
        onAskPermission={async () => {
          if (perm === 'blocked') return openPhoneSettings('L’accès à l’agenda');
          await requestCalendarAccess();
        }}
        onAddAccount={async () => {
          setMenuOpen(false);
          try {
            await Linking.sendIntent('android.settings.ADD_ACCOUNT_SETTINGS');
          } catch {
            Linking.openSettings();
          }
        }}
        onExport={() => {
          setMenuOpen(false);
          void exportWaves(history);
        }}
        reminderMinutes={defaultMin}
        onReminderChange={(m) => {
          (async () => {
            await setReminderMinutes(m);
            setDefaultMin(m);
            Haptics.selectionAsync();
          })().catch(showStorageError);
        }}
        keepAliveOn={keepAliveOn ?? false}
        onKeepAlive={(on) => {
          setKeepAliveOn(on);
          setKeepAlivePref(on).catch(showStorageError);
          Haptics.selectionAsync();
        }}
        batteryOk={batteryOk}
        onBattery={() => {
          if (!requestIgnoreBatteryOptimizations()) void openPhoneSettings('L’arrière-plan');
        }}
        autostart={hasAutostartSettings()}
        onAutostart={openAutostartSettings}
        onTest={async () => {
          const ok = await scheduleTestNotification();
          void showDialog({
            title: ok ? 'Notification d’essai dans 1 minute' : 'Notifications désactivées',
            variant: ok ? 'info' : 'warning',
            message: ok
              ? 'Fermez Eier comme d’habitude. Si la notification « Test Eier réussi » arrive, les rappels fonctionnent appli fermée.'
              : 'Autorisez d’abord les notifications d’Eier.',
          });
        }}
        notificationsOn={notifOk}
        onEnableNotifications={enableNotifications}
        onRestored={restored}
        reminderStatus={reminderStatus}
        onRetryReminders={async () => {
          const result = await rearmReminders();
          applyReminderResult(result);
          return result.status;
        }}
      />
    </AppCtx.Provider>
  );
}
