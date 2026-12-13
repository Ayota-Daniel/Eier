import { createContext, useContext, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createDialogController, DIALOG_VARIANTS, type OpenDialog } from '../lib/dialog';
import { themedStyles, useTheme } from '../theme';
import { Text } from './ui';

const DialogContext = createContext<ReturnType<typeof createDialogController>['show']>(async () => null);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [controller] = useState(() => createDialogController(setDialog));
  return (
    <DialogContext.Provider value={controller.show}>
      {children}
      {dialog && <AppDialog dialog={dialog} onClose={(action) => controller.close(dialog.id, action)} />}
    </DialogContext.Provider>
  );
}

export const useDialog = () => useContext(DialogContext);

function AppDialog({ dialog, onClose }: { dialog: OpenDialog; onClose: (action: string | null) => void }) {
  const { c } = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const palette = DIALOG_VARIANTS[dialog.variant ?? 'info'];
  const dismiss = () => onClose(null);

  return (
    <Modal transparent animationType="none" onRequestClose={dismiss}>
      <View style={[s.backdrop, { paddingTop: Math.max(24, insets.top), paddingBottom: Math.max(24, insets.bottom) }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} accessible={false} importantForAccessibility="no" />
        <View style={s.card} accessibilityViewIsModal onAccessibilityEscape={dismiss} testID="app-dialog">
          <ScrollView style={s.content} bounces={false}>
            <View style={s.heading}>
              <View style={[s.symbol, { backgroundColor: c[palette.tint] }]} accessible={false}>
                <Icon name={palette.icon} size={24} color={c[palette.ink]} />
              </View>
              <Text style={s.title} accessibilityRole="header" accessibilityLiveRegion="polite">{dialog.title}</Text>
            </View>
            {dialog.message && <Text style={s.message}>{dialog.message}</Text>}
          </ScrollView>
          <View style={s.actions}>
            {dialog.actions.map(({ key, label, tone }) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                onPress={() => onClose(key)}
                style={({ pressed }) => [s.button, tone === 'secondary' && s.secondary, tone === 'destructive' && s.destructive, pressed && s.pressed]}
              >
                <Text style={[s.buttonLabel, tone === 'secondary' && s.secondaryLabel, tone === 'destructive' && s.destructiveLabel]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.backdrop, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 },
  card: { width: '100%', maxWidth: 460, maxHeight: '100%', padding: 20, gap: 20, borderRadius: 24, borderWidth: 1, borderColor: c.border, backgroundColor: c.card },
  content: { flexShrink: 1, flexGrow: 0 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  symbol: { width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: c.text, fontSize: 22, fontWeight: '800' },
  message: { marginTop: 16, color: c.soft, fontSize: 16, lineHeight: 23 },
  actions: { gap: 8 },
  button: { minHeight: 48, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: c.dark ? c.primary : c.link },
  secondary: { backgroundColor: c.neutralBg },
  destructive: { backgroundColor: c.dangerBg, borderWidth: 1, borderColor: c.danger },
  pressed: { opacity: 0.7 },
  buttonLabel: { textAlign: 'center', color: c.onPrimary, fontSize: 16, fontWeight: '800' },
  secondaryLabel: { color: c.text },
  destructiveLabel: { color: c.danger },
}));
