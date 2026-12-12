/**
 * Réglages (bouton ⚙ en haut à droite) : agenda de destination et compte Google,
 * heure de la notification, options de fiabilité, apparence (automatique / clair / sombre), export .ics.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { CalendarOption, isGoogleType } from '../lib/calendar';
import type { Destination } from '../lib/storage';
import { formatTime } from '../lib/stages';
import { ThemePref, themedStyles, useTheme } from '../theme';
import { Text } from './ui';
import { exportBackup, getBackupInfo, previewBackup, restoreBackup, type RestorePreview, type RestoreResult } from '../lib/backupService';
import type { ReminderStatus } from '../lib/reminderPlan';

type Props = {
  visible: boolean;
  onClose: () => void;
  permission: 'unknown' | 'granted' | 'denied' | 'blocked';
  calendars: CalendarOption[];
  destination: Destination | null;
  waveCount: number;
  onChoose: (d: Destination) => void;
  onAskPermission: () => void;
  onAddAccount: () => void;
  onExport: () => void;
  reminderMinutes: number;
  onReminderChange: (minutes: number) => void;
  notificationsOn: boolean;
  onEnableNotifications: () => void;
  keepAliveOn: boolean;
  onKeepAlive: (on: boolean) => void;
  batteryOk: boolean;
  onBattery: () => void;
  /** Un écran « démarrage automatique » du constructeur existe sur ce téléphone. */
  autostart: boolean;
  onAutostart: () => void;
  onTest: () => void;
  onRestored: (result: RestoreResult) => void;
  reminderStatus: ReminderStatus;
  onRetryReminders: () => Promise<ReminderStatus>;
};

const THEMES: { pref: ThemePref; label: string; icon: keyof typeof Icon.glyphMap }[] = [
  { pref: 'system', label: 'Automatique', icon: 'theme-light-dark' },
  { pref: 'light', label: 'Clair', icon: 'white-balance-sunny' },
  { pref: 'dark', label: 'Sombre', icon: 'weather-night' },
];

const localDateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR');

function confirmReplacement({ backup, currentCount }: RestorePreview): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Remplacer les données d’Eier ?',
      `Sauvegarde du ${localDateTime(backup.createdAt)} · Eier ${backup.appVersion}\n` +
        `${backup.data.waves.length} vague(s) dans le fichier · ${currentCount} actuellement\n\n` +
        'Les vagues et les préférences portables seront remplacées. Un point de récupération sera conservé sur ce téléphone. ' +
        'Les vagues restaurées seront locales et leurs rappels Eier seront reprogrammés. Vos anciens événements peuvent toujours exister dans votre agenda.',
      [
        { text: 'Annuler', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Remplacer', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

const reminderMessage = (status: ReminderStatus) => {
  if (status === 'blocked') return 'Android bloque les notifications. Autorisez-les dans les réglages, puis relancez les rappels.';
  if (status === 'failed') return 'Certains rappels n’ont pas pu être vérifiés ou programmés. Réessayez depuis les réglages.';
  return 'Les rappels futurs ont été vérifiés.';
};

export function SettingsSheet(p: Props) {
  const s = useStyles();
  const { c, pref, setPref } = useTheme();
  const insets = useSafeAreaInsets();
  const [pickTime, setPickTime] = useState(false);
  const backupRunning = useRef(false);
  const [backupBusy, setBackupBusy] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState('');
  const [backupInfo, setBackupInfo] = useState<Awaited<ReturnType<typeof getBackupInfo>>>({ lastExport: null, recoveryAt: null });

  useEffect(() => {
    if (p.visible) getBackupInfo().then(setBackupInfo).catch(() => {});
  }, [p.visible]);

  const backupAction = async (label: string, operation: () => Promise<string>) => {
    if (backupRunning.current) return;
    backupRunning.current = true;
    setBackupBusy(label);
    setBackupMessage('');
    try {
      setBackupMessage(await operation());
      await getBackupInfo().then(setBackupInfo).catch(() => {});
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Une erreur est survenue.';
      setBackupMessage(message);
      Alert.alert(label === 'Lecture de la sauvegarde…' ? 'Restauration impossible' : 'Opération impossible', message);
    } finally {
      backupRunning.current = false;
      setBackupBusy(null);
    }
  };

  const saveBackup = (recovery = false) => backupAction('Création de la sauvegarde…', async () => {
    const result = await exportBackup(recovery);
    if (!result) return 'Export annulé.';
    const message = result.recorded ? 'Sauvegarde enregistrée et vérifiée.' : 'Sauvegarde enregistrée et vérifiée. La date de cet export n’a pas pu être mémorisée.';
    Alert.alert('Sauvegarde créée', message);
    return message;
  });

  const restore = () => backupAction('Lecture de la sauvegarde…', async () => {
    const preview = await previewBackup();
    if (!preview || !(await confirmReplacement(preview))) return 'Restauration annulée.';
    setBackupBusy('Restauration et vérification…');
    const result = await restoreBackup(preview);
    p.onRestored(result);
    const message = `${result.history.length} vague(s) restaurée(s). ${reminderMessage(result.status)}`;
    Alert.alert('Restauration terminée', message);
    return message;
  });

  const close = () => { if (!backupRunning.current) p.onClose(); };
  const selectedId = p.destination?.kind === 'calendar' ? p.destination.id : null;
  const isLocal = p.destination?.kind === 'local';

  const onTime = (e: DateTimePickerEvent, d?: Date) => {
    setPickTime(Platform.OS === 'ios');
    if (e.type === 'set' && d) p.onReminderChange(d.getHours() * 60 + d.getMinutes());
  };
  const timeValue = new Date();
  timeValue.setHours(Math.floor(p.reminderMinutes / 60), p.reminderMinutes % 60, 0, 0);

  return (
    <Modal visible={p.visible} animationType="slide" transparent onRequestClose={close}>
      <View style={[s.backdrop, { paddingTop: insets.top + 24 }]}>
        <View style={s.sheet}>
          <View style={s.grabber} />
          <View style={s.head}>
            <Text style={s.title} accessibilityRole="header">
              Réglages
            </Text>
            <Pressable onPress={close} disabled={!!backupBusy} hitSlop={8} style={s.close} accessibilityRole="button" accessibilityLabel="Fermer">
              <Icon name="close" size={24} color={c.text} />
            </Pressable>
          </View>

          <ScrollView pointerEvents={backupBusy ? 'none' : 'auto'} contentContainerStyle={[s.body, { paddingBottom: insets.bottom + 24 }]}>
            {/* Agenda */}
            <Text style={s.section}>Agenda de destination</Text>
            <View style={s.card}>
              {p.permission !== 'granted' ? (
                <Item
                  icon="lock-open-variant-outline"
                  title="Autoriser l'accès à l'agenda"
                  subtitle="Pour écrire directement dans Google Agenda"
                  onPress={p.onAskPermission}
                  accent
                />
              ) : p.calendars.length === 0 ? (
                <Text style={s.empty}>Aucun agenda modifiable sur ce téléphone.</Text>
              ) : (
                p.calendars.map((cal) => (
                  <Item
                    key={cal.id}
                    dot={cal.color ?? c.border}
                    title={cal.title}
                    subtitle={
                      (isGoogleType(cal.accountType) ? 'Google' : 'Téléphone') +
                      (cal.account && cal.account !== cal.title ? ` · ${cal.account}` : '')
                    }
                    selected={selectedId === cal.id}
                    onPress={() =>
                      p.onChoose({ kind: 'calendar', id: cal.id, title: cal.title, account: cal.account, color: cal.color })
                    }
                  />
                ))
              )}
              <Item
                icon="cellphone"
                title="Sans agenda"
                subtitle="Garder les vagues dans l'appli uniquement"
                selected={isLocal}
                onPress={() => p.onChoose({ kind: 'local' })}
              />
              <Item icon="account-plus-outline" title="Ajouter un compte Google" onPress={p.onAddAccount} accent last />
            </View>

            {/* Rappels */}
            <Text style={s.section}>Rappels</Text>
            <View style={s.card}>
              <Item
                icon="bell-ring-outline"
                title="Heure par défaut"
                subtitle="Proposée pour chaque nouvelle vague"
                value={formatTime(p.reminderMinutes)}
                onPress={() => setPickTime(true)}
                last={p.notificationsOn}
              />
              {!p.notificationsOn && (
                <Item
                  icon="bell-off-outline"
                  title="Activer les notifications"
                  subtitle="Désactivées : vous ne serez pas prévenu le jour J"
                  onPress={p.onEnableNotifications}
                  accent
                  last
                />
              )}
            </View>
            {/* Fiabilité */}
            <Text style={s.section}>Si les rappels n’arrivent pas</Text>
            <Text style={[s.hint, s.hintTop]}>
              Les rappels de l’agenda sonnent toujours, même appli fermée. Ces options ne servent que si votre
              téléphone ferme Eier et que ses notifications se perdent.
            </Text>
            <View style={s.card}>
              <Item
                icon="bell-check-outline"
                title="Tester une notification"
                subtitle="Arrive dans 1 minute : fermez l'appli pour vérifier"
                onPress={p.onTest}
              />
              <Item
                icon={p.batteryOk ? 'battery-check-outline' : 'battery-outline'}
                title={p.batteryOk ? "Batterie : Eier n'est pas restreint" : 'Ne pas restreindre la batterie'}
                subtitle={p.batteryOk ? 'Android le laisse fonctionner en arrière-plan' : 'Android vous demandera de confirmer'}
                onPress={p.onBattery}
              />
              {p.autostart && (
                <Item
                  icon="rocket-launch-outline"
                  title="Démarrage automatique"
                  subtitle="Autorisez Eier dans l'écran de votre téléphone (Tecno, Infinix, Xiaomi…)"
                  onPress={p.onAutostart}
                />
              )}
              <View style={s.item}>
                <View style={s.iconBox}>
                  <Icon name="shield-check-outline" size={24} color={c.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.itemTitle}>Garder Eier actif</Text>
                  <Text style={s.itemSub}>
                    Ajoute une notification permanente qui empêche le téléphone de fermer Eier. Presque aucune batterie.
                  </Text>
                </View>
                <Switch
                  value={p.keepAliveOn}
                  onValueChange={p.onKeepAlive}
                  trackColor={{ false: c.border, true: c.primary }}
                  thumbColor={c.card}
                  accessibilityLabel="Garder Eier actif"
                />
              </View>
            </View>

            {pickTime && <DateTimePicker value={timeValue} mode="time" is24Hour display="default" onChange={onTime} />}

            {/* Apparence */}
            <Text style={s.section}>Apparence</Text>
            <View style={s.segment} accessibilityRole="radiogroup">
              {THEMES.map((t) => {
                const on = pref === t.pref;
                return (
                  <Pressable
                    key={t.pref}
                    onPress={() => setPref(t.pref).catch(() => Alert.alert('Impossible de mémoriser l’apparence'))}
                    style={({ pressed }) => [s.segBtn, on && s.segOn, pressed && { opacity: 0.7 }]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                  >
                    <Icon name={t.icon} size={22} color={on ? c.onPrimary : c.text} />
                    <Text style={[s.segText, on && s.segTextOn]}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={s.hint}>Automatique suit le réglage clair/sombre du téléphone.</Text>

            <Text style={s.section}>Sauvegarde et restauration</Text>
            <Text style={[s.hint, s.hintTop]}>
              Emportez vos vagues et vos réglages sur un autre téléphone. Le fichier contient vos données en clair. Gardez-le en lieu sûr.
            </Text>
            <View style={s.card}>
              <Item
                icon="content-save-outline"
                title="Créer une sauvegarde"
                subtitle={backupInfo.lastExport ? `Dernier export le ${localDateTime(backupInfo.lastExport)}` : 'Aucune sauvegarde exportée'}
                onPress={() => saveBackup()}
                disabled={!!backupBusy}
              />
              <Item
                icon="backup-restore"
                title="Restaurer une sauvegarde"
                subtitle="Remplace les données après confirmation"
                onPress={restore}
                disabled={!!backupBusy}
              />
              {backupInfo.recoveryAt && (
                <Item
                  icon="history"
                  title="Exporter le point de récupération"
                  subtitle={`Données du ${localDateTime(backupInfo.recoveryAt)}`}
                  onPress={() => saveBackup(true)}
                  disabled={!!backupBusy}
                />
              )}
              <Item
                icon="bell-cog-outline"
                title="Relancer les rappels"
                subtitle={p.reminderStatus === 'ok' ? 'Vérifie les rappels futurs d’Eier' : reminderMessage(p.reminderStatus)}
                onPress={() => backupAction('Vérification des rappels…', async () => reminderMessage(await p.onRetryReminders()))}
                disabled={!!backupBusy}
                last
              />
            </View>
            {backupBusy && <ActivityIndicator style={s.backupActivity} color={c.link} />}
            {(backupBusy || backupMessage) && (
              <Text style={s.hint} accessibilityLiveRegion="polite">{backupBusy ?? backupMessage}</Text>
            )}

            <Text style={s.section}>Export agenda</Text>
            <View style={s.card}>
              <Item
                icon="export-variant"
                title="Exporter mes vagues (.ics)"
                subtitle={
                  p.waveCount === 0
                    ? 'Aucune vague pour le moment'
                    : `${p.waveCount} vague${p.waveCount > 1 ? 's' : ''} → import dans Google Agenda`
                }
                onPress={p.onExport}
                disabled={p.waveCount === 0}
                last
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Item(props: {
  icon?: keyof typeof Icon.glyphMap;
  dot?: string;
  title: string;
  subtitle?: string;
  value?: string;
  selected?: boolean;
  accent?: boolean;
  disabled?: boolean;
  last?: boolean;
  onPress: () => void;
}) {
  const s = useStyles();
  const { c } = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={({ pressed }) => [
        s.item,
        !props.last && s.itemSep,
        pressed && { opacity: 0.6 },
        props.disabled && { opacity: 0.4 },
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: !!props.selected, disabled: !!props.disabled }}
    >
      <View style={s.iconBox}>
        {props.dot ? (
          <View style={[s.dot, { backgroundColor: props.dot }]} />
        ) : (
          <Icon name={props.icon!} size={24} color={props.accent ? c.link : c.text} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[s.itemTitle, props.accent && { color: c.link }]}>
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text style={s.itemSub}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
      {props.value ? (
        <View style={s.valuePill}>
          <Text style={s.valueText}>{props.value}</Text>
        </View>
      ) : null}
      {props.selected && <Icon name="check-circle" size={24} color={c.primary} />}
    </Pressable>
  );
}

const useStyles = themedStyles((c) => ({
  backupActivity: { alignSelf: 'flex-start', marginTop: 8, marginLeft: 8 },
  backdrop: { flex: 1, backgroundColor: c.backdrop },
  sheet: { flex: 1, backgroundColor: c.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  grabber: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.border, marginTop: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4 },
  title: { flex: 1, fontSize: 26, fontWeight: '800', color: c.text },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 20 },
  section: {
    fontSize: 13,
    fontWeight: '700',
    color: c.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginTop: 22,
    marginBottom: 8,
  },
  card: { backgroundColor: c.card, borderRadius: 20, overflow: 'hidden' },
  empty: { fontSize: 15, color: c.muted, paddingHorizontal: 18, paddingVertical: 14 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13, minHeight: 64 },
  itemSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  iconBox: { width: 28, alignItems: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8 },
  itemTitle: { fontSize: 17, fontWeight: '700', color: c.text },
  itemSub: { fontSize: 13, color: c.muted, marginTop: 1 },
  valuePill: { backgroundColor: c.primaryTint, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 },
  valueText: { fontSize: 18, fontWeight: '800', color: c.link, fontVariant: ['tabular-nums'] },
  segment: { flexDirection: 'row', gap: 6, backgroundColor: c.card, borderRadius: 20, padding: 6 },
  segBtn: {
    flex: 1,
    minHeight: 64,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  segOn: { backgroundColor: c.primary },
  segText: { fontSize: 14, fontWeight: '700', color: c.text },
  segTextOn: { color: c.onPrimary, fontWeight: '800' },
  hint: { fontSize: 13, color: c.muted, marginTop: 8, marginLeft: 4 },
  hintTop: { marginTop: 0, marginBottom: 8 },
}));
