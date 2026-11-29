/**
 * Choix de l'espèce : carte sur l'écran principal (avec aperçu des 4 dates)
 * + feuille de sélection regroupée par familles.
 */
import { Modal, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { Species, hatchLabel, speciesByGroup, stageSpan } from '../lib/species';
import { Day, formatDayShort, planWave } from '../lib/stages';
import { C } from '../theme';

/** Carte « Espèce » + aperçu des dates pour le J0 choisi. */
export function SpeciesCard({ species, j0, onPress }: { species: Species; j0: Day; onPress: () => void }) {
  const plan = planWave(j0, species);
  return (
    <View style={s.card}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [s.cardHead, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
        accessibilityLabel={`Espèce : ${species.name}. Toucher pour changer.`}
      >
        <Text style={s.bigEmoji}>{species.emoji}</Text>
        <View style={{ flex: 1 }}>
          <Text style={s.cardLabel}>Espèce</Text>
          <Text style={s.cardName} numberOfLines={2}>
            {species.name}
          </Text>
          <Text style={s.cardMeta}>
            Éclosion à {hatchLabel(species)}
          </Text>
        </View>
        <Text style={s.change}>Changer</Text>
      </Pressable>
      <View style={s.grid}>
        {plan.map((p) => (
          <View key={p.stage.key} style={s.cell}>
            <Text style={s.cellTop}>
              {p.stage.emoji} {p.stage.label}
            </Text>
            <Text style={s.cellDate}>
              {p.stage.span} · {formatDayShort(p.day)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Feuille de sélection de l'espèce. */
export function SpeciesSheet({
  visible,
  selectedId,
  onSelect,
  onClose,
}: {
  visible: boolean;
  selectedId: string;
  onSelect: (s: Species) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const sections = speciesByGroup().map((g) => ({ title: g.group, data: g.items }));

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={[s.sheet, { paddingBottom: insets.bottom + 12, marginTop: insets.top + 40 }]}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>Quelle espèce incubez-vous ?</Text>
            <Pressable onPress={onClose} hitSlop={12} style={s.close} accessibilityLabel="Fermer">
              <Icon name="close" size={26} color={C.text} />
            </Pressable>
          </View>
          <SectionList
            sections={sections}
            keyExtractor={(i) => i.id}
            stickySectionHeadersEnabled
            renderSectionHeader={({ section }) => <Text style={s.section}>{section.title}</Text>}
            renderItem={({ item }) => {
              const sel = item.id === selectedId;
              return (
                <Pressable
                  onPress={() => onSelect(item)}
                  style={({ pressed }) => [s.row, sel && s.rowSel, pressed && { opacity: 0.6 }]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sel }}
                >
                  <Text style={s.rowEmoji}>{item.emoji}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowName}>{item.name}</Text>
                    <Text style={s.rowMeta}>
                      Mirages {stageSpan(item, 'mirage1')} et {stageSpan(item, 'mirage2')} · éclosoir{' '}
                      {stageSpan(item, 'eclosoir')} · éclosion {hatchLabel(item)}
                    </Text>
                  </View>
                  {sel && <Icon name="check-circle" size={24} color={C.primary} />}
                </Pressable>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 24, marginTop: 16, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 },
  bigEmoji: { fontSize: 40 },
  cardLabel: { fontSize: 13, color: C.muted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  cardName: { fontSize: 20, fontWeight: '800', color: C.text },
  cardMeta: { fontSize: 14, color: C.muted, marginTop: 2 },
  change: { fontSize: 15, fontWeight: '700', color: C.primary },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  cell: { width: '50%', paddingHorizontal: 6, paddingVertical: 8 },
  cellTop: { fontSize: 14, color: C.text, fontWeight: '600' },
  cellDate: { fontSize: 14, color: C.muted, marginTop: 2 },

  backdrop: { flex: 1, backgroundColor: 'rgba(30,20,10,0.35)' },
  sheet: { flex: 1, backgroundColor: C.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 },
  sheetTitle: { flex: 1, fontSize: 22, fontWeight: '800', color: C.text },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  section: {
    backgroundColor: C.bg,
    fontSize: 13,
    fontWeight: '700',
    color: C.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 14, minHeight: 68 },
  rowSel: { backgroundColor: '#FBF3E8' },
  rowEmoji: { fontSize: 30, width: 38, textAlign: 'center' },
  rowName: { fontSize: 17, fontWeight: '700', color: C.text },
  rowMeta: { fontSize: 13, color: C.muted, marginTop: 2 },
});
