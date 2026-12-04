/**
 * Menu déroulant (en haut à droite) : choix du compte / agenda de destination,
 * ajout d'un compte Google, mode « sans agenda », export .ics.
 */
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { CalendarOption, isGoogleType } from '../lib/calendar';
import type { Destination } from '../lib/storage';
import { themedStyles, useTheme } from '../theme';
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
};

export function AccountMenu(p: Props) {
  const insets = useSafeAreaInsets();
  const s = useStyles();
  const { c: C } = useTheme();
  const selectedId = p.destination?.kind === 'calendar' ? p.destination.id : null;
  const isLocal = p.destination?.kind === 'local';

  return (
    <Modal visible={p.visible} transparent animationType="fade" onRequestClose={p.onClose}>
      <Pressable style={s.backdrop} onPress={p.onClose}>
        <Pressable style={[s.menu, { marginTop: insets.top + 84 }]} onPress={() => {}}>
          <ScrollView bounces={false} style={{ maxHeight: 520 }}>
            <Text style={s.section}>Agenda de destination</Text>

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
              p.calendars.map((c) => (
                <Item
                  key={c.id}
                  dot={c.color ?? C.border}
                  title={c.title}
                  subtitle={
                    (isGoogleType(c.accountType) ? 'Google' : 'Téléphone') +
                    (c.account && c.account !== c.title ? ` · ${c.account}` : '')
                  }
                  selected={selectedId === c.id}
                  onPress={() =>
                    p.onChoose({ kind: 'calendar', id: c.id, title: c.title, account: c.account, color: c.color })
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

            <Item icon="account-plus-outline" title="Ajouter un compte Google" onPress={p.onAddAccount} accent />

            <View style={s.sep} />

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
            />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Item(props: {
  icon?: keyof typeof Icon.glyphMap;
  dot?: string;
  title: string;
  subtitle?: string;
  selected?: boolean;
  accent?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const s = useStyles();
  const { c: C } = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={({ pressed }) => [s.item, props.selected && s.itemSelected, pressed && { opacity: 0.6 }, props.disabled && { opacity: 0.4 }]}
      accessibilityRole="button"
      accessibilityState={{ selected: !!props.selected, disabled: !!props.disabled }}
    >
      <View style={s.iconBox}>
        {props.dot ? (
          <View style={[s.dot, { backgroundColor: props.dot }]} />
        ) : (
          <Icon name={props.icon!} size={24} color={props.accent ? C.link : C.text} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[s.title, props.accent && { color: C.link }]} numberOfLines={1}>
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text style={s.subtitle} numberOfLines={1}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
      {props.selected && <Icon name="check-circle" size={24} color={C.primary} />}
    </Pressable>
  );
}

const useStyles = themedStyles((C) => ({
  backdrop: { flex: 1, backgroundColor: C.dark ? 'rgba(0,0,0,0.5)' : 'rgba(30,20,10,0.25)', alignItems: 'flex-end', paddingHorizontal: 12 },
  menu: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: C.card,
    borderRadius: 22,
    paddingVertical: 8,
    elevation: 12,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
  },
  section: {
    fontSize: 13,
    fontWeight: '700',
    color: C.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 6,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 13, minHeight: 60 },
  itemSelected: { backgroundColor: C.dark ? C.neutralBg : C.bg },
  iconBox: { width: 28, alignItems: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8 },
  title: { fontSize: 17, fontWeight: '600', color: C.text },
  subtitle: { fontSize: 13, color: C.muted, marginTop: 1 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.border, marginVertical: 6, marginHorizontal: 18 },
  empty: { fontSize: 15, color: C.muted, paddingHorizontal: 18, paddingVertical: 10 },
}));
