/**
 * Accueil opérationnel (M4UX) : la date du jour, les vagues en cours, ce qui est à faire
 * aujourd’hui, ce qui demande une vérification et les prochaines étapes. Liste virtualisée :
 * même avec un long historique, seules les lignes visibles sont montées.
 */
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { router } from 'expo-router';
import { actionDetail, actionTitle, relativeDays, STEP_EMOJI, STEP_LABEL } from '../lib/actionText';
import type { DailyAction, UpcomingStep } from '../lib/dailyActions';
import { getSpecies, shortName } from '../lib/species';
import { dayKey, formatDayLong, formatDayShort } from '../lib/stages';
import { themedStyles, useTheme } from '../theme';
import { useApp } from './AppProvider';
import { openWave } from './navigation';
import { ScreenHeader } from './ScreenHeader';
import { SpeciesIcon } from './SpeciesIcon';
import { Text } from './ui';
import { useDraft } from './useDraft';

type SectionKey = 'attention' | 'today' | 'upcoming';
type Row =
  | { type: 'action'; key: string; action: DailyAction }
  | { type: 'upcoming'; key: string; step: UpcomingStep }
  | { type: 'calm'; key: string }
  | { type: 'more'; key: string; info: number; hidden: number };
type Section = { key: SectionKey; title: string; count: number; data: Row[] };

/** Retards affichés d’emblée ; les cas historiques sont regroupés derrière une seule ligne. */
const PREVIEW = 5;
const lot = (iso: string) => iso.split('-').reverse().join('/');
const shortDay = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return formatDayShort({ year, month, day });
};

export function HomeScreen() {
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const { today, dashboardStatus: status } = app;
  // Les tâches ne sont présentées comme actuelles que si elles ont été calculées sur les
  // données et la date actuelles. Pendant une mise à jour, les précédentes restent visibles
  // mais grisées, inactives et signalées ; après une erreur, elles ne sont plus affichées.
  const dashboard = status === 'error' ? null : app.dashboard;
  // Seules les anciennes lignes sont grisées pendant une mise à jour : l’en-tête, le bouton
  // Nouvelle incubation et un éventuel message d’erreur restent pleinement lisibles.
  const stale = status !== 'ready';
  const dim = stale ? { opacity: 0.45 } : null;
  const [collapsed, setCollapsed] = useDraft<Record<SectionKey, boolean>>('view/home/collapsed', { attention: false, today: false, upcoming: false });
  const [allChecks, setAllChecks] = useDraft('view/home/allChecks', false);
  const todayIso = dayKey(today);

  const sections = useMemo<Section[]>(() => {
    if (!dashboard) return [];
    const list: Section[] = [];
    const { attention, todayActions, upcoming } = dashboard;
    if (attention.length) {
      const urgent = attention.filter((action) => action.tone === 'urgent');
      const info = attention.filter((action) => action.tone !== 'urgent');
      const shown = allChecks ? [...urgent, ...info] : urgent.slice(0, PREVIEW);
      const hidden = attention.length - shown.length;
      list.push({ key: 'attention', title: 'À vérifier', count: attention.length, data: collapsed.attention ? [] : [
        ...shown.map((action): Row => ({ type: 'action', key: action.id, action })),
        ...(hidden > 0 || allChecks && attention.length > urgent.length ? [{ type: 'more' as const, key: 'more', info: info.length, hidden }] : []),
      ] });
    }
    list.push({ key: 'today', title: 'Aujourd’hui', count: todayActions.length, data: collapsed.today ? [] : todayActions.length
      ? todayActions.map((action): Row => ({ type: 'action', key: action.id, action })) : [{ type: 'calm', key: 'calm' }] });
    if (upcoming.length) {
      list.push({ key: 'upcoming', title: 'Prochains jours', count: upcoming.length, data: collapsed.upcoming ? []
        : upcoming.map((step): Row => ({ type: 'upcoming', key: step.id, step })) });
    }
    return list;
  }, [dashboard, collapsed, allChecks]);

  const urgent = dashboard?.attention.filter((action) => action.tone === 'urgent').length ?? 0;
  // M5 : section distincte des tâches d’incubation, seulement quand le stock demande une intervention.
  const attentionStock = status === 'error' ? null : app.stockAttention;
  const stock = attentionStock ? attentionStock.pending + attentionStock.decisions + attentionStock.inventories + attentionStock.notices : 0;
  const header = (
    <View>
      {dashboard && <View style={[s.summary, dim]}>
        <Summary icon="egg-outline" value={dashboard.open} label={dashboard.open > 1 ? 'vagues en cours' : 'vague en cours'} />
        <Summary icon="calendar-check-outline" value={dashboard.todayActions.length} label="aujourd’hui" />
        {urgent > 0 && <Summary icon="alert-circle-outline" value={urgent} label="en retard" warn />}
      </View>}
      <Pressable onPress={() => router.push('/new')} style={({ pressed }) => [s.primary, pressed && s.primaryPressed]} accessibilityRole="button">
        <Icon name="plus-circle-outline" size={26} color={c.onPrimary} />
        <Text style={s.primaryText}>Nouvelle incubation</Text>
      </Pressable>
      {app.forceStopAt !== null && <View style={s.warnCard}>
        <View style={s.warnHead}>
          <Icon name="alert-circle-outline" size={24} color={c.warnText} />
          <Text style={s.warnTitle}>Eier a été fermé par le téléphone</Text>
        </View>
        <Text style={s.warnText}>
          {app.destination?.kind === 'local'
            ? 'Votre téléphone a fermé Eier (nettoyeur ou applis récentes balayées) et ses notifications ont été effacées. Elles viennent d’être reprogrammées. Pour ne rien manquer, enregistrez vos vagues dans l’agenda : ses rappels sonnent même quand Eier est fermé.'
            : 'Votre téléphone a fermé Eier (nettoyeur ou applis récentes balayées) et ses notifications ont été effacées. Elles viennent d’être reprogrammées. Les rappels de votre agenda, eux, sonnent toujours. Si les notifications d’Eier vous manquent, vous pouvez régler le téléphone.'}
        </Text>
        <View style={s.warnButtons}>
          <Pressable onPress={() => { app.dismissForceStop(); app.openSettings(); }} style={[s.warnButton, s.warnButtonMain]} accessibilityRole="button">
            <Text style={[s.warnButtonText, { color: c.onPrimary }]}>Régler</Text>
          </Pressable>
          <Pressable onPress={app.dismissForceStop} style={s.warnButton} accessibilityRole="button">
            <Text style={s.warnButtonText}>Plus tard</Text>
          </Pressable>
        </View>
      </View>}
      {!app.notificationsOn && <Pressable onPress={app.enableNotifications} style={s.notif} accessibilityRole="button">
        <Icon name="bell-off-outline" size={22} color={c.warnText} />
        <Text style={s.notifText}>Notifications désactivées : vous ne serez pas prévenu le jour J. Toucher pour activer.</Text>
      </Pressable>}
      {status === 'loading' && (dashboard ? <View style={s.updating} accessibilityLiveRegion="polite">
        <ActivityIndicator color={c.link} size="small" />
        <Text style={s.updatingText}>Mise à jour des actions du jour…</Text>
      </View> : <View style={s.loading} accessibilityLiveRegion="polite">
        <ActivityIndicator color={c.link} />
        <Text style={s.muted}>Calcul des actions du jour…</Text>
      </View>)}
      {status === 'error' && <View style={[s.card, s.errorCard]} accessibilityLiveRegion="assertive">
        <View style={s.warnHead}>
          <Icon name="alert-circle-outline" size={24} color={c.danger} />
          <Text style={[s.emptyTitle, { flex: 1 }]}>Actions du jour indisponibles</Text>
        </View>
        <Text style={s.muted}>Les données n’ont pas pu être lues ou calculées. Vos vagues ne sont pas modifiées. {app.dashboardError}</Text>
        <Pressable onPress={app.retryDashboard} style={s.retry} accessibilityRole="button">
          <Icon name="refresh" size={20} color={c.onPrimary} />
          <Text style={s.retryText}>Réessayer</Text>
        </Pressable>
      </View>}
      {stock > 0 && dashboard && <Pressable disabled={stale} onPress={() => router.navigate('/stock')} style={[s.task, s.stock, dim]} accessibilityRole="button"
        accessibilityLabel={`Stock : ${stock} rapprochement(s) à faire. Ouvrir le stock.`}>
        <Icon name="package-variant" size={28} color={c.warnText} style={{ width: 42, textAlign: 'center' }} />
        <View style={{ flex: 1 }}>
          <Text style={s.taskTitle}>Stock · {stock} rapprochement{stock > 1 ? 's' : ''} à faire</Text>
          <Text style={s.taskDetail} numberOfLines={2}>{stockDetail(app.stockAttention!)}</Text>
        </View>
        <Icon name="chevron-right" size={24} color={c.warnText} />
      </Pressable>}
      {status === 'ready' && app.history.length === 0 && <View style={s.card}>
        <Text style={s.emptyTitle}>Aucune incubation pour l’instant</Text>
        <Text style={s.muted}>Ajoutez une première vague : Eier calcule ses mirages, sa mise en éclosoir et son éclosion.</Text>
      </View>}
    </View>
  );

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Eier" subtitle={capitalize(formatDayLong(today))} leading={<Text style={s.logo}>🥚</Text>}
        actions={[{ icon: 'cog-outline', label: 'Réglages : agenda, rappels, sauvegarde, apparence', onPress: app.openSettings }]} />
      <SectionList
        sections={app.history.length || !dashboard ? sections : []}
        keyExtractor={(row) => row.key}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={s.content}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => (
          <Pressable disabled={stale} onPress={() => setCollapsed({ ...collapsed, [section.key]: !collapsed[section.key] })} style={[s.sectionHead, dim]}
            accessibilityRole="button" accessibilityState={{ expanded: !collapsed[section.key] }}
            accessibilityLabel={`${section.title}, ${section.count}. ${collapsed[section.key] ? 'Afficher' : 'Masquer'}`}>
            <Text style={[s.sectionTitle, section.key === 'attention' && urgent > 0 && { color: c.warnText }]}>{section.title}</Text>
            <View style={s.count}><Text style={s.countText}>{section.count}</Text></View>
            <View style={{ flex: 1 }} />
            <Icon name={collapsed[section.key] ? 'chevron-down' : 'chevron-up'} size={24} color={c.muted} />
          </Pressable>
        )}
        renderItem={({ item }) => {
          if (item.type === 'action') return <View style={dim}><TaskRow action={item.action} today={todayIso} disabled={stale} /></View>;
          if (item.type === 'upcoming') return <View style={dim}><UpcomingRow step={item.step} disabled={stale} /></View>;
          if (item.type === 'more') {
            return <Pressable disabled={stale} onPress={() => setAllChecks(!allChecks)} style={[s.task, s.group, dim]} accessibilityRole="button" accessibilityState={{ expanded: allChecks }}>
              <Icon name="history" size={24} color={c.muted} style={{ width: 42, textAlign: 'center' }} />
              <View style={{ flex: 1 }}>
                <Text style={s.taskTitle}>{allChecks ? 'Masquer les vérifications historiques' : item.info > 0
                  ? `${item.info} vérification${item.info > 1 ? 's' : ''} historique${item.info > 1 ? 's' : ''}` : `${item.hidden} autre${item.hidden > 1 ? 's' : ''} retard${item.hidden > 1 ? 's' : ''}`}</Text>
                {!allChecks && <Text style={s.taskDetail}>Résultats non renseignés, clôtures anciennes, dates à vérifier{item.hidden > item.info ? ` · ${item.hidden - item.info} autre(s) retard(s)` : ''}</Text>}
              </View>
              <Icon name={allChecks ? 'chevron-up' : 'chevron-down'} size={24} color={c.muted} />
            </Pressable>;
          }
          return <View style={[s.card, s.calm, dim]}>
            <Icon name="check-circle-outline" size={28} color={c.success} />
            <View style={{ flex: 1 }}>
              <Text style={s.calmTitle}>Aucune action prévue aujourd’hui</Text>
              <Text style={s.muted}>{dashboard?.upcoming[0]
                ? `Prochaine étape : ${STEP_LABEL[dashboard.upcoming[0].key]} ${relativeDays(dashboard.upcoming[0].inDays)}.`
                : dashboard?.open ? 'Rien n’est prévu dans les 7 prochains jours.' : 'Aucune vague en cours.'}</Text>
            </View>
          </View>;
        }}
      />
    </SafeAreaView>
  );
}

function stockDetail({ pending, decisions, inventories, notices }: { pending: number; decisions: number; inventories: number; notices: number }) {
  return [
    pending ? `${pending} bilan(s) sans nombre de vivants` : '',
    decisions ? `${decisions} production(s) antérieure(s) à l’activation` : '',
    inventories ? `${inventories} écart(s) d’inventaire à traiter` : '',
    notices ? `${notices} écriture(s) héritée(s) à vérifier` : '',
  ].filter(Boolean).join(' · ');
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Summary({ icon, value, label, warn }: { icon: keyof typeof Icon.glyphMap; value: number; label: string; warn?: boolean }) {
  const s = useStyles();
  const { c } = useTheme();
  return <View style={[s.summaryItem, warn && { backgroundColor: c.warnBg }]} accessible accessibilityLabel={`${value} ${label}`}>
    <Icon name={icon} size={18} color={warn ? c.warnText : c.soft} />
    <Text style={[s.summaryValue, warn && { color: c.warnText }]}>{value.toLocaleString('fr-FR')}</Text>
    <Text style={[s.summaryLabel, warn && { color: c.warnText }]}>{label}</Text>
  </View>;
}

export function TaskRow({ action, today, disabled }: { action: DailyAction; today: string; disabled?: boolean }) {
  const s = useStyles();
  const { c } = useTheme();
  const species = getSpecies(action.speciesId);
  const tone = action.tone;
  const icon: keyof typeof Icon.glyphMap = tone === 'urgent' ? 'alert-circle' : tone === 'info' ? 'information-outline' : 'arrow-right-circle';
  const title = actionTitle(action);
  return <Pressable onPress={() => openWave(action.waveId, action.target)} disabled={disabled} style={({ pressed }) => [s.task, tone === 'urgent' && s.taskUrgent, pressed && { opacity: 0.7 }]}
    accessibilityRole="button" accessibilityState={{ disabled }} accessibilityLabel={`${title}. ${shortName(species)}, lot du ${lot(action.j0)}. ${actionDetail(action, today)}`}>
    <SpeciesIcon id={species.id} size={42} />
    <View style={{ flex: 1 }}>
      <Text style={[s.taskTitle, tone === 'urgent' && { color: c.warnText }]} numberOfLines={2}>{title}</Text>
      <Text style={s.taskLot} numberOfLines={1}>{shortName(species)} · Lot {lot(action.j0)}</Text>
      <Text style={[s.taskDetail, tone === 'info' && { color: c.muted }]} numberOfLines={2}>{actionDetail(action, today)}</Text>
    </View>
    <Icon name={icon} size={24} color={tone === 'urgent' ? c.warnText : tone === 'info' ? c.muted : c.link} />
  </Pressable>;
}

function UpcomingRow({ step, disabled }: { step: UpcomingStep; disabled?: boolean }) {
  const s = useStyles();
  const { c } = useTheme();
  const species = getSpecies(step.speciesId);
  return <Pressable onPress={() => openWave(step.waveId, { section: 'summary' })} disabled={disabled} accessibilityState={{ disabled }} style={({ pressed }) => [s.task, s.upcoming, pressed && { opacity: 0.7 }]}
    accessibilityRole="button" accessibilityLabel={`${STEP_LABEL[step.key]} ${relativeDays(step.inDays)}, ${shortName(species)}, lot du ${lot(step.j0)}`}>
    <Text style={s.upcomingEmoji}>{STEP_EMOJI[step.key]}</Text>
    <View style={{ flex: 1 }}>
      <Text style={s.taskTitle} numberOfLines={1}>{STEP_LABEL[step.key]}</Text>
      <Text style={s.taskLot} numberOfLines={1}>{shortName(species)} · Lot {lot(step.j0)}</Text>
    </View>
    <View style={{ alignItems: 'flex-end' }}>
      <Text style={s.upcomingWhen}>{relativeDays(step.inDays)}</Text>
      <Text style={s.muted}>{shortDay(step.from)}</Text>
    </View>
    <Icon name="chevron-right" size={22} color={c.muted} />
  </Pressable>;
}

const useStyles = themedStyles((c) => ({
  safe: { flex: 1, backgroundColor: c.bg },
  logo: { fontSize: 36 },
  content: { paddingHorizontal: 20, paddingBottom: 28 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  summaryItem: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.card, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  summaryValue: { fontSize: 18, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
  summaryLabel: { fontSize: 14, color: c.soft, fontWeight: '600' },
  primary: {
    flexDirection: 'row', gap: 10, backgroundColor: c.primary, borderRadius: 20, minHeight: 60, alignItems: 'center', justifyContent: 'center', marginTop: 16,
    elevation: 3, shadowColor: c.dark ? '#000000' : c.primary, shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 6 },
  },
  primaryPressed: { backgroundColor: c.primaryDark },
  primaryText: { color: c.onPrimary, fontSize: 19, fontWeight: '800' },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, marginTop: 18 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8 },
  count: { minWidth: 26, height: 22, borderRadius: 11, paddingHorizontal: 7, backgroundColor: c.neutralBg, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 13, fontWeight: '800', color: c.text },
  card: { backgroundColor: c.card, borderRadius: 18, padding: 16, marginTop: 12 },
  calm: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 0 },
  calmTitle: { fontSize: 16, fontWeight: '800', color: c.text },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: c.text },
  muted: { fontSize: 13, color: c.muted, marginTop: 2 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.card, borderRadius: 18, padding: 14, marginBottom: 10, minHeight: 72 },
  taskUrgent: { backgroundColor: c.warnBg },
  taskTitle: { fontSize: 16, fontWeight: '800', color: c.text },
  taskLot: { fontSize: 14, color: c.soft, fontWeight: '600', marginTop: 1 },
  taskDetail: { fontSize: 13, color: c.text, marginTop: 3 },
  upcoming: { minHeight: 60 },
  stock: { backgroundColor: c.warnBg, marginTop: 14, marginBottom: 0 },
  upcomingEmoji: { fontSize: 24, width: 42, textAlign: 'center' },
  upcomingWhen: { fontSize: 15, fontWeight: '800', color: c.link },
  group: { minHeight: 60, backgroundColor: c.neutralBg },
  warnCard: { backgroundColor: c.warnBg, borderRadius: 20, padding: 16, marginTop: 16, gap: 8 },
  warnHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  warnTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: c.warnText },
  warnText: { fontSize: 14, lineHeight: 20, color: c.warnText },
  warnButtons: { flexDirection: 'row', gap: 10, marginTop: 4 },
  warnButton: { flex: 1, minHeight: 48, borderRadius: 14, borderWidth: 1.5, borderColor: c.warnText, alignItems: 'center', justifyContent: 'center' },
  warnButtonMain: { backgroundColor: c.primary, borderColor: c.primary },
  warnButtonText: { fontSize: 16, fontWeight: '800', color: c.warnText },
  loading: { alignItems: 'center', gap: 8, marginTop: 28 },
  updating: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.primaryTint, borderRadius: 14, paddingHorizontal: 14, minHeight: 44, marginTop: 14 },
  updatingText: { fontSize: 14, fontWeight: '700', color: c.link },
  errorCard: { gap: 8, backgroundColor: c.dangerBg },
  retry: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 8, backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 16, minHeight: 48 },
  retryText: { color: c.onPrimary, fontSize: 15, fontWeight: '800' },
  notif: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.warnBg, borderRadius: 14, padding: 14, marginTop: 16 },
  notifText: { flex: 1, color: c.warnText, fontSize: 14, fontWeight: '600' },
}));
