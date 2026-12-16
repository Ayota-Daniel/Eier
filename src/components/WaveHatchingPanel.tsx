import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import {
  CLASSIFICATION_NOTE_LIMIT, HATCH_NOTE_LIMIT, NON_HATCHED_CATEGORIES, closureCompleteness, closureRevision, effectiveEnd, hatchSummary,
  type ClosureInput, type ClosureSnapshot, type HatchChange, type HatchCycle, type HatchEvent, type HatchMortality, type NonHatchedCategory,
} from '../lib/hatching';
import { loadHatching, saveHatching } from '../lib/hatchingService';
import { speciesForWave } from '../lib/species';
import { addDays, dayFromDate, dayToLocalDate, formatDay, formatTime, type Day } from '../lib/stages';
import type { Wave } from '../lib/storage';
import { rearmReminders, type ReminderResult } from '../lib/sync';
import { parseEggCount, trackingToday } from '../lib/tracking';
import { clearDrafts } from '../lib/drafts';
import { themedStyles, useTheme } from '../theme';
import { useDraft } from './useDraft';
import { useDialog } from './AppDialog';
import { Text, TextInput } from './ui';

type Loaded = Awaited<ReturnType<typeof loadHatching>>;
type Editor = { kind: 'transfer' | 'close' | 'reopen' } | { kind: 'hatch'; entry?: HatchEvent } | { kind: 'mortality'; entry?: HatchMortality }
  | { kind: 'correctEnd'; from: string };
type Draft = HatchChange | { kind: 'prepareClosure'; value: ClosureInput };
const categories = Object.keys(NON_HATCHED_CATEGORIES) as NonHatchedCategory[];
const dateLabel = (iso: string) => iso.split('-').reverse().join('/');
const quantity = (n: number | null) => n === null ? 'Inconnu' : n.toLocaleString('fr-FR');
const observedCount = (n: number, observed: boolean) => observed ? quantity(n) : 'Non renseigné';
const labels = {
  incubating: 'Incubation en cours', hatching: 'Éclosion en cours', to_close: 'À clôturer', closed: 'Clôturée',
} as const;

export type HatchingFocus = 'transfer' | 'hatch' | 'close';

export function WaveHatchingPanel({ wave, today, trackingRevision, onCycleChange, onReminders, onSaved, focus, onFocusLayout }: {
  wave: Wave; today: Day; trackingRevision: number;
  onCycleChange: (cycle: HatchCycle | null) => void; onReminders: (result: ReminderResult) => void;
  /** Après chaque enregistrement réussi (actions du jour à recalculer). */
  onSaved?: () => void;
  /** Ouvre directement un formulaire (tâche du jour), une seule fois et sans écraser un brouillon. */
  focus?: HatchingFocus | null;
  onFocusLayout?: (y: number) => void;
}) {
  const s = useStyles();
  const { c } = useTheme();
  const dialog = useDialog();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  // Brouillons conservés si la carte est démontée par la liste virtualisée.
  const [editor, storeEditor] = useDraft<Editor | null>(`${wave.id}/hatching/editor`, null);
  const setEditor = (next: Editor | null) => {
    clearDrafts(`${wave.id}/hatching/form/`);
    storeEditor(next);
  };
  const [historyOpen, setHistoryOpen] = useDraft(`${wave.id}/hatching/history`, false);
  const [busy, setBusy] = useState(false);
  const [reminderIssue, setReminderIssue] = useState(false);
  const saving = useRef(false);
  const pendingFocus = useRef(focus ?? null);
  const initialEditor = useRef(editor);

  useEffect(() => {
    let active = true;
    loadHatching(wave.id).then((value) => {
      if (!active) return;
      setData(value);
      // Tâche ouverte depuis l’accueil : le formulaire concerné s’ouvre, sauf saisie déjà en cours.
      const kind = pendingFocus.current;
      pendingFocus.current = null;
      const started = trackingToday() >= wave.key.padStart(10, '0');
      if (kind && started && !initialEditor.current && !value.cycle.closures.some((entry) => entry.reopenedAt === null)) storeEditor({ kind });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [wave.id, wave.key, trackingRevision, retry, storeEditor]);

  useEffect(() => {
    onCycleChange(data?.cycle ?? null);
    return () => onCycleChange(null);
  }, [data, onCycleChange]);

  const species = speciesForWave(wave);
  const plannedTransfer = addDays(wave.j0, species.days.eclosoir);
  const plannedEnd = addDays(wave.j0, species.until?.eclosion ?? species.days.eclosion);
  const timing = { j0: wave.key, today: trackingToday(dayToLocalDate(today)) };
  const started = timing.today >= timing.j0.padStart(10, '0');
  const stats = data && hatchSummary(data.tracking, data.cycle, timing);
  const lastClosure = data?.cycle.closures.at(-1);

  async function submit(action: Draft) {
    if (!data || saving.current) return;
    saving.current = true;
    setBusy(true);
    Keyboard.dismiss();
    try {
      let change: HatchChange;
      if (action.kind === 'prepareClosure') {
        const completeness = closureCompleteness(action.value, data.tracking, data.cycle, timing);
        const preview = hatchSummary(data.tracking, data.cycle, timing);
        const early = action.value.actualEnd < trackingToday(dayToLocalDate(plannedEnd));
        const confirmed = preview.observed || action.value.zeroConfirmed;
        const eggs = action.value.nonHatched?.reduce((sum, item) => sum + item.count, 0) ?? null;
        const warnings = [
          early && 'La fin réelle précède la fin de la fenêtre théorique. Confirmez que l’incubation est réellement arrêtée.',
          completeness === 'incomplete' && 'Bilan incomplet. Les valeurs inconnues et les écarts non expliqués resteront visibles.',
          preview.uncertain > 0 && 'Certains retraits restent à attribuer au transfert.',
          'Les rappels Eier seront arrêtés. Les événements déjà présents dans l’agenda restent en place.',
        ].filter(Boolean);
        const choice = await dialog({
          title: 'Clôturer l’incubation ?', variant: early || completeness === 'incomplete' ? 'warning' : 'confirmation',
          message: [
            `Quantité initiale · ${quantity(preview.initial)}`, `Exclusions · ${quantity(preview.totalExcluded)}`,
            `Transfert · ${data.cycle.transfer?.mode === 'same_equipment' ? 'Sans transfert physique' : quantity(data.cycle.transfer?.count ?? null)}`,
            `Total éclos · ${observedCount(preview.totalHatched, confirmed)}`,
            `Poussins vivants · ${observedCount(preview.alive, confirmed)}`, `Poussins morts · ${observedCount(preview.deaths, confirmed)}`,
            `Œufs non éclos classés · ${quantity(eggs)}`, '', ...warnings,
          ].join('\n'),
          actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' }, { key: 'accept', label: completeness === 'incomplete' ? 'Clôturer le bilan incomplet' : 'Confirmer la clôture' }],
        });
        if (choice !== 'accept') return;
        change = { kind: 'close', value: action.value, expected: closureRevision(data.cycle, data.tracking), allowIncomplete: completeness === 'incomplete' };
      } else {
        const removing = action.kind === 'deleteHatch' || action.kind === 'deleteMortality' || (action.kind === 'transfer' && action.value === null);
        if (removing || action.kind === 'reopen' || action.kind === 'correctEnd') {
          const correcting = action.kind === 'correctEnd';
          const choice = await dialog({
            title: removing ? 'Supprimer cet enregistrement ?' : correcting ? 'Corriger la fin réelle ?' : 'Rouvrir l’incubation ?',
            message: removing ? 'Le bilan et les événements qui dépendent de cette entrée seront vérifiés.'
              : correcting ? `Nouvelle fin réelle · ${dateLabel(action.actualEnd)}\nLe bilan enregistré lors de la clôture reste consultable. Aucun décès n’est déplacé automatiquement entre l’incubation et l’élevage.`
                : 'La clôture précédente, son bilan et le motif seront conservés. Les rappels Eier encore utiles seront réévalués.',
            variant: removing ? 'destructive' : 'confirmation',
            actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' },
              { key: 'accept', label: removing ? 'Supprimer' : correcting ? 'Corriger' : 'Rouvrir', tone: removing ? 'destructive' : undefined }],
          });
          if (choice !== 'accept') return;
        }
        change = action;
      }
      const result = await saveHatching(wave.id, change);
      setData(result.updated);
      setEditor(null);
      onSaved?.();
      if (result.reminders) {
        onReminders(result.reminders);
        setReminderIssue(result.reminders.status === 'failed');
      }
    } catch (failure) {
      void dialog({ title: 'Suivi non enregistré', variant: 'error', message: failure instanceof Error ? failure.message : 'Impossible d’enregistrer ce changement.' });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const form = editor && data && <HatchingEditor draft={`${wave.id}/hatching/form/`} key={'entry' in editor ? editor.entry?.id ?? editor.kind : editor.kind}
    editor={editor} cycle={data.cycle} busy={busy} onCancel={() => setEditor(null)} onSubmit={submit} />;
  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.title}>Éclosion et clôture</Text>
    {error && <Button label="Réessayer le suivi des éclosions" onPress={() => { setError(false); setRetry(retry + 1); }} />}
    {!error && !data && <ActivityIndicator color={c.link} accessibilityLabel="Chargement des éclosions" />}
    {data && stats && <>
      <Text style={s.label}>{labels[stats.state]}</Text>
      <View style={s.block} onLayout={focus === 'transfer' && onFocusLayout ? (e) => onFocusLayout(e.nativeEvent.layout.y) : undefined}>
        <Text accessibilityRole="header" style={s.label}>Mise en éclosoir</Text>
        <Text style={s.hint}>Date prévue · {formatDay(plannedTransfer)}</Text>
        <Text style={s.text}>Date réelle · {data.cycle.transfer ? dateLabel(data.cycle.transfer.occurredAt) : 'Non renseignée'}</Text>
        <Text style={s.text}>{data.cycle.transfer?.mode === 'same_equipment' ? 'Sans transfert physique'
          : `Œufs transférés · ${data.cycle.transfer ? quantity(data.cycle.transfer.count) : 'Non renseigné'}`}</Text>
        {data.cycle.transfer?.note && <Text style={s.hint}>{data.cycle.transfer.note}</Text>}
        {data.cycle.transfer?.mode === 'physical' && <>
          <Text style={s.text}>Disponibles avant transfert · {quantity(stats.availableAtTransfer)}</Text>
          <Text style={s.text}>Non transférés · {quantity(stats.notTransferred)}</Text>
          {stats.unexplained !== 0 && <Text style={s.hint}>Non transférés à expliquer · {quantity(stats.unexplained)}</Text>}
        </>}
        {started && !stats.closure && <Button label={data.cycle.transfer ? 'Corriger la mise en éclosoir' : 'Enregistrer la mise en éclosoir'} disabled={busy} onPress={() => setEditor({ kind: 'transfer' })} />}
        {editor?.kind === 'transfer' && form}
      </View>
      <View style={s.block} onLayout={focus === 'hatch' && onFocusLayout ? (e) => onFocusLayout(e.nativeEvent.layout.y) : undefined}>
        <Text accessibilityRole="header" style={s.label}>Éclosions</Text>
        <Text style={s.text}>Œufs concernés · {quantity(stats.concerned)}</Text>
        {stats.concerned !== null && stats.concerned > 0 && stats.observed && <>
          <Text style={s.hint}>Progression · {quantity(stats.totalHatched)} / {quantity(stats.concerned)} œufs {data.cycle.transfer?.mode === 'physical' ? 'transférés' : 'initialement incubés'}</Text>
          <View style={s.progress}><View style={[s.progressValue, { width: `${stats.totalHatched / stats.concerned * 100}%` }]} /></View>
        </>}
        <Text style={s.text}>Total éclos · {observedCount(stats.totalHatched, stats.observed)}</Text>
        <Text style={s.text}>Poussins vivants · {observedCount(stats.alive, stats.observed)}</Text>
        <Text style={s.text}>Poussins morts · {observedCount(stats.deaths, stats.observed)}</Text>
        <Text style={s.text}>
          {stats.closure ? `Œufs non éclos classés · ${quantity(stats.closure.nonHatched?.reduce((sum, row) => sum + row.count, 0) ?? null)}`
            : `Œufs restant à classer · ${quantity(stats.remaining)}`}
        </Text>
        {!!stats.uncertain && <Text style={s.hint}>{stats.uncertain} œuf(s) écarté(s) restent à attribuer. Précisez le groupe dans leur exclusion.</Text>}
        {started && !stats.closure && <>
          <Button label="Enregistrer des éclosions" disabled={busy} onPress={() => setEditor({ kind: 'hatch' })} />
          <Button label="Enregistrer une mortalité" disabled={busy} onPress={() => setEditor({ kind: 'mortality' })} />
        </>}
        {(editor?.kind === 'hatch' || editor?.kind === 'mortality') && !editor.entry && form}
        {(!!data.cycle.events.length || !!data.cycle.mortalities.length) && <Button label={historyOpen ? 'Masquer le journal des éclosions' : 'Consulter le journal des éclosions'}
          onPress={() => { if (historyOpen && editor && 'entry' in editor) setEditor(null); setHistoryOpen(!historyOpen); }} />}
        {historyOpen && <Journal data={data.cycle} closed={!!stats.closure} busy={busy} editor={editor} form={form} onEdit={setEditor} onDelete={submit} />}
      </View>
      <View style={s.block} onLayout={focus === 'close' && onFocusLayout ? (e) => onFocusLayout(e.nativeEvent.layout.y) : undefined}>
        <Text accessibilityRole="header" style={s.label}>Clôture</Text>
        {stats.closure ? <>
          <Text style={s.text}>Fin réelle · {dateLabel(stats.closure.actualEnd)}</Text>
          <Text style={s.text}>{stats.closure.completeness === 'complete' ? 'Bilan complet' : 'Bilan incomplet'}</Text>
          {stats.closure.note && <Text style={s.hint}>{stats.closure.note}</Text>}
          {stats.closure.nonHatched?.map((row) => <Text style={s.hint} key={row.category}>{NON_HATCHED_CATEGORIES[row.category]} · {row.count}{row.note ? ` · ${row.note}` : ''}</Text>)}
          <Button label="Rouvrir l’incubation" disabled={busy} onPress={() => setEditor({ kind: 'reopen' })} />
        </> : started && <>
          <Button label="Clôturer l’incubation" disabled={busy} onPress={() => setEditor({ kind: 'close' })} />
          {lastClosure?.reopenedAt && <Button label="Corriger la fin réelle précédente" disabled={busy}
            onPress={() => setEditor({ kind: 'correctEnd', from: effectiveEnd(lastClosure) })} />}
        </>}
        {(editor?.kind === 'close' || editor?.kind === 'reopen' || editor?.kind === 'correctEnd') && form}
        {data.cycle.closures.map((entry) => <View style={s.history} key={entry.id}>
          <Text style={s.hint}>Clôture enregistrée le {formatDay(dayFromDate(new Date(entry.closedAt)))} à {localTime(entry.closedAt)} · fin réelle {dateLabel(entry.actualEnd)}</Text>
          <Text style={s.hint}>{snapshotText(entry.snapshot)}</Text>
          {entry.reopenedAt && <Text style={s.hint}>Réouverture le {formatDay(dayFromDate(new Date(entry.reopenedAt)))} à {localTime(entry.reopenedAt)} · {entry.reopenNote}</Text>}
          {entry.endCorrection && <Text style={s.hint}>Fin réelle corrigée au {dateLabel(entry.endCorrection.actualEnd)} · {entry.endCorrection.reason}</Text>}
        </View>)}
        {reminderIssue && <>
          <Text style={s.hint}>Le bilan est enregistré. Eier n’a pas pu réconcilier tous les rappels locaux.</Text>
          <Button label="Relancer les rappels Eier" disabled={busy} onPress={async () => {
            try {
              const result = await rearmReminders();
              onReminders(result);
              setReminderIssue(result.status === 'failed');
            } catch {
              setReminderIssue(true);
            }
          }} />
        </>}
      </View>
    </>}
  </View>;
}

/** Bilan figé à la clôture. Les clôtures antérieures à M3R n’en ont pas : rien n’est reconstruit. */
export function snapshotText(value: ClosureSnapshot | null) {
  if (!value) return 'Bilan enregistré à cette clôture non disponible (clôture antérieure à cette version).';
  return [
    `${value.kind === 'production' ? 'Bilan enregistré' : 'Bilan corrigé'} · initial ${quantity(value.initial)}`, `écartés ${quantity(value.excluded)}`,
    value.transferMode === 'same_equipment' ? 'sans transfert physique' : `transférés ${value.transferMode ? quantity(value.transferred) : 'Non renseigné'}`,
    `éclos ${observedCount(value.hatched ?? 0, value.hatched !== null)}`, `vivants ${observedCount(value.alive ?? 0, value.alive !== null)}`,
    `morts ${observedCount(value.dead ?? 0, value.dead !== null)}`, `non éclos ${quantity(value.nonHatched)}`,
    value.completeness === 'complete' ? 'complet' : 'incomplet',
  ].join(' · ');
}

function localTime(iso: string) {
  const date = new Date(iso);
  return formatTime(date.getHours() * 60 + date.getMinutes());
}

function Button({ label, onPress, disabled, danger, primary }: {
  label: string; onPress: () => void; disabled?: boolean; danger?: boolean; primary?: boolean;
}) {
  const s = useStyles();
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
    style={({ pressed }) => [s.action, primary && s.primary, (pressed || disabled) && s.dim]}>
    <Text style={[s.actionText, danger && s.danger, primary && s.onPrimary]}>{label}</Text>
  </Pressable>;
}

function Check({ label, value, change }: { label: string; value: boolean; change: (next: boolean) => void }) {
  const s = useStyles();
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: value }} onPress={() => change(!value)} style={s.action}>
    <Text style={s.actionText}>{value ? '✓ ' : '□ '}{label}</Text>
  </Pressable>;
}

function Input({ label, value, onChange, numeric, maxLength, busy }: {
  label: string; value: string; onChange: (value: string) => void; numeric?: boolean; maxLength?: number; busy: boolean;
}) {
  const s = useStyles();
  return <View style={s.field}>
    <Text style={s.hint}>{label}</Text>
    <TextInput value={value} onChangeText={onChange} accessibilityLabel={label} editable={!busy} maxLength={maxLength}
      inputMode={numeric ? 'numeric' : 'text'} multiline={!numeric} style={[s.input, !numeric && s.note]} />
  </View>;
}

function HatchingEditor({ draft, editor, cycle, busy, onCancel, onSubmit }: {
  draft: string; editor: Editor; cycle: HatchCycle; busy: boolean; onCancel: () => void; onSubmit: (draft: Draft) => void;
}) {
  const s = useStyles();
  const current = 'entry' in editor ? editor.entry : editor.kind === 'transfer' ? cycle.transfer : undefined;
  const [day, setDay] = useDraft(`${draft}day`, editor.kind === 'correctEnd' ? editor.from : current?.occurredAt ?? trackingToday());
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [minute, setMinute] = useDraft<number | null>(`${draft}minute`, editor.kind === 'hatch' ? editor.entry?.minute ?? null : null);
  const [amount, setAmount] = useDraft(`${draft}amount`, () => {
    const n = editor.kind === 'transfer' ? cycle.transfer?.count : editor.kind === 'hatch' ? editor.entry?.alive : editor.kind === 'mortality' ? editor.entry?.count : null;
    return n == null ? '' : String(n);
  });
  const [dead, setDead] = useDraft(`${draft}dead`, editor.kind === 'hatch' && editor.entry ? String(editor.entry.dead) : '');
  const [note, setNote] = useDraft(`${draft}note`, current?.note ?? '');
  const [same, setSame] = useDraft(`${draft}same`, cycle.transfer?.mode === 'same_equipment');
  const [confirmed, setConfirmed] = useDraft(`${draft}confirmed`, editor.kind === 'hatch' ? !!editor.entry?.afterTransfer : editor.kind === 'mortality' ? !!editor.entry?.afterSameDayHatches : false);
  const [classify, setClassify] = useDraft(`${draft}classify`, false);
  const [counts, setCounts] = useDraft<Partial<Record<NonHatchedCategory, string>>>(`${draft}counts`, {});
  const [cause, setCause] = useDraft(`${draft}cause`, '');
  const [error, setError] = useState('');
  const noteText = note.trim() || null;
  const title = {
    transfer: 'Mise en éclosoir réelle', hatch: 'Nombre de nouvelles éclosions', mortality: 'Décès après constat vivant', close: 'Bilan de clôture',
    reopen: 'Motif de la réouverture', correctEnd: 'Corriger la fin réelle précédente',
  }[editor.kind];
  const numeric = (value: string, minimum: 0 | 1) => minimum === 0 && !value.trim() ? 0 : parseEggCount(value, minimum);

  function submit() {
    try {
      setError('');
      switch (editor.kind) {
        case 'transfer':
          onSubmit({ kind: 'transfer', value: { mode: same ? 'same_equipment' : 'physical', count: same ? null : numeric(amount, 1), occurredAt: day, note: noteText } });
          break;
        case 'hatch':
          onSubmit({ kind: 'hatch', editId: editor.entry?.id, value: { occurredAt: day, minute, alive: numeric(amount, 0), dead: numeric(dead, 0), note: noteText, afterTransfer: confirmed } });
          break;
        case 'mortality':
          onSubmit({ kind: 'mortality', editId: editor.entry?.id, value: { occurredAt: day, count: numeric(amount, 1), note: noteText, afterSameDayHatches: confirmed } });
          break;
        case 'close': {
          const nonHatched = classify ? categories.flatMap((category) => {
            const count = numeric(counts[category] ?? '', 0);
            return count ? [{ category, count, note: category === 'other' ? cause.trim() || null : null }] : [];
          }) : null;
          onSubmit({ kind: 'prepareClosure', value: { actualEnd: day, zeroConfirmed: confirmed, nonHatched, note: noteText } });
          break;
        }
        case 'reopen':
          if (!noteText) throw new Error('Indiquez les résultats à corriger.');
          onSubmit({ kind: 'reopen', reason: noteText });
          break;
        case 'correctEnd':
          if (!noteText) throw new Error('Indiquez pourquoi la date précédente était erronée.');
          onSubmit({ kind: 'correctEnd', actualEnd: day, reason: noteText });
          break;
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Saisie invalide.');
    }
  }

  const date = new Date(`${day}T12:00:00`);
  const dateInput = <Button label={`${editor.kind === 'close' || editor.kind === 'correctEnd' ? 'Date réelle de fin' : 'Date réelle'} · ${dateLabel(day)}`} disabled={busy}
    onPress={() => { Keyboard.dismiss(); setPicker('date'); }} />;
  return <View style={s.form}>
    <Text accessibilityRole="header" style={s.label}>{title}</Text>
    {editor.kind !== 'reopen' && dateInput}
    {picker && <DateTimePicker value={picker === 'date' ? date : new Date(2000, 0, 1, Math.floor((minute ?? 480) / 60), (minute ?? 480) % 60)}
      maximumDate={picker === 'date' ? new Date() : undefined} mode={picker} display={Platform.OS === 'ios' ? 'compact' : 'default'} is24Hour
      onChange={(event, chosen) => {
        if (Platform.OS !== 'ios') setPicker(null);
        if (event.type !== 'set' || !chosen) return;
        if (picker === 'date') setDay(trackingToday(chosen));
        else setMinute(chosen.getHours() * 60 + chosen.getMinutes());
      }} />}
    {editor.kind === 'transfer' && <>
      <Check label="Sans transfert physique" value={same} change={setSame} />
      {!same && <Input label="Nombre d’œufs transférés" value={amount} onChange={setAmount} numeric busy={busy} />}
      {!!cycle.transfer && <Button label="Retirer ce constat de mise en éclosoir" danger disabled={busy}
        onPress={() => onSubmit({ kind: 'transfer', value: null })} />}
    </>}
    {editor.kind === 'hatch' && <>
      <Text style={s.hint}>Inscrivez seulement les nouvelles éclosions depuis le dernier relevé. Un champ vide vaut zéro pour ce relevé.</Text>
      <Input label="Nouveaux poussins vivants" value={amount} onChange={setAmount} numeric busy={busy} />
      <Input label="Nouveaux poussins entièrement éclos trouvés morts" value={dead} onChange={setDead} numeric busy={busy} />
      <Button label={minute === null ? 'Ajouter l’heure (facultatif)' : `Heure · ${formatTime(minute)}`} disabled={busy}
        onPress={() => { Keyboard.dismiss(); setPicker('time'); }} />
      {minute !== null && <Button label="Retirer l’heure" disabled={busy} onPress={() => setMinute(null)} />}
      {(!cycle.transfer || (cycle.transfer.mode === 'physical' && cycle.transfer.occurredAt === day)) &&
        <Check label="Éclosions constatées après le transfert du même jour" value={confirmed} change={setConfirmed} />}
    </>}
    {editor.kind === 'mortality' && <>
      <Input label="Nombre de décès après constat vivant" value={amount} onChange={setAmount} numeric busy={busy} />
      <Check label="Ces décès sont postérieurs aux constats vivants du même jour" value={confirmed} change={setConfirmed} />
    </>}
    {editor.kind === 'correctEnd' && <Text style={s.hint}>
      À utiliser seulement si la date saisie lors de la clôture était erronée. Les décès après la fin réelle relèvent de l’élevage, pas de l’incubation.
    </Text>}
    {editor.kind === 'close' && <>
      {!cycle.events.length && <Check label="Confirmer qu’aucun œuf n’a éclos" value={confirmed} change={setConfirmed} />}
      <Check label="Classer les œufs non éclos restants" value={classify} change={setClassify} />
      {classify && <>
        <Text style={s.hint}>Indiquez uniquement les œufs qui n’ont pas déjà été écartés. Dans ces catégories, un champ vide vaut zéro.</Text>
        {categories.map((category) => <Input key={category} label={NON_HATCHED_CATEGORIES[category]} value={counts[category] ?? ''}
          onChange={(value) => setCounts({ ...counts, [category]: value })} numeric busy={busy} />)}
        {!!Number(counts.other) && <Input label="Précisez la cause « Autre »" value={cause} onChange={setCause} maxLength={CLASSIFICATION_NOTE_LIMIT} busy={busy} />}
      </>}
    </>}
    <Input label={editor.kind === 'reopen' ? 'Résultats à corriger' : editor.kind === 'correctEnd' ? 'Pourquoi la date précédente était erronée' : 'Observation (facultative)'} value={note} onChange={setNote} maxLength={HATCH_NOTE_LIMIT} busy={busy} />
    {!!error && <Text accessibilityRole="alert" style={s.danger}>{error}</Text>}
    <View style={s.buttons}>
      <Button label="Annuler" disabled={busy} onPress={onCancel} />
      <Button label={editor.kind === 'close' ? 'Vérifier le bilan' : editor.kind === 'reopen' || editor.kind === 'correctEnd' ? 'Valider le motif' : 'Enregistrer'} primary disabled={busy} onPress={submit} />
    </View>
  </View>;
}

function Journal({ data, closed, busy, editor, form, onEdit, onDelete }: {
  data: HatchCycle; closed: boolean; busy: boolean; editor: Editor | null; form: React.ReactNode;
  onEdit: (editor: Editor) => void; onDelete: (change: HatchChange) => void;
}) {
  const s = useStyles();
  const entries = [
    ...data.events.map((entry) => ({ kind: 'hatch' as const, entry })),
    ...data.mortalities.map((entry) => ({ kind: 'mortality' as const, entry })),
  ].sort((a, b) => a.entry.occurredAt.localeCompare(b.entry.occurredAt));
  return <View>
    {entries.map((record) => {
      const hatch = record.kind === 'hatch';
      const { entry } = record;
      const title = hatch ? `Éclosions · ${record.entry.alive} vivant(s), ${record.entry.dead} mort(s) au premier constat` : `Mortalité après constat vivant · ${record.entry.count}`;
      return <View style={s.history} key={`${record.kind}-${entry.id}`}>
        <Text style={s.label}>{title}</Text>
        <Text style={s.hint}>{dateLabel(entry.occurredAt)}{hatch && record.entry.minute !== null ? ` à ${formatTime(record.entry.minute)}` : ''}</Text>
        {!!entry.note && <Text style={s.text}>{entry.note}</Text>}
        {!closed && <View style={s.buttons}>
          <Button label={hatch ? 'Modifier le relevé' : 'Modifier le décès'} disabled={busy} onPress={() => onEdit(record)} />
          <Button label={hatch ? 'Supprimer le relevé' : 'Supprimer le décès'} disabled={busy} danger onPress={() => onDelete({
            kind: hatch ? 'deleteHatch' : 'deleteMortality', id: entry.id,
          })} />
        </View>}
        {editor?.kind === record.kind && editor.entry?.id === entry.id && form}
      </View>;
    })}
  </View>;
}

const useStyles = themedStyles((c) => ({
  section: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 16, marginTop: 16, gap: 7 },
  title: { color: c.text, fontSize: 20, fontWeight: '800' },
  label: { color: c.text, fontSize: 16, fontWeight: '800' },
  text: { color: c.text, fontSize: 15 },
  hint: { color: c.muted, fontSize: 14 },
  block: { padding: 12, borderRadius: 14, backgroundColor: c.primaryTint, gap: 5, marginTop: 4 },
  action: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 8, paddingVertical: 5 },
  actionText: { color: c.link, fontSize: 15, fontWeight: '800' },
  primary: { backgroundColor: c.primary, borderRadius: 12, paddingHorizontal: 14 },
  onPrimary: { color: c.onPrimary },
  dim: { opacity: 0.6 },
  danger: { color: c.danger },
  field: { gap: 3 },
  form: { padding: 12, borderColor: c.border, borderWidth: 1, borderRadius: 12, gap: 7 },
  input: { color: c.text, backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, minHeight: 44, fontSize: 16 },
  note: { minHeight: 64, textAlignVertical: 'top', paddingVertical: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  history: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 8, marginTop: 6, gap: 3 },
  progress: { backgroundColor: c.neutralBg, height: 7, borderRadius: 5, overflow: 'hidden' },
  progressValue: { backgroundColor: c.primary, height: '100%' },
}));
