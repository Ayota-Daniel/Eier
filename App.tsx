import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  LayoutAnimation,
  Linking,
  Platform,
  Pressable,
  FlatList,
  View,
} from 'react-native';
import { StatusBar, setStatusBarStyle } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as SystemUI from 'expo-system-ui';

import {
  Day,
  dayFromDate,
  dayKey,
  dayToLocalDate,
  formatDay,
  formatDayLong,
  formatTime,
  DEFAULT_REMINDER_MINUTES,
} from './src/lib/stages';
import {
  getKeepAlivePref,
  getReminderMinutes,
  getSeenExit,
  setKeepAlivePref,
  setReminderMinutes,
  setSeenExit,
} from './src/lib/settings';
import {
  CalendarOption,
  addWaveToCalendar,
  askPermission,
  deleteEvents,
  hasPermission,
  isGoogleType,
  listWritableCalendars,
} from './src/lib/calendar';
import { shareIcs } from './src/lib/ics';
import {
  Destination,
  Wave,
  loadDestination,
  loadHistory,
  loadLastSpecies,
  newWaveId,
  saveDestination,
  readHistory,
  updateWaves,
  waveReminderMinutes,
  writeHistory,
  saveLastSpecies,
} from './src/lib/storage';
import {
  askNotificationPermission,
  notificationsAllowed,
  scheduleTestNotification,
  setupNotifications,
} from './src/lib/notifications';
import {
  checkPendingSyncs,
  refreshPendingSyncs,
  registerSyncTask,
  rearmReminders,
  rearmRemindersIn,
  type ReminderResult,
  keepAliveText,
  setWaveReminder,
  syncCalendarReminders,
} from './src/lib/sync';
import {
  getLastExit,
  hasAutostartSettings,
  isIgnoringBatteryOptimizations,
  openAutostartSettings,
  requestCalendarSync,
  requestIgnoreBatteryOptimizations,
  setKeepAlive,
} from './modules/eier-sync';
import { DialogProvider, useDialog } from './src/components/AppDialog';
import { SettingsSheet } from './src/components/SettingsSheet';
import { StatsSheet } from './src/components/StatsSheet';
import { createLayoutCache, waveIndex } from './src/lib/waveList';
import { clearDrafts } from './src/lib/drafts';
import { SpeciesCard, SpeciesSheet } from './src/components/SpeciesPicker';
import { DEFAULT_SPECIES_ID, Species, getSpecies, shortName, speciesForWave } from './src/lib/species';
import { WaveCard } from './src/components/WaveCard';
import { AddedSheet } from './src/components/AddedSheet';
import { Text, TextInput } from './src/components/ui';
import { ThemeProvider, themedStyles, useTheme } from './src/theme';
import { withStorage } from './src/lib/persistence';
import type { RestoreResult } from './src/lib/backupService';
import type { ReminderStatus } from './src/lib/reminderPlan';
import { parseEggCount } from './src/lib/tracking';

type PermState = 'unknown' | 'granted' | 'denied' | 'blocked';

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <DialogProvider><Main /></DialogProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Main() {
  const { c: C, mode, applyPref } = useTheme();
  const showDialog = useDialog();
  const showStorageError = useCallback((error: unknown) => {
    void showDialog({ title: 'Opération impossible', variant: 'error', message: error instanceof Error ? error.message : 'Impossible d’accéder aux données d’Eier.' });
  }, [showDialog]);
  const s = useStyles();
  const [j0, setJ0] = useState<Day>(() => dayFromDate(new Date()));
  const [showPicker, setShowPicker] = useState(false);
  const [speciesId, setSpeciesId] = useState(DEFAULT_SPECIES_ID);
  const [speciesOpen, setSpeciesOpen] = useState(false);
  const [perm, setPerm] = useState<PermState>('unknown');
  const [notifOk, setNotifOk] = useState(true);
  const [dest, setDest] = useState<Destination | null>(null);
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  /** Heure proposée pour les nouvelles vagues (Réglages) et heure choisie pour la prochaine vague. */
  const [defaultMin, setDefaultMin] = useState(DEFAULT_REMINDER_MINUTES);
  const [waveMin, setWaveMin] = useState(DEFAULT_REMINDER_MINUTES);
  const [eggCount, setEggCount] = useState('');
  /** Sélecteur d'heure ouvert : pour la prochaine vague, ou pour une vague existante. */
  const [timeEdit, setTimeEdit] = useState<{ waveId: string | null; minutes: number } | null>(null);
  const [keepAliveOn, setKeepAliveOn] = useState<boolean | null>(null);
  const [batteryOk, setBatteryOk] = useState(true);
  const [forceStopAt, setForceStopAt] = useState<number | null>(null);
  const [history, setHistory] = useState<Wave[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const addingWave = useRef(false);
  const [initialized, setInitialized] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus>('ok');
  const [appActive, setAppActive] = useState(true);
  const [added, setAdded] = useState<Wave | null>(null);
  const listRef = useRef<FlatList<Wave>>(null);
  // Hauteurs mesurées des cartes : la liste peut viser une vague jamais affichée.
  const [layouts] = useState(createLayoutCache);
  const applyReminderResult = useCallback((result: ReminderResult) => {
    setHistory(result.history);
    setReminderStatus(result.status);
  }, []);

  const onRestored = (result: RestoreResult) => {
    if (!result.changed) return;
    clearDrafts();
    applyReminderResult(result);
    applyPref(result.preferences.appearance);
    setDefaultMin(result.preferences.defaultReminderMinutes);
    setWaveMin(result.preferences.defaultReminderMinutes);
    setSpeciesId(result.preferences.lastSpeciesId ?? DEFAULT_SPECIES_ID);
    setExpanded(new Set());
    setAdded(null);
  };

  const today = dayFromDate(new Date());
  const isToday = dayKey(j0) === dayKey(today);
  const species = getSpecies(speciesId);
  const existing = history.find((w) => w.key === dayKey(j0) && w.speciesId === species.id);
  const pendingCount = history.filter((w) => w.sync === 'pending').length;
  const destLabel =
    dest?.kind === 'calendar' ? dest.account || dest.title : 'Sur ce téléphone uniquement';
  const destIsGoogle =
    dest?.kind === 'calendar' && isGoogleType(calendars.find((c) => c.id === dest.id)?.accountType);

  // Fond de la fenêtre native (visible pendant les transitions) aux couleurs du thème
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(C.bg).catch(() => {});
    // Android réapplique le style de la barre d'état après le changement de thème : on repasse derrière.
    const t = setTimeout(() => setStatusBarStyle(mode === 'dark' ? 'light' : 'dark'), 400);
    return () => clearTimeout(t);
  }, [C.bg, mode]);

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
      setWaveMin(def);
      setKeepAliveOn(await getKeepAlivePref());
      setBatteryOk(isIgnoringBatteryOptimizations());
      // Eier a-t-il été arrêté de force depuis la dernière fois ? (alarmes effacées)
      const exit = getLastExit();
      // (on ne signale que les arrêts récents : pas ceux d'avant l'installation de cette version)
      const recent = exit ? Date.now() - exit.timestamp < 3 * 24 * 3600 * 1000 : false;
      if (exit?.forceStop && recent && exit.timestamp > (await getSeenExit())) setForceStopAt(exit.timestamp);
      const lastSp = await loadLastSpecies();
      if (lastSp) setSpeciesId(getSpecies(lastSp).id);
      const saved = await loadDestination();

      // 1) Agenda (comme demandé : au premier lancement)
      const granted = await requestCalendarAccess();
      let list: CalendarOption[] = [];
      if (granted) list = await refreshCalendars();

      // 2) Notifications (Android 13+)
      const n = await askNotificationPermission();
      setNotifOk(n.granted);

      // Destination enregistrée encore valide ?
      if (saved?.kind === 'calendar' && !(granted && list.find((c) => c.id === saved.id))) {
        setDest(null);
      } else {
        setDest(saved);
      }
      if (!saved && granted && list.length > 0) setMenuOpen(true); // choisir son compte
      if (!saved && !granted) setDest({ kind: 'local' });

      // Alarmes des événements d'agenda alignées sur l'heure de chaque vague (anciennes vagues…)
      await syncCalendarReminders(granted);
      // Réarmer toutes les notifications (Android peut les avoir effacées)
      applyReminderResult(await rearmReminders());

      await registerSyncTask();
      const r = await refreshPendingSyncs();
      setHistory(r.history);
      setInitialized(true);
    })().catch(showStorageError);
  }, [applyReminderResult, requestCalendarAccess, refreshCalendars, showStorageError]);

  // ---- Retour dans l’appli et suivi de la synchro ------------------------------
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state !== 'active' || !initialized) return;
      (async () => {
        setNotifOk(await notificationsAllowed());
        setBatteryOk(isIgnoringBatteryOptimizations());
        const granted = await hasPermission();
        if (granted) {
          setPerm('granted');
          await refreshCalendars();
        }
        await syncCalendarReminders(granted);
        applyReminderResult(await rearmReminders());
        setHistory((await checkPendingSyncs()).history);
      })().catch(showStorageError);
    });
    return () => sub.remove();
  }, [applyReminderResult, initialized, refreshCalendars, showStorageError]);

  useEffect(() => {
    if (!appActive || pendingCount === 0 || !initialized) return;
    const t = setInterval(() => {
      checkPendingSyncs().then((r) => {
        if (r.changed) {
          setHistory(r.history);
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }).catch(() => { /* Un nouvel essai aura lieu au prochain cycle. */ });
    }, 5000);
    return () => clearInterval(t);
  }, [appActive, initialized, pendingCount]);

  // ---- Menu agenda ------------------------------------------------------------
  const openSettings = async (what: string) => {
    const choice = await showDialog({
      title: `${what} refusé`, variant: 'warning', message: "Autorisez-le dans les paramètres de l’application Eier.",
      actions: [{ key: 'cancel', label: 'Plus tard', tone: 'secondary' }, { key: 'settings', label: 'Ouvrir les paramètres' }],
    });
    if (choice === 'settings') await Linking.openSettings();
  };

  const onAskPermission = async () => {
    if (perm === 'blocked') return openSettings("L'accès à l'agenda");
    await requestCalendarAccess();
  };

  const onChoose = async (d: Destination) => {
    await saveDestination(d);
    if (!dest) setMenuOpen(false); // premier choix : on revient tout de suite à l'écran principal
    setDest(d);
    Haptics.selectionAsync();
  };

  const enableNotifications = async () => {
    const r = await askNotificationPermission();
    setNotifOk(r.granted);
    if (r.granted) applyReminderResult(await rearmReminders());
    else if (!r.canAskAgain) openSettings('Les notifications');
  };

  // ---- Heure de la notification ------------------------------------------------
  /** Réglages : heure proposée pour les nouvelles vagues (les vagues existantes gardent la leur). */
  const onDefaultChange = async (m: number) => {
    await setReminderMinutes(m);
    setDefaultMin(m);
    setWaveMin(m);
    Haptics.selectionAsync();
  };

  /** Sélecteur d'heure : prochaine vague, ou vague existante (agenda + notifications de cette vague). */
  const onTimePicked = async (e: DateTimePickerEvent, d?: Date) => {
    const target = timeEdit;
    setTimeEdit(null);
    if (!target || e.type !== 'set' || !d) return;
    const m = d.getHours() * 60 + d.getMinutes();
    Haptics.selectionAsync();
    if (target.waveId === null) return setWaveMin(m);
    if (m === target.minutes) return;
    applyReminderResult(await setWaveReminder(target.waveId, m, perm === 'granted'));
  };

  // ---- Fiabilité : veille en arrière-plan ---------------------------------------
  useEffect(() => {
    if (keepAliveOn !== null) setKeepAlive(keepAliveOn, keepAliveText(history));
  }, [keepAliveOn, history]);

  const onKeepAlive = async (on: boolean) => {
    setKeepAliveOn(on);
    await setKeepAlivePref(on);
    Haptics.selectionAsync();
  };

  const dismissForceStop = () => {
    if (forceStopAt) setSeenExit(forceStopAt).catch(showStorageError);
    setForceStopAt(null);
  };

  const onAddAccount = async () => {
    setMenuOpen(false);
    try {
      await Linking.sendIntent('android.settings.ADD_ACCOUNT_SETTINGS');
    } catch {
      Linking.openSettings();
    }
  };

  // ---- Export .ics --------------------------------------------------------------
  const exportWaves = async (waves: Wave[]) => {
    try {
      await shareIcs(waves.map((w) => ({ j0: w.j0, species: speciesForWave(w), reminderMinutes: waveReminderMinutes(w) })));
      const ids = new Set(waves.map((w) => w.id));
      const now = new Date().toISOString();
      setHistory(await updateWaves((w) => (ids.has(w.id) ? { ...w, exportedAt: now } : w)));
    } catch (e) {
      void showDialog({ title: 'Export impossible', message: String((e as Error)?.message ?? e), variant: 'error' });
    }
  };

  // ---- Ajout d'une vague -------------------------------------------------------
  const confirmDuplicate = async () => {
    if (!existing) return true;
    return await showDialog({
      title: 'Vague déjà ajoutée', variant: 'confirmation',
      message: `Le lot ${shortName(species)} du ${formatDay(j0)} existe déjà (ajouté le ${new Date(existing.addedAt).toLocaleDateString('fr-FR')}). L’ajouter quand même ?`,
      actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' }, { key: 'add', label: 'Oui, en double' }],
    }) === 'add';
  };

  const createWave = async (target: Extract<Destination, { kind: 'calendar' }> | null, initialEggCount: number | undefined) => {
    const waveId = newWaveId();
    const result = await withStorage(async (store) => {
      const history = await readHistory(store);
      const events = target ? await addWaveToCalendar(target.id, j0, species, waveMin) : [];
      const wave: Wave = {
        id: waveId, key: dayKey(j0), j0, speciesId: species.id, days: species.days, until: species.until, initialEggCount,
        reminderMinutes: waveMin, addedAt: new Date().toISOString(),
        destination: target ? 'calendar' : 'local', events, sync: target ? 'pending' : 'local',
      };
      if (target) {
        wave.calendarReminderMinutes = waveMin;
        wave.calendarId = target.id;
        wave.calendarTitle = target.title;
        wave.calendarAccount = target.account;
      }
      let saved: Wave[];
      try {
        saved = await writeHistory(store, [...history, wave]);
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
          // L’ajout a déjà réussi. Le suivi pourra confirmer l’agenda local si cette écriture échoue.
          await writeHistory(store, saved).catch(() => {});
        }
      }
      return rearmRemindersIn(store, saved, false);
    });
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    applyReminderResult(result);
    setEggCount('');
    setExpanded(new Set([waveId]));
    setAdded(result.history.find((w) => w.id === waveId) ?? null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const confirmLocalFallback = async (title: string, message: string, variant: 'warning' | 'error', count: number | undefined) => {
    const choice = await showDialog({
      title, message, variant, actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' }, { key: 'local', label: 'Enregistrer dans l’appli' }],
    });
    if (choice === 'local') await createWave(null, count);
  };

  const addWave = async () => {
    if (!initialized || addingWave.current) return;
    Keyboard.dismiss();
    addingWave.current = true;
    setBusy(true);
    try {
      const count = eggCount.trim() ? parseEggCount(eggCount, 1) : undefined;
      if (!(await confirmDuplicate())) return;
      // Pas encore de destination : proposer le choix si des agendas existent.
      if (!dest && perm === 'granted' && calendars.length > 0) return setMenuOpen(true);
      if (dest?.kind === 'calendar') {
        if (perm !== 'granted' && !(await requestCalendarAccess())) {
          return await confirmLocalFallback(
            "Pas d’accès à l’agenda", "Voulez-vous enregistrer la vague dans l’appli uniquement ? Vous pourrez l’exporter en .ics.", 'warning', count,
          );
        }
        try {
          await createWave(dest, count);
        } catch (e) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          await confirmLocalFallback(
            "Impossible d’écrire dans l’agenda", `${(e as Error)?.message ?? e}\n\nEnregistrer la vague dans l’appli uniquement ?`, 'error', count,
          );
        }
      } else {
        await createWave(null, count);
      }
    } catch (error) {
      showStorageError(error);
    } finally {
      addingWave.current = false;
      setBusy(false);
    }
  };

  // ---- Historique ---------------------------------------------------------------
  /**
   * Fait défiler jusqu’à une vague, même si sa carte n’est pas encore montée : un premier
   * passage vise la position estimée, le second, une fois la zone mesurée, la position exacte.
   */
  const scrollToWave = (id: string) => {
    const index = waveIndex(history, id);
    if (index < 0) return;
    listRef.current?.scrollToIndex({ index, viewOffset: 12, animated: false });
    setTimeout(() => listRef.current?.scrollToIndex({ index, viewOffset: 12, animated: true }), 300);
  };

  const toggle = (id: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const drop = async (waveId: string, alsoCalendar: boolean) => {
    const result = await withStorage(async (store) => {
      const history = await readHistory(store);
      const wave = history.find((w) => w.id === waveId);
      if (!wave) return { history, status: 'ok' } as const;
      if (alsoCalendar) await deleteEvents(wave.events.map((e) => e.eventId));
      const remaining = await writeHistory(store, history.filter((w) => w.id !== waveId));
      return rearmRemindersIn(store, remaining, false);
    });
    clearDrafts(`${waveId}/`);
    layouts.forget(waveId);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    applyReminderResult(result);
  };

  const removeWave = async (w: Wave) => {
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
    if (choice === 'delete' || choice === 'keep') await drop(w.id, choice === 'delete' && inCal);
  };

  // ---- Date ------------------------------------------------------------------------
  const onDateChange = (e: DateTimePickerEvent, date?: Date) => {
    setShowPicker(Platform.OS === 'ios');
    if (e.type === 'set' && date) setJ0(dayFromDate(date));
  };

  // ---- Rendu -----------------------------------------------------------------------
  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      {/* En-tête */}
      <View style={s.header}>
        <Text style={s.logo}>🥚</Text>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Eier</Text>
          <Text style={s.subtitle}>Rappels d’incubation</Text>
        </View>
        <Pressable
          onPress={() => setStatsOpen(true)}
          style={({ pressed }) => [s.settingsBtn, pressed && s.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Statistiques de production"
          hitSlop={8}
        >
          <Icon name="chart-box-outline" size={28} color={C.text} />
        </Pressable>
        <Pressable
          onPress={async () => {
            if (perm === 'granted') await refreshCalendars();
            setNotifOk(await notificationsAllowed());
            setMenuOpen(true);
          }}
          style={({ pressed }) => [s.settingsBtn, pressed && s.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Réglages : agenda, heure de la notification, mode sombre"
          hitSlop={8}
        >
          <Icon name="cog-outline" size={28} color={C.text} />
        </Pressable>
      </View>

      {/* Liste virtualisée : seules les cartes proches de l’écran sont montées (M4R). */}
      <FlatList
        ref={listRef}
        data={history}
        keyExtractor={(w) => w.id}
        contentContainerStyle={s.scroll}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        getItemLayout={(data, index) => layouts.layout(data as Wave[], index)}
        extraData={expanded}
        ListHeaderComponent={<View onLayout={(e) => layouts.measureHeader(e.nativeEvent.layout.height)}>
            {/* Date J0 */}
            <Text style={s.label}>Mise en incubateur (J0)</Text>
            <Pressable
              onPress={() => setShowPicker(true)}
              style={({ pressed }) => [s.dateBtn, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Date de mise en incubateur : ${formatDayLong(j0)}. Toucher pour changer.`}
            >
              <Text style={s.dateBig}>{formatDay(j0)}</Text>
              <Text style={s.dateSmall}>
                {isToday ? 'Aujourd’hui · ' : ''}
                {formatDayLong(j0)}
              </Text>
              <Text style={s.dateHint}>Toucher pour changer</Text>
            </Pressable>
            {!isToday && (
              <Pressable onPress={() => setJ0(today)} hitSlop={12} style={s.todayLink}>
                <Text style={s.todayLinkText}>↺ Revenir à aujourd’hui</Text>
              </Pressable>
            )}
            {showPicker && (
              <DateTimePicker
                value={dayToLocalDate(j0)}
                mode="date"
                display={Platform.OS === 'ios' ? 'inline' : 'default'}
                onChange={onDateChange}
              />
            )}

            <SpeciesCard species={species} j0={j0} onPress={() => setSpeciesOpen(true)} />

            {/* Heure du rappel de la prochaine vague */}
            <Pressable
              onPress={() => setTimeEdit({ waveId: null, minutes: waveMin })}
              style={({ pressed }) => [s.timeRow, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Heure du rappel : ${formatTime(waveMin)}. Toucher pour changer.`}
            >
              <Icon name="bell-ring-outline" size={26} color={C.text} />
              <View style={{ flex: 1 }}>
                <Text style={s.timeLabel}>Heure du rappel</Text>
                <Text style={s.timeHint}>Le jour de chaque étape de cette vague</Text>
              </View>
              <View style={s.timePill}>
                <Text style={s.timeValue}>{formatTime(waveMin)}</Text>
              </View>
            </Pressable>
            {timeEdit && (
              <DateTimePicker
                value={new Date(2000, 0, 1, Math.floor(timeEdit.minutes / 60), timeEdit.minutes % 60)}
                mode="time"
                is24Hour
                display="default"
                onChange={(e, d) => onTimePicked(e, d).catch(showStorageError)}
              />
            )}

            <View style={s.eggCountCard}>
              <Text style={s.timeLabel}>Nombre d’œufs</Text>
              <TextInput value={eggCount} onChangeText={setEggCount} editable={!busy} inputMode="numeric"
                accessibilityLabel="Nombre d’œufs" placeholder="Facultatif" placeholderTextColor={C.muted} style={s.eggCountInput} />
            </View>

            {forceStopAt !== null && (
              <View style={s.stopCard}>
                <View style={s.stopHead}>
                  <Icon name="alert-circle-outline" size={24} color={C.warnText} />
                  <Text style={s.stopTitle}>Eier a été fermé par le téléphone</Text>
                </View>
                <Text style={s.stopText}>
                  {dest?.kind === 'local'
                    ? 'Votre téléphone a fermé Eier (nettoyeur ou applis récentes balayées) et ses notifications ont été effacées. Elles viennent d’être reprogrammées. Pour ne rien manquer, enregistrez vos vagues dans l’agenda : ses rappels sonnent même quand Eier est fermé.'
                    : 'Votre téléphone a fermé Eier (nettoyeur ou applis récentes balayées) et ses notifications ont été effacées. Elles viennent d’être reprogrammées. Les rappels de votre agenda, eux, sonnent toujours. Si les notifications d’Eier vous manquent, vous pouvez régler le téléphone.'}
                </Text>
                <View style={s.stopBtns}>
                  <Pressable
                    onPress={() => {
                      dismissForceStop();
                      setMenuOpen(true);
                    }}
                    style={({ pressed }) => [s.stopBtn, s.stopBtnMain, pressed && s.pressed]}
                    accessibilityRole="button"
                  >
                    <Text style={[s.stopBtnText, { color: C.onPrimary }]}>Régler</Text>
                  </Pressable>
                  <Pressable onPress={dismissForceStop} style={({ pressed }) => [s.stopBtn, pressed && s.pressed]} accessibilityRole="button">
                    <Text style={s.stopBtnText}>Plus tard</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* Bouton principal */}
            <Pressable
              onPress={addWave}
              disabled={busy || !initialized}
              style={({ pressed }) => [s.primary, (pressed || busy) && s.primaryPressed]}
              accessibilityRole="button"
            >
              {busy ? (
                <ActivityIndicator color={C.onPrimary} size="large" />
              ) : (
                <Text style={s.primaryText}>Ajouter une vague d’incubation</Text>
              )}
            </Pressable>
            <Pressable onPress={() => setMenuOpen(true)} style={s.destRow} hitSlop={8}>
              <Icon
                name={destIsGoogle ? 'google' : dest?.kind === 'calendar' ? 'calendar-outline' : 'cellphone'}
                size={16}
                color={C.muted}
              />
              <Text style={s.destText} numberOfLines={1}>
                {dest?.kind === 'calendar' ? `${destIsGoogle ? 'Google Agenda' : 'Agenda'} · ${destLabel}` : destLabel}
              </Text>
            </Pressable>

            {!notifOk && (
              <Pressable
                onPress={() => enableNotifications().catch(showStorageError)}
                style={s.notifWarn}
              >
                <Icon name="bell-off-outline" size={22} color={C.warnText} />
                <Text style={s.notifWarnText}>
                  Notifications désactivées : vous ne serez pas prévenu le jour J. Toucher pour activer.
                </Text>
              </Pressable>
            )}

            {/* Vagues */}
            <Text style={[s.label, { marginTop: 30 }]}>Mes vagues</Text>
        </View>}
        ListEmptyComponent={<Text style={s.empty}>Aucune vague pour l’instant.</Text>}
        renderItem={({ item: w }) => (
          <View onLayout={(e) => layouts.measure(w.id, e.nativeEvent.layout.height)}>
          <WaveCard
            wave={w}
            reminderLabel={formatTime(waveReminderMinutes(w))}
            onEditReminder={() => setTimeEdit({ waveId: w.id, minutes: waveReminderMinutes(w) })}
            today={today}
            expanded={expanded.has(w.id)}
            onToggle={() => toggle(w.id)}
            onExport={() => exportWaves([w])}
            onDelete={() => removeWave(w).catch(showStorageError)}
            onReminders={applyReminderResult}
          />
          </View>
        )}
      />

      <SpeciesSheet
        visible={speciesOpen}
        selectedId={species.id}
        onClose={() => setSpeciesOpen(false)}
        onSelect={(sp: Species) => {
          setSpeciesId(sp.id);
          saveLastSpecies(sp.id).catch(showStorageError);
          setSpeciesOpen(false);
          Haptics.selectionAsync();
        }}
      />

      <AddedSheet
        wave={added}
        reminderLabel={added ? formatTime(waveReminderMinutes(added)) : ''}
        whereLabel={
          added?.destination === 'calendar'
            ? `${isGoogleType(calendars.find((x) => x.id === added.calendarId)?.accountType) ? 'Google Agenda' : "l'agenda"} · ${added.calendarAccount || added.calendarTitle || ''}`
            : ''
        }
        onClose={() => setAdded(null)}
        onShowLot={() => {
          setAdded(null);
          const id = added?.id;
          if (id) setTimeout(() => scrollToWave(id), 350);
        }}
        onExport={() => {
          const w = added;
          setAdded(null);
          if (w) exportWaves([w]);
        }}
      />

      <StatsSheet
        visible={statsOpen}
        onClose={() => setStatsOpen(false)}
        onOpenWave={(id) => {
          setStatsOpen(false);
          setExpanded((current) => new Set(current).add(id));
          setTimeout(() => scrollToWave(id), 350);
        }}
      />

      <SettingsSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        permission={perm}
        calendars={calendars}
        destination={dest}
        waveCount={history.length}
        restoredPending={history.filter((wave) => wave.restored && wave.destination === 'local').length}
        onCalendarTransfer={setHistory}
        onChoose={(d) => onChoose(d).catch(showStorageError)}
        onAskPermission={onAskPermission}
        onAddAccount={onAddAccount}
        onExport={() => {
          setMenuOpen(false);
          exportWaves(history);
        }}
        reminderMinutes={defaultMin}
        onReminderChange={(m) => onDefaultChange(m).catch(showStorageError)}
        keepAliveOn={keepAliveOn ?? false}
        onKeepAlive={(on) => onKeepAlive(on).catch(showStorageError)}
        batteryOk={batteryOk}
        onBattery={() => {
          if (!requestIgnoreBatteryOptimizations()) openSettings("L'arrière-plan");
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
        onEnableNotifications={() => enableNotifications().catch(showStorageError)}
        onRestored={onRestored}
        reminderStatus={reminderStatus}
        onRetryReminders={async () => {
          const result = await rearmReminders();
          applyReminderResult(result);
          return result.status;
        }}
      />
    </SafeAreaView>
  );
}

const useStyles = themedStyles((C) => ({
  safe: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 18 },
  logo: { fontSize: 40 },
  title: { fontSize: 32, fontWeight: '800', color: C.text, letterSpacing: -0.5 },
  subtitle: { fontSize: 15, color: C.muted, marginTop: -2 },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.card,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginTop: 12,
    minHeight: 72,
  },
  timeLabel: { fontSize: 16, fontWeight: '800', color: C.text },
  eggCountCard: { backgroundColor: C.card, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10, gap: 3, marginTop: 10 },
  eggCountInput: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: C.border, borderRadius: 10, color: C.text, fontSize: 16 },
  timeHint: { fontSize: 13, color: C.muted, marginTop: 1 },
  timePill: { backgroundColor: C.primaryTint, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 },
  timeValue: { fontSize: 20, fontWeight: '800', color: C.link, fontVariant: ['tabular-nums'] },
  stopCard: { backgroundColor: C.warnBg, borderRadius: 20, padding: 16, marginTop: 16, gap: 8 },
  stopHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stopTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: C.warnText },
  stopText: { fontSize: 14, lineHeight: 20, color: C.warnText },
  stopBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  stopBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: C.warnText,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtnMain: { backgroundColor: C.primary, borderColor: C.primary },
  stopBtnText: { fontSize: 16, fontWeight: '800', color: C.warnText },
  settingsBtn: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },

  label: {
    fontSize: 14,
    fontWeight: '700',
    color: C.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  pressed: { opacity: 0.6 },

  dateBtn: {
    backgroundColor: C.card,
    borderRadius: 24,
    paddingVertical: 22,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: C.primarySoft,
  },
  dateBig: { fontSize: 44, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },
  dateSmall: { fontSize: 17, color: C.text, marginTop: 4, textAlign: 'center' },
  dateHint: { fontSize: 14, color: C.link, marginTop: 8, fontWeight: '700' },
  todayLink: { alignSelf: 'center', paddingVertical: 10 },
  todayLinkText: { color: C.link, fontSize: 16, fontWeight: '700' },


  primary: {
    backgroundColor: C.primary,
    borderRadius: 24,
    minHeight: 84,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    marginTop: 20,
    elevation: 3,
    shadowColor: C.dark ? '#000000' : C.primary,
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  primaryPressed: { backgroundColor: C.primaryDark },
  primaryText: { color: C.onPrimary, fontSize: 22, fontWeight: '800', textAlign: 'center' },
  destRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 },
  destText: { fontSize: 14, color: C.muted, flexShrink: 1 },

  notifWarn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.warnBg,
    borderRadius: 14,
    padding: 14,
    marginTop: 16,
  },
  notifWarnText: { flex: 1, color: C.warnText, fontSize: 14, fontWeight: '600' },

  empty: { fontSize: 16, color: C.muted, paddingVertical: 8 },
}));
