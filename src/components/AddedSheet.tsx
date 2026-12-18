/**
 * Feuille de confirmation qui remonte du bas après l'ajout d'une vague :
 * les 4 dates, où elle est enregistrée, l'heure du rappel.
 */
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { compareDays, dayFromDate, formatDay, formatDayShort, planWave } from '../lib/stages';
import type { Wave } from '../lib/storage';
import { speciesForWave } from '../lib/species';
import { themedStyles, useTheme } from '../theme';
import { SpeciesIcon } from './SpeciesIcon';
import { Text } from './ui';

type Props = {
  wave: Wave | null;
  /** Heure de la notification, ex. « 6h00 ». */
  reminderLabel: string;
  /** « Google Agenda · eleveur@gmail.com », « Agenda · Personnel »… */
  whereLabel: string;
  onClose: () => void;
  onShowLot: () => void;
  onExport: () => void;
};

export function AddedSheet({ wave, reminderLabel, whereLabel, onClose, onShowLot, onExport }: Props) {
  const s = useStyles();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  if (!wave) return null;

  const species = speciesForWave(wave);
  const today = dayFromDate(new Date());
  const local = wave.destination === 'local';
  const reminders = (wave.notificationIds?.length ?? 0) > 0;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Fermer">
        <Pressable style={[s.sheet, { paddingBottom: insets.bottom + 20 }]} onPress={() => {}}>
          <View style={s.grabber} />
          <View style={s.top}>
            <View style={s.okCircle}>
              <Icon name="check-bold" size={34} color={c.success} />
            </View>
            <Text style={s.title} accessibilityRole="header">
              {local ? 'Vague enregistrée' : 'Vague ajoutée'}
            </Text>
            <View style={s.subRow}>
              <SpeciesIcon id={species.id} size={30} />
              <Text style={s.sub}>
                {species.name} · Lot {formatDay(wave.j0)}
              </Text>
            </View>
          </View>

          <View style={s.dates}>
            {planWave(wave.j0, species).map((p, i) => {
              const past = compareDays(p.day, today) < 0;
              return (
                <View key={p.stage.key}>
                  {i > 0 && <View style={s.sep} />}
                  <View style={[s.dateRow, past && { opacity: 0.45 }]}>
                    <Text style={s.stage}>
                      {p.stage.emoji} {p.stage.label}
                    </Text>
                    <Text style={s.when}>
                      {p.stage.span} · {formatDayShort(p.day)}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>

          <View style={s.infos}>
            <Info icon={local ? 'cellphone' : 'calendar-blank-outline'} text={local ? "Dans l'appli uniquement. Pour un rappel qui sonne même si le téléphone ferme Eier, exportez-la vers Google Agenda" : `Dans ${whereLabel}`} />
            <Info
              icon={reminders ? 'bell-outline' : 'bell-off-outline'}
              text={reminders ? `Rappel à ${reminderLabel} le jour de chaque étape, même sans Internet` : 'Notifications désactivées : pas de rappel de l’appli'}
            />
            {wave.sync === 'pending' && (
              <Info icon="cloud-upload-outline" text="Vous serez prévenu dès que Google Agenda sera synchronisé" />
            )}
          </View>

          <Pressable
            onPress={onShowLot}
            style={({ pressed }) => [s.primary, pressed && { backgroundColor: c.primaryDark }]}
            accessibilityRole="button"
          >
            <Text style={s.primaryText}>Ouvrir la vague</Text>
          </Pressable>
          {local && (
            <Pressable onPress={onExport} style={({ pressed }) => [s.secondary, pressed && { opacity: 0.6 }]} accessibilityRole="button">
              <Icon name="export-variant" size={20} color={c.text} />
              <Text style={s.secondaryText}>Exporter en .ics</Text>
            </Pressable>
          )}
          <Pressable onPress={onClose} style={s.link} hitSlop={8} accessibilityRole="button">
            <Text style={s.linkText}>Retour à l’accueil</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Info({ icon, text }: { icon: keyof typeof Icon.glyphMap; text: string }) {
  const s = useStyles();
  const { c } = useTheme();
  return (
    <View style={s.info}>
      <Icon name={icon} size={20} color={c.soft} />
      <Text style={s.infoText}>{text}</Text>
    </View>
  );
}

const useStyles = themedStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.backdrop, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: c.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 14,
  },
  grabber: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.border },
  top: { alignItems: 'center', gap: 6, marginTop: 6 },
  okCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: c.successBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 26, fontWeight: '800', color: c.text, marginTop: 4 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sub: { fontSize: 16, color: c.soft, fontWeight: '600' },
  dates: { backgroundColor: c.bg, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 6 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: c.border },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 },
  stage: { flex: 1, fontSize: 16, fontWeight: '700', color: c.text },
  when: { fontSize: 15, color: c.soft, fontVariant: ['tabular-nums'] },
  infos: { gap: 8 },
  info: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  infoText: { flex: 1, fontSize: 15, color: c.soft },
  primary: {
    minHeight: 64,
    borderRadius: 20,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryText: { fontSize: 20, fontWeight: '800', color: c.onPrimary },
  secondary: {
    minHeight: 54,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: c.border,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { fontSize: 17, fontWeight: '700', color: c.text },
  link: { alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 6 },
  linkText: { fontSize: 16, fontWeight: '800', color: c.link },
}));
