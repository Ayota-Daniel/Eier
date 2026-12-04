/**
 * Choix de l'espèce : carte sur l'écran principal (avec aperçu des 4 dates)
 * + feuille de sélection en tuiles (recherche, filtres par famille).
 */
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { GROUPS, GROUP_SHORT, POPULAR_IDS, SPECIES, Species, SpeciesGroup, hatchLabel, stageSpan } from '../lib/species';
import { Day, formatDayShort, planWave } from '../lib/stages';
import { themedStyles, useTheme } from '../theme';
import { SpeciesIcon } from './SpeciesIcon';
import { Text, TextInput } from './ui';

/** Carte « Espèce » + aperçu des dates pour le J0 choisi. */
export function SpeciesCard({ species, j0, onPress }: { species: Species; j0: Day; onPress: () => void }) {
  const s = useStyles();
  const plan = planWave(j0, species);
  return (
    <View style={s.card}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [s.cardHead, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
        accessibilityLabel={`Espèce : ${species.name}. Toucher pour changer.`}
      >
        <SpeciesIcon id={species.id} size={56} />
        <View style={{ flex: 1 }}>
          <Text style={s.cardLabel}>Espèce</Text>
          <Text style={s.cardName} numberOfLines={2}>
            {species.name}
          </Text>
          <Text style={s.cardMeta}>Éclosion à {hatchLabel(species)}</Text>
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

/** Sans accents ni majuscules, pour la recherche (« peKIn » trouve « Pékin »). */
const fold = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const POPULAR = POPULAR_IDS.map((id) => SPECIES.find((x) => x.id === id)!).filter(Boolean);
const OTHERS = SPECIES.filter((x) => !POPULAR_IDS.includes(x.id));

/** Feuille de sélection de l'espèce, en tuiles. */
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
  const s = useStyles();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<SpeciesGroup | null>(null);

  const sections = useMemo((): { title: string; items: Species[] }[] => {
    const q = fold(query.trim());
    if (q) {
      const items = SPECIES.filter((x) => fold(`${x.name} ${x.group}`).includes(q));
      return [{ title: items.length ? `${items.length} résultat${items.length > 1 ? 's' : ''}` : '', items }];
    }
    if (group) return [{ title: group, items: SPECIES.filter((x) => x.group === group) }];
    return [
      { title: 'Les plus incubées', items: POPULAR },
      { title: 'Autres espèces', items: OTHERS },
    ];
  }, [query, group]);

  const close = () => {
    setQuery('');
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <View style={[s.backdrop, { paddingTop: insets.top + 24 }]}>
        <View style={s.sheet}>
          <View style={s.grabber} />
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>Quelle espèce incubez-vous ?</Text>
            <Pressable onPress={close} hitSlop={8} style={s.close} accessibilityRole="button" accessibilityLabel="Fermer">
              <Icon name="close" size={24} color={c.text} />
            </Pressable>
          </View>

          <View style={s.search}>
            <Icon name="magnify" size={22} color={c.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Rechercher : caille, oie, paon…"
              placeholderTextColor={c.muted}
              style={s.searchInput}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Rechercher une espèce"
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Effacer la recherche">
                <Icon name="close-circle" size={20} color={c.muted} />
              </Pressable>
            ) : null}
          </View>

          {!query && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chipsBar} contentContainerStyle={s.chips}>
              <Chip label="Toutes" active={!group} onPress={() => setGroup(null)} />
              {GROUPS.map((g) => (
                <Chip key={g} label={GROUP_SHORT[g]} active={group === g} onPress={() => setGroup(g)} />
              ))}
            </ScrollView>
          )}

          <ScrollView
            contentContainerStyle={[s.list, { paddingBottom: insets.bottom + 20 }]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {sections.map((sec) => (
              <View key={sec.title || 'res'}>
                {sec.title ? <Text style={s.section}>{sec.title}</Text> : null}
                {sec.items.length === 0 ? (
                  <Text style={s.empty}>Aucune espèce ne correspond à « {query.trim()} ».</Text>
                ) : (
                  <View style={s.tiles}>
                    {sec.items.map((item) => (
                      <Tile
                        key={item.id}
                        species={item}
                        selected={item.id === selectedId}
                        onPress={() => {
                          setQuery('');
                          onSelect(item);
                        }}
                      />
                    ))}
                  </View>
                )}
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const s = useStyles();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.chip, active && s.chipOn, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[s.chipText, active && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Tile({ species, selected, onPress }: { species: Species; selected: boolean; onPress: () => void }) {
  const s = useStyles();
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.tile, selected && s.tileOn, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${species.name}, éclosion ${hatchLabel(species)}, mirages ${stageSpan(species, 'mirage1')} et ${stageSpan(species, 'mirage2')}`}
    >
      {selected && (
        <View style={s.check}>
          <Icon name="check" size={16} color={c.onPrimary} />
        </View>
      )}
      <SpeciesIcon id={species.id} size={72} />
      <Text style={s.tileName} numberOfLines={2}>
        {species.name}
      </Text>
      <Text style={s.tileMeta}>Éclosion {hatchLabel(species)}</Text>
    </Pressable>
  );
}

const useStyles = themedStyles((c) => ({
  card: { backgroundColor: c.card, borderRadius: 24, marginTop: 16, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 },
  cardLabel: { fontSize: 13, color: c.muted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  cardName: { fontSize: 20, fontWeight: '800', color: c.text },
  cardMeta: { fontSize: 14, color: c.muted, marginTop: 2 },
  change: { fontSize: 15, fontWeight: '800', color: c.link },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  cell: { width: '50%', paddingHorizontal: 6, paddingVertical: 8 },
  cellTop: { fontSize: 14, color: c.text, fontWeight: '700' },
  cellDate: { fontSize: 14, color: c.muted, marginTop: 2 },

  backdrop: { flex: 1, backgroundColor: c.backdrop },
  sheet: { flex: 1, backgroundColor: c.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  grabber: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.border, marginTop: 10 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 12 },
  sheetTitle: { flex: 1, fontSize: 22, fontWeight: '800', color: c.text },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: c.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: c.bg,
    borderRadius: 16,
    paddingHorizontal: 14,
    marginHorizontal: 20,
    minHeight: 52,
  },
  searchInput: { flex: 1, fontSize: 16, color: c.text, minHeight: 48, paddingVertical: 0 },
  chipsBar: { flexGrow: 0, flexShrink: 0, height: 56, marginTop: 10 },
  chips: { gap: 8, paddingHorizontal: 20, alignItems: 'center' },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: c.border,
    backgroundColor: c.card,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: c.text, borderColor: c.text },
  chipText: { fontSize: 15, fontWeight: '700', color: c.text },
  chipTextOn: { color: c.card, fontWeight: '800' },
  list: { paddingHorizontal: 20 },
  section: {
    fontSize: 13,
    fontWeight: '700',
    color: c.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 18,
    marginBottom: 10,
  },
  empty: { fontSize: 16, color: c.muted, paddingVertical: 16 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  tile: {
    width: '48.4%',
    minHeight: 158,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: c.border,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'flex-end',
    padding: 12,
    gap: 2,
  },
  tileOn: { borderWidth: 2.5, borderColor: c.primary, backgroundColor: c.primaryTint },
  check: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: c.dark ? c.primary : c.link,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileName: { fontSize: 16, fontWeight: '800', color: c.text, textAlign: 'center', marginTop: 6 },
  tileMeta: { fontSize: 13, color: c.soft, textAlign: 'center' },
}));
