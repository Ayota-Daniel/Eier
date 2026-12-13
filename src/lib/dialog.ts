import type { Palette } from '../theme';

export const DIALOG_VARIANTS = {
  info: { icon: 'information-outline', ink: 'link', tint: 'primaryTint' },
  success: { icon: 'check-circle-outline', ink: 'success', tint: 'successBg' },
  warning: { icon: 'alert-outline', ink: 'warnText', tint: 'warnBg' },
  error: { icon: 'alert-circle-outline', ink: 'danger', tint: 'dangerBg' },
  confirmation: { icon: 'help-circle-outline', ink: 'link', tint: 'primaryTint' },
  destructive: { icon: 'alert-octagon-outline', ink: 'danger', tint: 'dangerBg' },
} as const satisfies Record<string, { icon: string; ink: keyof Palette; tint: keyof Palette }>;

export type DialogAction = { key: string; label: string; tone?: 'secondary' | 'destructive' };
export type DialogOptions = {
  title: string;
  message?: string;
  variant?: keyof typeof DIALOG_VARIANTS;
  actions?: DialogAction[];
};
export type OpenDialog = DialogOptions & { id: number; actions: DialogAction[] };

export function createDialogController(onChange: (dialog: OpenDialog | null) => void) {
  let id = 0;
  let active: { dialog: OpenDialog; resolve: (value: string | null) => void } | null = null;

  function show(options: DialogOptions): Promise<string | null> {
    if (active) return Promise.resolve(null);
    const dialog = { ...options, id: ++id, actions: options.actions ?? [{ key: 'ok', label: 'OK' }] };
    return new Promise((resolve) => {
      active = { dialog, resolve };
      onChange(dialog);
    });
  }

  function close(dialogId: number, action: string | null) {
    if (!active || active.dialog.id !== dialogId) return;
    if (action !== null && !active.dialog.actions.some(({ key }) => key === action)) return;
    const { resolve } = active;
    active = null;
    onChange(null);
    resolve(action);
  }
  return { show, close };
}
