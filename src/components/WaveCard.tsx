/**
 * Une vague (un lot) dans l'historique, sous forme d'accordéon :
 * en-tête = lot + statut + prochaine étape ; contenu = les 4 étapes + actions.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { Day, addDays, compareDays, daysBetween, formatDay, formatDayShort, nextStage, planWave } from '../lib/stages';
import type { SyncState, Wave } from '../lib/storage';
import { speciesForWave } from '../lib/species';
import type { Assessment } from '../lib/tracking';
import type { HatchCycle } from '../lib/hatching';
import type { ReminderResult } from '../lib/sync';
import { Palette, themedStyles, useTheme } from '../theme';
import { SpeciesIcon } from './SpeciesIcon';
import { WaveTrackingPanel } from './WaveTrackingPanel';
import { WaveHatchingPanel } from './WaveHatchingPanel';
import { Text } from './ui';

type Props = {
  wave: Wave;
  /** Heure de la notification, ex. « 6h00 ». */
  reminderLabel: string;
  /** Ouvre le sélecteur d'heure pour cette vague. */
  onEditReminder: () => void;
  today: Day;
  expanded: boolean;
  onToggle: () => void;
  onExport: () => void;
  onDelete: () => void;
  onReminders: (result: ReminderResult) => void;
};

const status = (C: Palette): Record<SyncState, { icon: keyof typeof Icon.glyphMap; label: string; fg: string; bg: string }> => ({
  synced: { icon: 'cloud-check-outline', label: 'Synchronisé', fg: C.success, bg: C.successBg },
  pending: { icon: 'cloud-upload-outline', label: 'Synchro en attente', fg: C.warnText, bg: C.pendingBg },
  device: { icon: 'calendar-check-outline', label: 'Agenda du téléphone', fg: C.text, bg: C.neutralBg },
  local: { icon: 'cellphone', label: "Dans l'appli", fg: C.text, bg: C.neutralBg },
  missing: { icon: 'calendar-remove-outline', label: "Retiré de l'agenda", fg: C.danger, bg: C.dangerBg },
});

function relative(n: number): string {
  if (n === 0) return "aujourd'hui";
  if (n === 1) return 'demain';
  return `dans ${n} j`;
}

export function WaveCard({ wave, reminderLabel, onEditReminder, today, expanded, onToggle, onExport, onDelete, onReminders }: Props) {
  const species = speciesForWave(wave);
  const plan = planWave(wave.j0, species);
  const next = nextStage(wave.j0, species, today);
  const [assessments, setAssessments] = useState<Assessment[] | null>(null);
  const [hatching, setHatching] = useState<HatchCycle | null>(null);
  const [trackingRevision, setTrackingRevision] = useState(0);
  const windowEnd = (step: typeof plan[number]) => addDays(wave.j0, species.until?.[step.stage.key] ?? step.stage.offsetDays);
  const activeWindow = plan.find((step) => compareDays(step.day, today) <= 0 && compareDays(windowEnd(step), today) >= 0);
  const { c: C } = useTheme();
  const s = useStyles();
  const st = status(C)[wave.sync];

  return (
    <View style={s.card}>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [s.head, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`Lot du ${formatDay(wave.j0)}, ${species.name}`}
      >
        <SpeciesIcon id={species.id} size={52} />
        <View style={{ flex: 1 }}>
          <Text style={s.lot}>Lot {formatDay(wave.j0)}</Text>
          <Text style={s.species} numberOfLines={1}>
            {species.name}
          </Text>
          <Text style={s.next} numberOfLines={1}>
            {wave.closed ? 'Incubation clôturée' : next
              ? `${next.stage.emoji} ${next.stage.label} · ${formatDayShort(next.day)} (${relative(daysBetween(today, next.day))})`
              : activeWindow ? `${activeWindow.stage.label} · fenêtre prévue en cours` : 'Calendrier théorique terminé'}
          </Text>
          <View style={[s.chip, { backgroundColor: st.bg }]}>
            <Icon name={st.icon} size={15} color={st.fg} />
            <Text style={[s.chipText, { color: st.fg }]}>
              {st.label}
              {wave.exportedAt ? ' · exporté .ics' : ''}
            </Text>
          </View>
        </View>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={30} color={C.muted} />
      </Pressable>

      {expanded && (
        <View style={s.body}>
          {plan.map((p) => {
            const past = compareDays(windowEnd(p), today) < 0;
            const isToday = compareDays(p.day, today) === 0;
            const mirage = p.stage.key === 'mirage1' || p.stage.key === 'mirage2';
            const recorded = mirage ? assessments?.some((result) => result.stage === p.stage.key) ?? false
              : p.stage.key === 'eclosoir' ? !!hatching?.transfer : !!hatching?.events.length || (!!wave.closed && !!hatching?.closures.at(-1)?.zeroConfirmed);
            const label = recorded ? p.stage.key === 'eclosoir' ? 'Mise en éclosoir renseignée' : 'Résultat enregistré'
              : past ? mirage && assessments ? 'Date prévue passée · résultat non renseigné' : 'Date prévue passée'
              : compareDays(p.day, today) > 0 ? 'Prévu' : 'Fenêtre prévue en cours';
            return (
              <View key={p.stage.key} style={s.step}>
                <Text style={s.stepEmoji}>{p.stage.emoji}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={s.stepName}>{p.stage.label}</Text>
                  <Text style={s.stepMeta}>{p.stage.span}</Text>
                  <Text style={s.stepMeta}>{label}</Text>
                </View>
                {isToday ? (
                  <View style={s.todayPill}>
                    <Text style={s.todayText}>Aujourd’hui</Text>
                  </View>
                ) : (
                  <Text style={s.stepDate}>{formatDayShort(p.day)}</Text>
                )}
                {recorded && <Icon name="check-circle" size={20} color={C.success} style={{ marginLeft: 6 }} />}
              </View>
            );
          })}

          {wave.closed ? <Text style={s.info}>Incubation clôturée · rappels Eier arrêtés pour cette vague.</Text> : next ? (
            <Pressable
              onPress={onEditReminder}
              style={({ pressed }) => [s.reminderRow, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
              accessibilityLabel={`Rappel de ce lot à ${reminderLabel}. Modifier l'heure.`}
            >
              <Text style={[s.info, { flex: 1, marginTop: 0 }]}>
                {(wave.notificationIds?.length ?? 0) > 0
                  ? `🔔 Notification Eier à ${reminderLabel} le jour de chaque étape à venir`
                  : `🔕 Pas de notification Eier programmée (autorisez les notifications) · rappel à ${reminderLabel}`}
              </Text>
              <Text style={s.edit}>Modifier</Text>
            </Pressable>
          ) : (
            <Text style={s.info}>🔔 Toutes les notifications de ce lot sont passées</Text>
          )}
          <Text style={s.info}>
            {wave.destination === 'calendar'
              ? `📅 ${wave.calendarAccount || wave.calendarTitle || 'Agenda'}`
              : '📱 Enregistrée dans l’appli — exportez-la pour l’ajouter à Google Agenda'}
            {wave.sync === 'synced' && wave.syncedAt
              ? ` · synchronisé le ${new Date(wave.syncedAt).toLocaleDateString('fr-FR')}`
              : ''}
          </Text>

          <WaveTrackingPanel wave={wave} today={today} onAssessmentsChange={setAssessments} physicalTransfer={!!hatching?.transfer && hatching.transfer.mode === 'physical'}
            onSaved={() => setTrackingRevision((revision) => revision + 1)} />
          <WaveHatchingPanel wave={wave} today={today} trackingRevision={trackingRevision} onCycleChange={setHatching} onReminders={onReminders} />
          <View style={s.actions}>
            <Pressable onPress={onExport} style={({ pressed }) => [s.btn, pressed && { opacity: 0.6 }]}>
              <Icon name="export-variant" size={20} color={C.text} />
              <Text style={s.btnText}>Exporter .ics</Text>
            </Pressable>
            <Pressable onPress={onDelete} style={({ pressed }) => [s.btn, s.btnDanger, pressed && { opacity: 0.6 }]}>
              <Icon name="trash-can-outline" size={20} color={C.danger} />
              <Text style={[s.btnText, { color: C.danger }]}>Supprimer</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const useStyles = themedStyles((C) => ({
  card: { backgroundColor: C.card, borderRadius: 20, marginBottom: 12, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  lot: { fontSize: 20, fontWeight: '800', color: C.text },
  species: { fontSize: 15, color: C.muted, fontWeight: '700', marginTop: 1 },
  next: { fontSize: 15, color: C.text, marginTop: 4 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 8,
  },
  chipText: { fontSize: 13, fontWeight: '700' },
  body: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border, paddingHorizontal: 18, paddingBottom: 16 },
  step: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  stepEmoji: { fontSize: 24, width: 32, textAlign: 'center' },
  stepName: { fontSize: 17, fontWeight: '600', color: C.text },
  stepMeta: { fontSize: 13, color: C.muted },
  stepDate: { fontSize: 16, fontWeight: '700', color: C.text },
  todayPill: { backgroundColor: C.dark ? C.primary : C.link, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  todayText: { color: C.onPrimary, fontWeight: '800', fontSize: 13 },
  info: { fontSize: 14, color: C.muted, marginTop: 6 },
  reminderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6, minHeight: 44 },
  edit: { fontSize: 15, fontWeight: '800', color: C.link },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  btn: {
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 50,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: C.border,
  },
  btnDanger: { borderColor: C.dangerBg, backgroundColor: C.dangerBg },
  btnText: { fontSize: 16, fontWeight: '700', color: C.text },
}));
