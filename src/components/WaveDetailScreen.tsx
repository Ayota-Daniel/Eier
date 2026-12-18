/**
 * Page détaillée d’une vague (M4UX), ouverte par son identifiant stable depuis l’accueil,
 * la liste, les statistiques ou la confirmation de création. Quatre sections : Résumé,
 * Incubation, Éclosion, Historique. Les règles métier restent celles des panneaux M2R/M3R.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, type ScrollViewInstance, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { actionDetail, actionTitle, STEP_EMOJI, STEP_LABEL, stepStatusText, waveStateText } from '../lib/actionText';
import type { ActionFocus, DailyAction, WaveOps, WaveSection } from '../lib/dailyActions';
import { eggBalance, hatchIndicators, type HatchCycle } from '../lib/hatching';
import { writeDraft } from '../lib/drafts';
import { loadHatching } from '../lib/hatchingService';
import { recetteFault } from '../lib/recetteFaults';
import { mirageRateText, percentText, REASON_TEXT } from '../lib/indicatorText';
import { speciesForWave, shortName, stageSpan } from '../lib/species';
import { dayKey, formatDay, formatDayShort, formatTime } from '../lib/stages';
import { waveReminderMinutes, type Wave } from '../lib/storage';
import type { Assessment, Tracking } from '../lib/tracking';
import { themedStyles, useTheme } from '../theme';
import { useApp } from './AppProvider';
import { useDialog } from './AppDialog';
import { IconButton } from './ScreenHeader';
import { SpeciesIcon } from './SpeciesIcon';
import { Text } from './ui';
import { useDraft } from './useDraft';
import { WaveHatchingPanel, type HatchingFocus } from './WaveHatchingPanel';
import { WaveTimeline } from './WaveTimeline';
import { WaveStockCard } from './stock/WaveStockCard';
import { WaveTrackingPanel } from './WaveTrackingPanel';

const SECTIONS: [WaveSection, string][] = [['summary', 'Résumé'], ['incubation', 'Incubation'], ['hatching', 'Éclosion'], ['history', 'Historique']];
const isSection = (value: unknown): value is WaveSection => SECTIONS.some(([key]) => key === value);
const FOCUS: ActionFocus[] = ['mirage1', 'mirage2', 'transfer', 'hatch', 'close', 'chronology'];
const isFocus = (value: unknown): value is ActionFocus => FOCUS.includes(value as ActionFocus);
const shortDay = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return formatDayShort({ year, month, day });
};

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

export function WaveDetailScreen() {
  const params = useLocalSearchParams<{ id: string; section?: string; focus?: string }>();
  const id = String(params.id);
  const app = useApp();
  const wave = app.history.find((w) => w.id === id);
  const s = useStyles();
  const { c } = useTheme();
  if (!wave) {
    return <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}>
      <View style={s.headRow}><IconButton icon="arrow-left" label="Retour" onPress={goBack} /></View>
      <View style={[s.card, { marginHorizontal: 20 }]}>
        {app.initialized ? <>
          <Text style={s.cardTitle}>Cette vague n’existe plus</Text>
          <Text style={s.muted}>Elle a été supprimée ou remplacée par une restauration de sauvegarde.</Text>
          <Pressable onPress={() => router.replace('/waves')} style={s.link} accessibilityRole="button"><Text style={s.linkText}>Voir mes vagues</Text></Pressable>
        </> : <ActivityIndicator color={c.link} accessibilityLabel="Chargement de la vague" />}
      </View>
    </SafeAreaView>;
  }
  return <WaveDetail key={wave.id} wave={wave} initialSection={isSection(params.section) ? params.section : null}
    initialFocus={isFocus(params.focus) ? params.focus : null} />;
}

function WaveDetail({ wave, initialSection, initialFocus }: { wave: Wave; initialSection: WaveSection | null; initialFocus: ActionFocus | null }) {
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const dialog = useDialog();
  const species = speciesForWave(wave);
  const ops = app.dashboard?.byWave.get(wave.id);
  // Onglet conservé par vague (brouillons M4R) ; une tâche ouverte impose sa section, une seule fois.
  useState(() => { if (initialSection) writeDraft(`${wave.id}/view/section`, initialSection); return null; });
  const [section, storeSection] = useDraft<WaveSection>(`${wave.id}/view/section`, 'summary');
  const [focus, setFocus] = useState<ActionFocus | null>(initialFocus);
  const [loaded, setLoaded] = useState<{ cycle: HatchCycle; tracking: Tracking; key: string } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cycle, setCycle] = useState<HatchCycle | null>(null);
  const [trackingRevision, setTrackingRevision] = useState(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const panelY = useRef(0);
  const scrolled = useRef(false);
  const today = app.today;

  // Résumé et historique : relus après chaque modification. Une erreur est affichée avec une
  // nouvelle tentative ; un résumé calculé sur d’anciennes données n’est pas présenté comme actuel.
  const dataKey = `${trackingRevision}/${app.revision}`;
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => {
      recetteFault('wave');
      return loadHatching(wave.id);
    }).then((value) => {
      if (!live) return;
      setLoaded({ cycle: value.cycle, tracking: value.tracking, key: dataKey });
      setCycle(value.cycle);
    }).catch((error: unknown) => {
      if (live) setFailure({ key: `${dataKey}#${attempt}`, message: error instanceof Error ? error.message : 'Lecture de la vague impossible.' });
    });
    return () => { live = false; };
  }, [wave.id, dataKey, attempt]);
  const current = loaded?.key === dataKey ? loaded : null;
  const loadError = failure?.key === `${dataKey}#${attempt}` ? failure.message : null;
  const retryLoad = useCallback(() => setAttempt((n) => n + 1), []);
  const opsReady = app.dashboardStatus === 'ready';

  const changeSection = (next: WaveSection, nextFocus: ActionFocus | null = null) => {
    scrolled.current = false;
    setFocus(nextFocus);
    storeSection(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const onFocusLayout = useCallback((y: number) => {
    if (scrolled.current) return;
    scrolled.current = true;
    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, panelY.current + y - 12), animated: true }), 50);
  }, []);
  const onSaved = useCallback(() => {
    setTrackingRevision((n) => n + 1);
    app.dataChanged();
  }, [app]);
  const onAssessments = useCallback((_: Assessment[] | null) => {}, []);
  // Le panneau d’éclosion publie son cycle ; `null` au démontage n’efface pas celui de la page.
  const onCycle = useCallback((next: HatchCycle | null) => { if (next) setCycle(next); }, []);

  const menu = async () => {
    const choice = await dialog({
      title: `${shortName(species)} · Lot ${formatDay(wave.j0)}`, variant: 'info',
      actions: [
        ...(!wave.closed && ops?.next ? [{ key: 'reminder', label: `Heure du rappel · ${formatTime(waveReminderMinutes(wave))}` }] : []),
        { key: 'export', label: 'Exporter en .ics' },
        { key: 'delete', label: 'Supprimer la vague', tone: 'destructive' as const },
        { key: 'cancel', label: 'Fermer', tone: 'secondary' as const },
      ],
    });
    if (choice === 'reminder') app.editReminder(wave);
    if (choice === 'export') await app.exportWaves([wave]);
    if (choice === 'delete' && await app.removeWave(wave)) goBack();
  };

  const total = ops ? Math.max(1, ops.steps[3] ? daysBetweenIso(wave.key, ops.steps[3].to) : 1) : 1;
  const priority = ops?.actions.slice().sort((a, b) => toneRank(a) - toneRank(b))[0];

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}>
      <View style={s.headRow}>
        <IconButton icon="arrow-left" label="Retour" onPress={goBack} />
        <SpeciesIcon id={species.id} size={44} />
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={1} accessibilityRole="header">Lot {formatDay(wave.j0)}</Text>
          <Text style={s.subtitle} numberOfLines={1}>{species.name}</Text>
        </View>
        <IconButton icon="dots-vertical" label="Actions : rappel, export, suppression" onPress={() => { void menu(); }} />
      </View>
      <View style={s.statusRow}>
        <View style={[s.chip, wave.closed ? { backgroundColor: c.successBg } : { backgroundColor: c.primaryTint }]}>
          <Text style={[s.chipText, { color: wave.closed ? c.success : c.link }]}>{waveStateText(ops)}</Text>
        </View>
        {ops && !wave.closed && ops.day >= 0 && <Text style={s.muted}>
          {ops.day <= total ? `J${ops.day} sur ${total}` : `Fin théorique J${total} dépassée`} · {wave.initialEggCount === undefined ? 'quantité inconnue' : `${wave.initialEggCount} œufs`}
        </Text>}
        {wave.closed && <Text style={s.muted}>{wave.initialEggCount === undefined ? 'Quantité initiale inconnue' : `${wave.initialEggCount} œufs au départ`}</Text>}
      </View>
      {ops && <View style={s.progress} accessibilityLabel={`Avancement ${Math.round(ops.progress * 100)} %`}>
        <View style={[s.progressValue, { width: `${Math.round(ops.progress * 100)}%` }, wave.closed && { backgroundColor: c.success }]} />
      </View>}
      <View style={s.tabs} accessibilityRole="tablist">
        {SECTIONS.map(([key, label]) => <Pressable key={key} onPress={() => changeSection(key)} accessibilityRole="tab" accessibilityState={{ selected: section === key }}
          style={[s.tab, section === key && s.tabOn]}>
          <Text style={[s.tabText, section === key && s.tabTextOn]} numberOfLines={1}>{label}</Text>
        </Pressable>)}
      </View>
      <ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {section === 'summary' && <Summary wave={wave} ops={ops} opsReady={opsReady} loaded={current} loadError={loadError} onRetry={retryLoad}
          priority={opsReady ? priority : undefined} today={dayKey(today)}
          onAction={(action) => changeSection(action.target.section, action.target.focus)} onSection={changeSection} />}
        {section === 'incubation' && <View onLayout={(e) => { panelY.current = e.nativeEvent.layout.y; }}>
          <WaveTrackingPanel wave={wave} today={today} cycle={cycle} onAssessmentsChange={onAssessments} onSaved={onSaved}
            focus={focus === 'mirage1' || focus === 'mirage2' ? focus : null} onFocusLayout={onFocusLayout} />
        </View>}
        {section === 'hatching' && <View onLayout={(e) => { panelY.current = e.nativeEvent.layout.y; }}>
          <WaveHatchingPanel wave={wave} today={today} trackingRevision={trackingRevision} onCycleChange={onCycle}
            onReminders={app.applyReminderResult} onSaved={onSaved}
            focus={focus === 'transfer' || focus === 'hatch' || focus === 'close' ? focus as HatchingFocus : null} onFocusLayout={onFocusLayout} />
        </View>}
        {section === 'history' && (loadError ? <LoadError message={loadError} onRetry={retryLoad} what="l’historique" />
          : current ? <WaveTimeline wave={wave} tracking={current.tracking} cycle={current.cycle} />
          : <ActivityIndicator color={c.link} accessibilityLabel="Chargement de l’historique" />)}
      </ScrollView>
    </SafeAreaView>
  );
}

const toneRank = (action: DailyAction) => ({ urgent: 0, normal: 1, info: 2 })[action.tone];
function daysBetweenIso(from: string, to: string) {
  const [a, b] = [from, to].map((iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  });
  return Math.round((b - a) / 86400000);
}

function LoadError({ message, onRetry, what }: { message: string; onRetry: () => void; what: string }) {
  const s = useStyles();
  const { c } = useTheme();
  return <View style={[s.card, { backgroundColor: c.dangerBg }]} accessibilityLiveRegion="assertive">
    <Text style={s.cardTitle}>Impossible de charger {what}</Text>
    <Text style={s.muted}>Les données de la vague ne sont pas modifiées. {message}</Text>
    <Pressable onPress={onRetry} style={s.retry} accessibilityRole="button">
      <Icon name="refresh" size={20} color={c.onPrimary} />
      <Text style={s.priorityButtonText}>Réessayer</Text>
    </Pressable>
  </View>;
}

function Summary({ wave, ops, opsReady, loaded, loadError, onRetry, priority, today, onAction, onSection }: {
  wave: Wave; ops: WaveOps | undefined; opsReady: boolean;
  loaded: { cycle: HatchCycle; tracking: Tracking } | null; loadError: string | null; onRetry: () => void;
  priority: DailyAction | undefined; today: string;
  onAction: (action: DailyAction) => void; onSection: (section: WaveSection) => void;
}) {
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const species = speciesForWave(wave);
  const timing = { j0: wave.key, today };
  const balance = loaded && eggBalance(loaded.tracking, loaded.cycle, timing);
  const indicators = loaded && hatchIndicators(loaded.tracking, loaded.cycle, timing);
  const fertility = indicators && mirageRateText(indicators.indicators.fertility, 'mirage1', indicators.biology.undetermined);
  const hatching = indicators?.indicators.hatchingOnInitial;
  const others = (ops?.actions.length ?? 0) - (priority ? 1 : 0);
  const reminder = formatTime(waveReminderMinutes(wave));
  const closure = loaded?.cycle.closures.find((entry) => entry.reopenedAt === null);
  return <View style={{ gap: 12 }}>
    {priority && <Pressable onPress={() => onAction(priority)} accessibilityRole="button"
      style={({ pressed }) => [s.card, s.priority, priority.tone === 'urgent' && { backgroundColor: c.warnBg }, pressed && { opacity: 0.7 }]}>
      <Text style={s.kicker}>{priority.tone === 'info' ? 'À vérifier' : 'Action prioritaire'}</Text>
      <Text style={[s.cardTitle, priority.tone === 'urgent' && { color: c.warnText }]}>{actionTitle(priority)}</Text>
      <Text style={s.text}>{actionDetail(priority, today)}</Text>
      <View style={s.priorityButton}>
        <Text style={s.priorityButtonText}>{priority.tone === 'info' ? 'Vérifier' : 'Enregistrer le résultat'}</Text>
        <Icon name="arrow-right" size={20} color={c.onPrimary} />
      </View>
      {others > 0 && <Text style={s.muted}>{others} autre(s) point(s) sur cette vague</Text>}
    </Pressable>}
    {!priority && !wave.closed && opsReady && <View style={[s.card, s.row]}>
      <Icon name="check-circle-outline" size={24} color={c.success} />
      <Text style={[s.text, { flex: 1 }]}>Aucune action attendue aujourd’hui sur cette vague.</Text>
    </View>}
    {closure && <View style={s.card}>
      <Text style={s.kicker}>Incubation clôturée</Text>
      <Text style={s.cardTitle}>Fin réelle {closure.actualEnd.split('-').reverse().join('/')}</Text>
      <Text style={s.text}>Bilan {closure.completeness === 'complete' ? 'complet' : 'incomplet'} · rappels Eier arrêtés</Text>
    </View>}
    <WaveStockCard waveId={wave.id} closed={!!wave.closed} />

    <Text style={s.group}>Étapes prévues et résultats</Text>
    <View style={s.card}>
      {(ops?.steps ?? []).map((step, index) => {
        const done = step.status === 'recorded';
        const late = step.status === 'overdue';
        return <Pressable key={step.key} onPress={() => onSection(step.key === 'mirage1' || step.key === 'mirage2' ? 'incubation' : 'hatching')}
          style={[s.step, index > 0 && s.stepSep]} accessibilityRole="button"
          accessibilityLabel={`${STEP_LABEL[step.key]}, ${stageSpan(species, step.key)}, ${stepStatusText(step)}`}>
          <Text style={s.stepEmoji}>{STEP_EMOJI[step.key]}</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.stepName}>{STEP_LABEL[step.key]} · {stageSpan(species, step.key)}</Text>
            <Text style={[s.muted, late && { color: c.warnText }]}>{stepStatusText(step)}</Text>
          </View>
          <Text style={s.stepDate}>{step.from === step.to ? shortDay(step.from) : `dès ${shortDay(step.from)}`}</Text>
          {done && <Icon name="check-circle" size={20} color={c.success} />}
        </Pressable>;
      })}
    </View>

    <Text style={s.group}>Indicateurs</Text>
    <View style={s.card}>
      {loadError ? <LoadError message={loadError} onRetry={onRetry} what="les indicateurs" />
        : !loaded ? <ActivityIndicator color={c.link} accessibilityLabel="Calcul des indicateurs" /> : <>
        <View style={s.tiles}>
          <Tile label="Œufs au départ" value={balance?.initial ?? null} />
          <Tile label="Œufs écartés" value={balance?.excluded ?? null} />
          <Tile label="Éclos" value={balance?.hatched ?? null} empty="Non renseigné" />
          <Tile label="Vivants" value={indicators?.populations.alive ?? null} empty="Non renseigné" />
        </View>
        {fertility && <Text style={s.text}>{fertility.label}</Text>}
        {hatching && <Text style={s.text}>Éclosion sur quantité initiale · {hatching.value === null
          ? `non disponible (${REASON_TEXT[hatching.reason ?? 'population_unknown']})`
          : `${percentText(hatching.value)}${hatching.nature === 'definitive' ? '' : ' · provisoire'}`}</Text>}
      </>}
    </View>

    <Text style={s.group}>Rappels et agenda</Text>
    <View style={s.card}>
      {wave.closed ? <Text style={s.text}>Incubation clôturée · rappels Eier arrêtés pour cette vague.</Text> : ops?.next ? (
        <Pressable onPress={() => app.editReminder(wave)} style={s.row} accessibilityRole="button" accessibilityLabel={`Rappel à ${reminder}. Modifier l’heure.`}>
          <Text style={[s.text, { flex: 1 }]}>{(wave.notificationIds?.length ?? 0) > 0 ? `🔔 Notification Eier à ${reminder} le jour de chaque étape à venir`
            : `🔕 Pas de notification Eier programmée (autorisez les notifications) · rappel à ${reminder}`}</Text>
          <Text style={s.linkText}>Modifier</Text>
        </Pressable>
      ) : <Text style={s.text}>🔔 Toutes les notifications de ce lot sont passées</Text>}
      <Text style={s.muted}>
        {wave.destination === 'calendar' ? `📅 ${wave.calendarAccount || wave.calendarTitle || 'Agenda'}` : '📱 Enregistrée dans l’appli — exportez-la pour l’ajouter à Google Agenda'}
        {wave.sync === 'synced' && wave.syncedAt ? ` · synchronisé le ${new Date(wave.syncedAt).toLocaleDateString('fr-FR')}` : ''}
        {wave.sync === 'pending' ? ' · synchro en attente' : wave.sync === 'missing' ? ' · retiré de l’agenda' : ''}
        {wave.exportedAt ? ' · exporté .ics' : ''}
      </Text>
      <View style={s.actions}>
        <Pressable onPress={() => { void app.exportWaves([wave]); }} style={s.button} accessibilityRole="button">
          <Icon name="export-variant" size={20} color={c.text} />
          <Text style={s.buttonText}>Exporter .ics</Text>
        </Pressable>
        <Pressable onPress={async () => { if (await app.removeWave(wave)) goBack(); }} style={[s.button, s.danger]} accessibilityRole="button">
          <Icon name="trash-can-outline" size={20} color={c.danger} />
          <Text style={[s.buttonText, { color: c.danger }]}>Supprimer</Text>
        </Pressable>
      </View>
    </View>
  </View>;
}

function Tile({ label, value, empty = 'Inconnu' }: { label: string; value: number | null; empty?: string }) {
  const s = useStyles();
  return <View style={s.tile} accessible accessibilityLabel={`${label} : ${value === null ? empty : value}`}>
    <Text style={s.tileValue}>{value === null ? '—' : value.toLocaleString('fr-FR')}</Text>
    <Text style={s.tileLabel}>{label}{value === null ? ` · ${empty.toLowerCase()}` : ''}</Text>
  </View>;
}

const useStyles = themedStyles((c) => ({
  safe: { flex: 1, backgroundColor: c.bg },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 8 },
  title: { fontSize: 22, fontWeight: '800', color: c.text },
  subtitle: { fontSize: 14, color: c.muted, fontWeight: '700' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, flexWrap: 'wrap' },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  chipText: { fontSize: 14, fontWeight: '800' },
  progress: { height: 6, borderRadius: 3, backgroundColor: c.neutralBg, marginHorizontal: 20, marginTop: 10, overflow: 'hidden' },
  progressValue: { height: '100%', backgroundColor: c.primary },
  tabs: { flexDirection: 'row', marginHorizontal: 20, marginTop: 12, backgroundColor: c.neutralBg, borderRadius: 14, padding: 3 },
  tab: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 11, paddingHorizontal: 2 },
  tabOn: { backgroundColor: c.card },
  tabText: { fontSize: 14, fontWeight: '700', color: c.soft },
  tabTextOn: { color: c.text, fontWeight: '800' },
  content: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 40 },
  card: { backgroundColor: c.card, borderRadius: 18, padding: 16, gap: 6 },
  priority: { gap: 4 },
  kicker: { fontSize: 12, fontWeight: '800', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8 },
  cardTitle: { fontSize: 18, fontWeight: '800', color: c.text },
  text: { fontSize: 15, color: c.text },
  muted: { fontSize: 13, color: c.muted },
  group: { fontSize: 13, fontWeight: '700', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  priorityButton: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 8, backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 14, minHeight: 44, marginTop: 8 },
  priorityButtonText: { color: c.onPrimary, fontSize: 15, fontWeight: '800' },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, minHeight: 52 },
  stepSep: { borderTopWidth: 1, borderTopColor: c.border },
  stepEmoji: { fontSize: 22, width: 30, textAlign: 'center' },
  stepName: { fontSize: 16, fontWeight: '700', color: c.text },
  stepDate: { fontSize: 14, fontWeight: '700', color: c.text },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  tile: { flexGrow: 1, flexBasis: '45%', backgroundColor: c.primaryTint, borderRadius: 14, padding: 10 },
  tileValue: { fontSize: 22, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: 13, color: c.soft },
  actions: { flexDirection: 'row', gap: 10, marginTop: 10 },
  button: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderRadius: 14, borderWidth: 1.5, borderColor: c.border },
  danger: { borderColor: c.dangerBg, backgroundColor: c.dangerBg },
  buttonText: { fontSize: 15, fontWeight: '700', color: c.text },
  retry: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 8, backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 14, minHeight: 44, marginTop: 6 },
  link: { minHeight: 44, justifyContent: 'center', marginTop: 6 },
  linkText: { fontSize: 15, fontWeight: '800', color: c.link },
}));
