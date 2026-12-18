/**
 * Nouvelle incubation (M4UX) : le formulaire de l’ancien écran principal, déplacé dans
 * sa propre page. La date J0 choisie ici ne change pas la date du tableau de bord.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Day, dayFromDate, dayKey, dayToLocalDate, formatDay, formatDayLong, formatTime } from '../lib/stages';
import { DEFAULT_SPECIES_ID, getSpecies, type Species } from '../lib/species';
import { loadLastSpecies, saveLastSpecies, waveReminderMinutes, type Wave } from '../lib/storage';
import { parseEggCount } from '../lib/tracking';
import { themedStyles, useTheme } from '../theme';
import { AddedSheet } from './AddedSheet';
import { useApp } from './AppProvider';
import { useDialog } from './AppDialog';
import { openWave } from './navigation';
import { ScreenHeader } from './ScreenHeader';
import { SpeciesCard, SpeciesSheet } from './SpeciesPicker';
import { Text, TextInput } from './ui';

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

export function NewWaveScreen() {
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const dialog = useDialog();
  const [j0, setJ0] = useState<Day>(() => dayFromDate(new Date()));
  const [showPicker, setShowPicker] = useState(false);
  const [speciesId, setSpeciesId] = useState(DEFAULT_SPECIES_ID);
  const [speciesOpen, setSpeciesOpen] = useState(false);
  const [minutes, setMinutes] = useState(app.defaultReminderMinutes);
  const [pickTime, setPickTime] = useState(false);
  const [eggCount, setEggCount] = useState('');
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<Wave | null>(null);
  const species = getSpecies(speciesId);
  const today = dayFromDate(new Date());
  const isToday = dayKey(j0) === dayKey(today);

  useEffect(() => {
    loadLastSpecies().then((id) => { if (id) setSpeciesId(getSpecies(id).id); }).catch(() => {});
  }, []);

  const onDateChange = (e: DateTimePickerEvent, date?: Date) => {
    setShowPicker(Platform.OS === 'ios');
    if (e.type === 'set' && date) setJ0(dayFromDate(date));
  };

  const add = async () => {
    if (busy) return;
    Keyboard.dismiss();
    let count: number | undefined;
    try {
      count = eggCount.trim() ? parseEggCount(eggCount, 1) : undefined;
    } catch (error) {
      void dialog({ title: 'Nombre d’œufs invalide', variant: 'error', message: error instanceof Error ? error.message : 'Saisie invalide.' });
      return;
    }
    setBusy(true);
    try {
      const wave = await app.createWave({ j0, species, reminderMinutes: minutes, eggCount: count });
      if (wave) {
        setEggCount('');
        setAdded(wave);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title="Nouvelle incubation" onBack={goBack} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={s.label}>Mise en incubateur (J0)</Text>
        <Pressable onPress={() => setShowPicker(true)} style={({ pressed }) => [s.dateBtn, pressed && s.pressed]} accessibilityRole="button"
          accessibilityLabel={`Date de mise en incubateur : ${formatDayLong(j0)}. Toucher pour changer.`}>
          <Text style={s.dateBig}>{formatDay(j0)}</Text>
          <Text style={s.dateSmall}>{isToday ? 'Aujourd’hui · ' : ''}{formatDayLong(j0)}</Text>
          <Text style={s.dateHint}>Toucher pour changer</Text>
        </Pressable>
        {!isToday && <Pressable onPress={() => setJ0(today)} hitSlop={12} style={s.todayLink}>
          <Text style={s.todayLinkText}>↺ Revenir à aujourd’hui</Text>
        </Pressable>}
        {showPicker && <DateTimePicker value={dayToLocalDate(j0)} mode="date" display={Platform.OS === 'ios' ? 'inline' : 'default'} onChange={onDateChange} />}

        <SpeciesCard species={species} j0={j0} onPress={() => setSpeciesOpen(true)} />

        <Pressable onPress={() => setPickTime(true)} style={({ pressed }) => [s.timeRow, pressed && s.pressed]} accessibilityRole="button"
          accessibilityLabel={`Heure du rappel : ${formatTime(minutes)}. Toucher pour changer.`}>
          <Icon name="bell-ring-outline" size={26} color={c.text} />
          <View style={{ flex: 1 }}>
            <Text style={s.timeLabel}>Heure du rappel</Text>
            <Text style={s.timeHint}>Le jour de chaque étape de cette vague</Text>
          </View>
          <View style={s.timePill}><Text style={s.timeValue}>{formatTime(minutes)}</Text></View>
        </Pressable>
        {pickTime && <DateTimePicker value={new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)} mode="time" is24Hour display="default"
          onChange={(e, d) => {
            setPickTime(false);
            if (e.type === 'set' && d) {
              setMinutes(d.getHours() * 60 + d.getMinutes());
              Haptics.selectionAsync();
            }
          }} />}

        <View style={s.eggCard}>
          <Text style={s.timeLabel}>Nombre d’œufs</Text>
          <TextInput value={eggCount} onChangeText={setEggCount} editable={!busy} inputMode="numeric" accessibilityLabel="Nombre d’œufs"
            placeholder="Facultatif" placeholderTextColor={c.muted} style={s.eggInput} />
        </View>

        <Pressable onPress={add} disabled={busy || !app.initialized} style={({ pressed }) => [s.primary, (pressed || busy) && s.primaryPressed]} accessibilityRole="button">
          {busy ? <ActivityIndicator color={c.onPrimary} size="large" /> : <Text style={s.primaryText}>Ajouter la vague</Text>}
        </Pressable>
        <Pressable onPress={app.openSettings} style={s.destRow} hitSlop={8} accessibilityRole="button" accessibilityLabel="Changer la destination dans les réglages">
          <Icon name={app.destinationIsGoogle ? 'google' : app.destination?.kind === 'calendar' ? 'calendar-outline' : 'cellphone'} size={16} color={c.muted} />
          <Text style={s.destText} numberOfLines={1}>
            {app.destination?.kind === 'calendar' ? `${app.destinationIsGoogle ? 'Google Agenda' : 'Agenda'} · ${app.destinationLabel}` : app.destinationLabel}
          </Text>
        </Pressable>
        {!app.notificationsOn && <Pressable onPress={app.enableNotifications} style={s.notif} accessibilityRole="button">
          <Icon name="bell-off-outline" size={22} color={c.warnText} />
          <Text style={s.notifText}>Notifications désactivées : vous ne serez pas prévenu le jour J. Toucher pour activer.</Text>
        </Pressable>}
      </ScrollView>

      <SpeciesSheet visible={speciesOpen} selectedId={species.id} onClose={() => setSpeciesOpen(false)}
        onSelect={(sp: Species) => {
          setSpeciesId(sp.id);
          saveLastSpecies(sp.id).catch(app.showStorageError);
          setSpeciesOpen(false);
          Haptics.selectionAsync();
        }} />
      <AddedSheet wave={added} reminderLabel={added ? formatTime(waveReminderMinutes(added)) : ''} whereLabel={added ? app.whereLabel(added) : ''}
        onClose={() => {
          setAdded(null);
          router.dismissTo('/');
        }}
        onShowLot={() => {
          const id = added?.id;
          setAdded(null);
          if (id) openWave(id, { section: 'summary' }, true);
        }}
        onExport={() => {
          const w = added;
          if (w) void app.exportWaves([w]);
        }} />
    </SafeAreaView>
  );
}

const useStyles = themedStyles((c) => ({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { paddingHorizontal: 20, paddingBottom: 40 },
  label: { fontSize: 14, fontWeight: '700', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 10 },
  pressed: { opacity: 0.6 },
  dateBtn: { backgroundColor: c.card, borderRadius: 24, paddingVertical: 20, paddingHorizontal: 20, alignItems: 'center', borderWidth: 2, borderColor: c.primarySoft },
  dateBig: { fontSize: 40, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
  dateSmall: { fontSize: 17, color: c.text, marginTop: 4, textAlign: 'center' },
  dateHint: { fontSize: 14, color: c.link, marginTop: 8, fontWeight: '700' },
  todayLink: { alignSelf: 'center', paddingVertical: 10 },
  todayLinkText: { color: c.link, fontSize: 16, fontWeight: '700' },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.card, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 14, marginTop: 12, minHeight: 72 },
  timeLabel: { fontSize: 16, fontWeight: '800', color: c.text },
  timeHint: { fontSize: 13, color: c.muted, marginTop: 1 },
  timePill: { backgroundColor: c.primaryTint, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 },
  timeValue: { fontSize: 20, fontWeight: '800', color: c.link, fontVariant: ['tabular-nums'] },
  eggCard: { backgroundColor: c.card, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10, gap: 3, marginTop: 10 },
  eggInput: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: c.border, borderRadius: 10, color: c.text, fontSize: 16 },
  primary: {
    backgroundColor: c.primary, borderRadius: 24, minHeight: 76, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, marginTop: 20,
    elevation: 3, shadowColor: c.dark ? '#000000' : c.primary, shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 6 },
  },
  primaryPressed: { backgroundColor: c.primaryDark },
  primaryText: { color: c.onPrimary, fontSize: 22, fontWeight: '800', textAlign: 'center' },
  destRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12, minHeight: 32 },
  destText: { fontSize: 14, color: c.muted, flexShrink: 1 },
  notif: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.warnBg, borderRadius: 14, padding: 14, marginTop: 16 },
  notifText: { flex: 1, color: c.warnText, fontSize: 14, fontWeight: '600' },
}));
