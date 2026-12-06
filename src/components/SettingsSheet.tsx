/**
 * Réglages (bouton ⚙ en haut à droite) : agenda de destination et compte Google,
 * heure de la notification, apparence (automatique / clair / sombre), export .ics.
 */
import { useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { CalendarOption, isGoogleType } from '../lib/calendar';
import type { Destination } from '../lib/storage';
import { formatTime } from '../lib/stages';
import { ThemePref, themedStyles, useTheme } from '../theme';
import { Text } from './ui';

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
};

const THEMES: { pref: ThemePref; label: string; icon: keyof typeof Icon.glyphMap }[] = [
  { pref: 'system', label: 'Automatique', icon: 'theme-light-dark' },
  { pref: 'light', label: 'Clair', icon: 'white-balance-sunny' },
  { pref: 'dark', label: 'Sombre', icon: 'weather-night' },
];

export function SettingsSheet(p: Props) {
  const s = useStyles();
  const { c, pref, setPref } = useTheme();
  const insets = useSafeAreaInsets();
  const [pickTime, setPickTime] = useState(false);
  const selectedId = p.destination?.kind === 'calendar' ? p.destination.id : null;
  const isLocal = p.destination?.kind === 'local';

  const onTime = (e: DateTimePickerEvent, d?: Date) => {
    setPickTime(Platform.OS === 'ios');
    if (e.type === 'set' && d) p.onReminderChange(d.getHours() * 60 + d.getMinutes());
  };
  const timeValue = new Date();
  timeValue.setHours(Math.floor(p.reminderMinutes / 60), p.reminderMinutes % 60, 0, 0);

  return (
    <Modal visible={p.visible} animationType="slide" transparent onRequestClose={p.onClose}>
      <View style={[s.backdrop, { paddingTop: insets.top + 24 }]}>
        <View style={s.sheet}>
          <View style={s.grabber} />
          <View style={s.head}>
            <Text style={s.title} accessibilityRole="header">
              Réglages
            </Text>
            <Pressable onPress={p.onClose} hitSlop={8} style={s.close} accessibilityRole="button" accessibilityLabel="Fermer">
              <Icon name="close" size={24} color={c.text} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={[s.body, { paddingBottom: insets.bottom + 24 }]}>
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
            <Text style={s.section}>Fiabilité des rappels</Text>
            <View style={s.card}>
              <View style={[s.item, s.itemSep]}>
                <View style={s.iconBox}>
                  <Icon name="shield-check-outline" size={24} color={c.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.itemTitle}>Veille en arrière-plan</Text>
                  <Text style={s.itemSub}>
                    Une notification discrète garde Eier actif pour que les rappels sonnent même appli fermée. Presque
                    aucune batterie.
                  </Text>
                </View>
                <Switch
                  value={p.keepAliveOn}
                  onValueChange={p.onKeepAlive}
                  trackColor={{ false: c.border, true: c.primary }}
                  thumbColor={c.card}
                  accessibilityLabel="Veille en arrière-plan"
                />
              </View>
              {p.batteryOk ? (
                <Item icon="battery-check-outline" title="Batterie : Eier n'est pas restreint" subtitle="Android le laisse fonctionner en arrière-plan" onPress={p.onBattery} />
              ) : (
                <Item
                  icon="battery-alert-variant-outline"
                  title="Autoriser Eier en arrière-plan"
                  subtitle="L'économiseur de batterie peut retarder ou bloquer les rappels"
                  onPress={p.onBattery}
                  accent
                />
              )}
              {p.autostart && (
                <Item
                  icon="rocket-launch-outline"
                  title="Démarrage automatique"
                  subtitle="Autorisez Eier dans l'écran de votre téléphone (Tecno, Infinix, Xiaomi…)"
                  onPress={p.onAutostart}
                  accent
                />
              )}
              <Item
                icon="bell-check-outline"
                title="Tester une notification"
                subtitle="Arrive dans 1 minute : fermez l'appli pour vérifier"
                onPress={p.onTest}
                last
              />
            </View>
            <Text style={s.hint}>
              Astuce : dans les applis récentes, verrouillez Eier (cadenas) pour que le téléphone ne le ferme pas.
            </Text>

            {pickTime && <DateTimePicker value={timeValue} mode="time" is24Hour display="default" onChange={onTime} />}

            {/* Apparence */}
            <Text style={s.section}>Apparence</Text>
            <View style={s.segment} accessibilityRole="radiogroup">
              {THEMES.map((t) => {
                const on = pref === t.pref;
                return (
                  <Pressable
                    key={t.pref}
                    onPress={() => setPref(t.pref)}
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

            {/* Export */}
            <Text style={s.section}>Sauvegarde</Text>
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
        <Text style={[s.itemTitle, props.accent && { color: c.link }]} numberOfLines={1}>
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text style={s.itemSub} numberOfLines={2}>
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
}));
