import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { dayFromDate, dayKey, formatDay, formatTime, compareDays, planWave, type Day } from '../lib/stages';
import { speciesForWave } from '../lib/species';
import type { Wave } from '../lib/storage';
import {
  ASSESSMENT_STAGES, DISCARD_CATEGORIES, DISCARD_STAGES, HATCH_ALLOCATIONS, NOTE_LIMIT, OBSERVATION_LIMIT,
  parseEggCount, summarizeTracking, type Assessment, type AssessmentStage, type Discard,
  type DiscardCategory, type DiscardStage, type HatchAllocation, type Observation, type Tracking, type TrackingChange,
} from '../lib/tracking';
import { loadTracking, saveTrackingChange } from '../lib/trackingService';
import { eggBalance, emptyHatching, hatchChronologyConflicts, hatchIndicators, type HatchCycle } from '../lib/hatching';
import { mirageRateText } from '../lib/indicatorText';
import { clearDrafts } from '../lib/drafts';
import { themedStyles, useTheme } from '../theme';
import { useDraft } from './useDraft';
import { useDialog } from './AppDialog';
import { Text, TextInput } from './ui';

type Editor =
  | { kind: 'quantity' }
  | { kind: 'assessment'; stage: AssessmentStage; entry?: Assessment }
  | { kind: 'discard'; entry?: Discard }
  | { kind: 'observation'; entry?: Observation };

const stages = Object.keys(ASSESSMENT_STAGES) as AssessmentStage[];
const countText = (value: number | null, empty = 'Non renseigné') => value === null ? empty : value.toLocaleString('fr-FR');
const displayDay = (iso: string) => iso.split('-').reverse().join('/');
const displayTime = (iso: string) => {
  const d = new Date(iso);
  return `${formatDay(dayFromDate(d))} à ${formatTime(d.getHours() * 60 + d.getMinutes())}`;
};

export function WaveTrackingPanel({ wave, today, onAssessmentsChange, cycle, onSaved, focus, onFocusLayout }: {
  wave: Wave; today: Day; onAssessmentsChange: (assessments: Assessment[] | null) => void;
  cycle: HatchCycle | null; onSaved: () => void;
  /** Ouvre directement l’éditeur d’un mirage (tâche du jour), une seule fois et sans écraser un brouillon. */
  focus?: AssessmentStage | null;
  /** Position verticale du bloc visé, dans le panneau, pour y faire défiler la page. */
  onFocusLayout?: (y: number) => void;
}) {
  const physicalTransfer = cycle?.transfer?.mode === 'physical';
  const s = useStyles();
  const { c } = useTheme();
  const showDialog = useDialog();
  const [data, setData] = useState<Tracking | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  // Brouillons conservés si la carte est démontée par la liste virtualisée.
  const [editor, storeEditor] = useDraft<Editor | null>(`${wave.id}/tracking/editor`, null);
  const setEditor = (next: Editor | null) => {
    clearDrafts(`${wave.id}/tracking/form/`);
    storeEditor(next);
  };
  const [historyOpen, setHistoryOpen] = useDraft(`${wave.id}/tracking/history`, false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const pendingFocus = useRef(focus ?? null);
  const initialEditor = useRef(editor);

  useEffect(() => {
    let active = true;
    loadTracking(wave.id).then((value) => {
      if (!active) return;
      setData(value);
      // Tâche ouverte depuis l’accueil : l’éditeur du mirage s’ouvre, sauf saisie déjà en cours.
      const stage = pendingFocus.current;
      pendingFocus.current = null;
      if (stage && !wave.closed && !initialEditor.current) {
        storeEditor({ kind: 'assessment', stage, entry: value.assessments.find((item) => item.stage === stage) });
      }
    }).catch(() => {
      if (active) setError(true);
    });
    return () => { active = false; };
  }, [wave.id, wave.closed, reload, storeEditor]);

  useEffect(() => {
    onAssessmentsChange(data?.assessments ?? null);
    return () => onAssessmentsChange(null);
  }, [data, onAssessmentsChange]);

  async function change(action: TrackingChange, confirm?: 'correction' | 'suppression') {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    Keyboard.dismiss();
    try {
      if (confirm) {
        const remove = confirm === 'suppression';
        const choice = await showDialog({
          title: remove ? 'Supprimer cette entrée ?' : 'Corriger cette exclusion ?',
          message: remove
            ? action.kind === 'deleteObservation' ? 'L’observation sera retirée du journal de cette vague.'
              : 'L’exclusion sera retirée. Les quantités et les résultats des mirages seront vérifiés.'
            : 'Cette correction peut modifier les quantités disponibles aux étapes suivantes. Les résultats des mirages seront vérifiés.',
          variant: remove ? 'destructive' : 'confirmation',
          actions: [
            { key: 'cancel', label: 'Annuler', tone: 'secondary' },
            { key: 'save', label: remove ? 'Supprimer' : 'Corriger', tone: remove ? 'destructive' : undefined },
          ],
        });
        if (choice !== 'save') return;
      }
      const updated = await saveTrackingChange(wave.id, action);
      setData(updated);
      setEditor(null);
      onSaved();
    } catch (failure) {
      void showDialog({
        title: 'Suivi non enregistré', variant: 'error',
        message: failure instanceof Error ? failure.message : 'Impossible d’enregistrer ce changement.',
      });
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const timing = { j0: wave.key, today: dayKey(today).padStart(10, '0') };
  const summary = data && summarizeTracking(data, timing);
  const balance = data && eggBalance(data, cycle ?? emptyHatching(), timing);
  const indicators = data && hatchIndicators(data, cycle ?? emptyHatching(), timing);
  const inherited = data && cycle ? hatchChronologyConflicts(cycle, data) : [];
  const plan = planWave(wave.j0, speciesForWave(wave));
  const historyEdit = editor && (editor.kind === 'discard' || editor.kind === 'observation') && editor.entry ? editor : null;
  const form = editor && (!wave.closed || editor.kind === 'observation') && data && <TrackingEditor draft={`${wave.id}/tracking/form/`} initial={data.initialEggCount} editor={editor} busy={busy} physicalTransfer={physicalTransfer}
    key={editor.kind === 'assessment' ? editor.stage : editor.kind === 'quantity' ? editor.kind : editor.entry?.id ?? editor.kind}
    onCancel={() => setEditor(null)} onSubmit={(action) => change(action, editor.kind === 'discard' && editor.entry ? 'correction' : undefined)} />;

  return (
    <View style={s.section}>
      <Text accessibilityRole="header" style={s.title}>Suivi de l’incubation</Text>
      {error && <Action label="Réessayer le chargement du suivi" onPress={() => { setError(false); setReload(reload + 1); }} />}
      {!data && !error && <ActivityIndicator color={c.link} accessibilityLabel="Chargement du suivi" />}
      {data && summary && <>
          <Text style={s.label}>Quantité initiale · {countText(data.initialEggCount)}</Text>
          <Text style={s.text}>Total écarté · {countText(summary.totalDiscarded)}</Text>
          <Text style={s.text}>Œufs non écartés · {countText(summary.remaining, 'Inconnu')}</Text>
          {balance?.started && <>
            <Text style={s.hint}>Total historique : il comprend les œufs déjà éclos, ce n’est pas le nombre d’œufs encore en incubation.</Text>
            <Text style={s.text}>Total éclos · {countText(balance.hatched)}</Text>
            <Text style={s.text}>Œufs ni éclos ni écartés · {countText(balance.notHatchedNotExcluded, 'Inconnu')}</Text>
            {balance.closed ? <>
              <Text style={s.text}>Œufs non éclos classés · {countText(balance.classifiedNonHatched)}</Text>
              <Text style={s.text}>Œufs restant à classer · {countText(balance.toClassify, 'Inconnu')}</Text>
            </> : <Text style={s.hint}>Ils seront classés à la clôture de l’incubation.</Text>}
          </>}
          {data.initialEggCount === null && <Text style={s.hint}>Renseignez le nombre initial pour calculer le restant et les taux.</Text>}
          {summary.historicalTimingIssue && <Text style={s.hint}>Des dates historiques demandent une vérification.</Text>}
          {inherited.map((entry) => <Text key={entry.id} style={s.hint}>
            {'qualifyingCount' in entry ? ASSESSMENT_STAGES[entry.stage] : `Retrait « ${DISCARD_STAGES[entry.stage]} »`} daté du {displayDay(entry.occurredAt)} :
            date historique postérieure aux premières éclosions. Les taux des mirages restent partiels. Corrigez sa date réelle ou celle des éclosions.
          </Text>)}
          {!wave.closed && <Action label={data.initialEggCount === null ? 'Renseigner le nombre d’œufs' : 'Modifier le nombre d’œufs'} disabled={busy}
            onPress={() => setEditor({ kind: 'quantity' })} />}
          {editor?.kind === 'quantity' && form}
          {stages.map((stage, index) => {
            const row = summary[stage];
            const entry = data.assessments.find((item) => item.stage === stage);
            const scheduled = plan.find((item) => item.stage.key === stage)!;
            const canEnter = compareDays(today, scheduled.day) >= 0;
            const label = ASSESSMENT_STAGES[stage];
            const countLabel = index === 0 ? 'Fécondés' : 'Bien développés';
            // Le caractère définitif vient de l’indicateur métier, incertitudes chronologiques héritées comprises.
            const rate = indicators && mirageRateText(indicators.indicators[index === 0 ? 'fertility' : 'development'], stage, indicators.biology.undetermined);
            return <View style={s.block} key={stage} onLayout={focus === stage && onFocusLayout ? (e) => onFocusLayout(e.nativeEvent.layout.y) : undefined}>
              <Text style={s.label}>{label} · {scheduled.stage.span}</Text>
              <Text style={s.hint}>Prévu à partir du {formatDay(scheduled.day)}</Text>
              <Text style={s.text}>Disponibles · {countText(row.available, 'Inconnu')}</Text>
              <Text style={s.text}>{countLabel} · {countText(row.qualifying)}</Text>
              {rate && <Text style={s.text}>{rate.label}</Text>}
              {rate?.hint && <Text style={s.hint}>{rate.hint}</Text>}
              <Text style={s.text}>Écartés attribués à cette étape · {countText(row.excluded)}</Text>
              <Text style={s.text}>Restant à classer · {countText(row.unclassified, 'Inconnu')}</Text>
              {row.timingUncertain && <Text style={s.hint}>Les dates ou le moment des exclusions ne permettent pas de confirmer la population à ce mirage.</Text>}
              {!!row.unknownOverlap && <Text style={s.hint}>Précisez combien d’œufs écartés ont aussi été comptés dans ce résultat.</Text>}
              {index === 1 && (canEnter || entry) && summary.mirage1.qualifying === null && (
                <Text style={s.hint}>Le Mirage 1 n’a pas été renseigné.</Text>
              )}
              {!wave.closed && (canEnter || entry) && <Action label={entry ? `Modifier le ${label}` : `Enregistrer le ${label}`} disabled={busy}
                onPress={() => setEditor({ kind: 'assessment', stage, entry })} />}
              {editor?.kind === 'assessment' && editor.stage === stage && form}
            </View>;
          })}
          {!wave.closed && <Action label="Ajouter des œufs écartés" disabled={busy} onPress={() => setEditor({ kind: 'discard' })} />}
          <Action label="Ajouter une observation" disabled={busy} onPress={() => setEditor({ kind: 'observation' })} />
          {(editor?.kind === 'discard' || editor?.kind === 'observation') && !historyEdit && form}
          <Action label={historyOpen ? 'Masquer l’historique' : 'Consulter l’historique'} onPress={() => {
            if (historyOpen && historyEdit) setEditor(null);
            setHistoryOpen(!historyOpen);
          }} />
          {historyOpen && (
            <TrackingHistory data={data} busy={busy} closed={!!wave.closed} onEdit={setEditor} editor={historyEdit} form={form}
              onDelete={(kind, id) => change({ kind, id }, 'suppression')} />
          )}
        </>}
    </View>
  );
}

function Action({ label, onPress, disabled, primary, danger }: {
  label: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean;
}) {
  const s = useStyles();
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
    style={({ pressed }) => [s.action, primary && s.primary, (disabled || pressed) && s.dim]}>
    <Text style={[s.actionText, primary && s.primaryText, danger && s.danger]}>{label}</Text>
  </Pressable>;
}

function Options<T extends string>({ label, options, value, onChoose, optional, emptyLabel = 'Aucun moment associé', disabled, exclude }: {
  label: string; options: Readonly<Record<T, string>>; value: T | null; onChoose: (value: T | null) => void; optional?: boolean; disabled: boolean;
  exclude?: T; emptyLabel?: string;
}) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const entries = (Object.keys(options) as T[]).filter((key) => key !== exclude);
  const row = (key: T | null, title: string) => (
    <Pressable key={key ?? 'unset'} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: key === value }}
      style={[s.option, key === value && s.selected]} onPress={() => { onChoose(key); setOpen(false); }}>
      <Text style={s.text}>{title}</Text>
    </Pressable>
  );
  return <View>
    <Text style={s.label}>{label}</Text>
    <Action label={value === null ? (optional ? emptyLabel : `Choisir · ${label}`) : options[value]} disabled={disabled} onPress={() => setOpen(!open)} />
    {open && <View style={s.options}>
      {optional && row(null, emptyLabel)}
      {entries.map((key) => row(key, options[key]))}
    </View>}
  </View>;
}

function TrackingEditor({ draft, editor, initial, busy, physicalTransfer, onCancel, onSubmit }: {
  draft: string; editor: Editor; initial: number | null; busy: boolean; physicalTransfer: boolean; onCancel: () => void; onSubmit: (change: TrackingChange) => void;
}) {
  const { c } = useTheme();
  const s = useStyles();
  const [count, setCount] = useDraft(`${draft}count`, () => {
    if (editor.kind === 'quantity') return initial === null ? '' : String(initial);
    if (editor.kind === 'assessment') return editor.entry ? String(editor.entry.qualifyingCount) : '';
    if (editor.kind === 'discard') return editor.entry ? String(editor.entry.quantity) : '';
    return '';
  });
  const [date, setDate] = useDraft(`${draft}date`, () => {
    const occurred = editor.kind === 'quantity' ? undefined : editor.entry?.occurredAt;
    if (!occurred) return new Date();
    return new Date(editor.kind === 'observation' ? occurred : `${occurred}T12:00:00`);
  });
  const [text, setText] = useDraft(`${draft}text`, () => {
    if (editor.kind === 'observation') return editor.entry?.content ?? '';
    return editor.kind !== 'quantity' ? editor.entry?.note ?? '' : '';
  });
  const [stage, setStage] = useDraft<DiscardStage | null>(`${draft}stage`, editor.kind === 'discard' || editor.kind === 'observation' ? editor.entry?.stage ?? null : null);
  const [category, setCategory] = useDraft<DiscardCategory | null>(`${draft}category`, editor.kind === 'discard' ? editor.entry?.category ?? null : null);
  const [allocation, setAllocation] = useDraft<HatchAllocation | null>(`${draft}allocation`, editor.kind === 'discard' ? editor.entry?.hatchAllocation ?? null : null);
  const [overlap, setOverlap] = useDraft(`${draft}overlap`, () => editor.kind === 'discard' && editor.entry?.qualifiedDiscardCount != null ? String(editor.entry.qualifiedDiscardCount) : '');
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = editor.kind === 'assessment' ? ASSESSMENT_STAGES[editor.stage] :
    editor.kind === 'quantity' ? 'Nombre d’œufs initial' : editor.kind === 'discard' ? 'Œufs écartés' : 'Observation';
  const dateLabel = editor.kind === 'assessment' ? 'Date réelle du mirage' : editor.kind === 'discard' ? 'Date réelle de l’exclusion' : 'Date de l’observation';
  const numberLabel = editor.kind === 'assessment'
    ? editor.stage === 'mirage1' ? 'Nombre d’œufs fécondés' : 'Nombre d’œufs bien développés'
    : editor.kind === 'discard' ? 'Quantité écartée' : 'Nombre d’œufs initial';
  const textLabel = editor.kind === 'observation' ? 'Observation' : category === 'other' ? 'Précision du motif' : 'Observation (facultative)';
  const showOverlap = editor.kind === 'discard' && (stage === 'mirage1' || stage === 'mirage2') && category !== 'unfertilized_confirmed';
  const overlapLabel = stage === 'mirage1' ? 'Écartés déjà comptés parmi les fécondés' : 'Écartés déjà comptés parmi les bien développés';

  function submit() {
    try {
      setError(null);
      const note = text.trim() || null;
      const occurredAt = dayKey(dayFromDate(date)).padStart(10, '0');
      switch (editor.kind) {
        case 'quantity':
          onSubmit({ kind: 'quantity', count: count.trim() === '' ? null : parseEggCount(count, 1) });
          break;
        case 'assessment':
          onSubmit({ kind: 'assessment', value: { stage: editor.stage, qualifyingCount: parseEggCount(count, 0), occurredAt, note } });
          break;
        case 'discard':
          if (!stage || !category) throw new Error('Choisissez le moment et la catégorie de l’exclusion.');
          if (category === 'other' && !note) throw new Error('Précisez le motif de cette exclusion.');
          onSubmit({ kind: 'discard', id: editor.entry?.id, value: {
            stage, category, quantity: parseEggCount(count, 1), occurredAt, note,
            qualifiedDiscardCount: showOverlap && overlap.trim() ? parseEggCount(overlap, 0) : null,
            hatchAllocation: allocation ?? undefined,
          } });
          break;
        case 'observation':
          if (!note) throw new Error('Saisissez le texte de l’observation.');
          onSubmit({ kind: 'observation', id: editor.entry?.id, value: { stage, occurredAt: date.toISOString(), content: note } });
          break;
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Saisie invalide.');
    }
  }

  function showPicker(mode: 'date' | 'time') {
    Keyboard.dismiss();
    setPicker(mode);
  }
  return <View style={s.form}>
    <Text accessibilityRole="header" style={s.label}>{title}</Text>
    {editor.kind !== 'observation' && <View>
      <Text style={s.hint}>{editor.kind === 'quantity' ? 'Laissez vide si la quantité est inconnue.' : numberLabel}</Text>
      <TextInput value={count} onChangeText={setCount} inputMode="numeric" editable={!busy} accessibilityLabel={numberLabel}
        placeholder={editor.kind === 'quantity' ? 'Non renseigné' : 'Nombre d’œufs'} placeholderTextColor={c.muted} style={s.input} />
    </View>}
    {editor.kind !== 'quantity' && <>
      <Action label={`${dateLabel} · ${formatDay(dayFromDate(date))}`} disabled={busy} onPress={() => showPicker('date')} />
      {editor.kind === 'observation' && <Action label={`Heure · ${formatTime(date.getHours() * 60 + date.getMinutes())}`} disabled={busy} onPress={() => showPicker('time')} />}
      {picker && <DateTimePicker value={date} mode={picker} display={Platform.OS === 'ios' ? 'compact' : 'default'} is24Hour
        maximumDate={editor.kind === 'observation' ? undefined : new Date()}
        onChange={(event, chosen) => {
          if (Platform.OS !== 'ios') setPicker(null);
          if (event.type !== 'set' || !chosen) return;
          const result = new Date(date);
          if (picker === 'date') result.setFullYear(chosen.getFullYear(), chosen.getMonth(), chosen.getDate());
          else result.setHours(chosen.getHours(), chosen.getMinutes(), 0, 0);
          setDate(result);
        }} />}
      {editor.kind === 'discard' && <Options label="Catégorie" options={DISCARD_CATEGORIES} value={category}
        onChoose={(next) => { if (next !== category) setOverlap(''); setCategory(next); }} disabled={busy}
        exclude={editor.entry?.category === 'unfertilized' ? undefined : 'unfertilized'} />}
      {(editor.kind === 'discard' || editor.kind === 'observation') && (
        <Options label="Moment" options={DISCARD_STAGES} value={stage} onChoose={(next) => { if (next !== stage) setOverlap(''); setStage(next); }}
          optional={editor.kind === 'observation'} disabled={busy} />
      )}
      {editor.kind === 'discard' && stage === 'other' && <Text style={s.hint}>
        Si le retrait a eu lieu le même jour qu’un mirage, précisez son moment pour calculer le bilan.
      </Text>}
      {editor.kind === 'discard' && (physicalTransfer || allocation) && (
        <Options label="Œufs concernés par le transfert" options={HATCH_ALLOCATIONS} value={allocation} onChoose={setAllocation} optional
          emptyLabel="Groupe par rapport au transfert non précisé" disabled={busy} />
      )}
      {showOverlap && <View>
        <Text style={s.label}>{overlapLabel}</Text>
        <Text style={s.hint}>Saisissez 0 si aucun. Laissez vide si vous ne savez pas.</Text>
        <TextInput value={overlap} onChangeText={setOverlap} inputMode="numeric" editable={!busy} accessibilityLabel={overlapLabel}
          placeholder="Inconnu" placeholderTextColor={c.muted} style={s.input} />
      </View>}
      <Text style={s.hint}>{textLabel}</Text>
      <TextInput value={text} onChangeText={setText} accessibilityLabel={textLabel} editable={!busy} multiline
        maxLength={editor.kind === 'observation' ? OBSERVATION_LIMIT : NOTE_LIMIT} placeholderTextColor={c.muted}
        placeholder={editor.kind === 'observation' ? 'Votre observation' : category === 'other' ? 'Précisez la raison' : 'Ajouter une note'} style={[s.input, s.multiline]} />
    </>}
    {error && <Text accessibilityRole="alert" style={s.danger}>{error}</Text>}
    <View style={s.buttons}>
      <Action label="Annuler" disabled={busy} onPress={onCancel} />
      <Action label="Enregistrer" disabled={busy} primary onPress={submit} />
    </View>
  </View>;
}

function TrackingHistory({ data, busy, closed, onEdit, onDelete, editor, form }: {
  data: Tracking; busy: boolean; closed: boolean; onEdit: (editor: Editor) => void;
  onDelete: (kind: 'deleteDiscard' | 'deleteObservation', id: string) => void;
  editor: Extract<Editor, { kind: 'discard' | 'observation' }> | null; form: React.ReactNode;
}) {
  const s = useStyles();
  if (!data.assessments.length && !data.discards.length && !data.observations.length) return <Text style={s.hint}>Aucune entrée de suivi.</Text>;
  return <View style={s.history}>
    {data.assessments.map((entry) => <View key={entry.id} style={s.historyEntry}>
      <Text style={s.label}>{ASSESSMENT_STAGES[entry.stage]} · {displayDay(entry.occurredAt)}</Text>
      <Text style={s.text}>{entry.qualifyingCount} {entry.stage === 'mirage1' ? 'œufs fécondés' : 'œufs bien développés'}</Text>
      <Text style={s.hint}>Enregistré le {displayTime(entry.createdAt)}</Text>
      {!!entry.note && <Text style={s.text}>{entry.note}</Text>}
    </View>)}
    {data.discards.map((entry) => <View key={entry.id} style={s.historyEntry}>
      <Text style={s.label}>{entry.quantity} écarté(s) · {DISCARD_CATEGORIES[entry.category]}</Text>
      <Text style={s.hint}>{displayDay(entry.occurredAt)} · {DISCARD_STAGES[entry.stage]}</Text>
      {entry.hatchAllocation && <Text style={s.hint}>{HATCH_ALLOCATIONS[entry.hatchAllocation]}</Text>}
      {(entry.stage === 'mirage1' || entry.stage === 'mirage2') && entry.category !== 'unfertilized_confirmed' && (
        <Text style={s.hint}>Aussi comptés dans le résultat · {countText(entry.qualifiedDiscardCount, 'Inconnu')}</Text>
      )}
      {!!entry.note && <Text style={s.text}>{entry.note}</Text>}
      {!closed && <View style={s.buttons}>
        <Action label="Modifier l’exclusion" disabled={busy} onPress={() => onEdit({ kind: 'discard', entry })} />
        <Action label="Supprimer l’exclusion" danger disabled={busy} onPress={() => onDelete('deleteDiscard', entry.id)} />
      </View>}
      {editor?.kind === 'discard' && editor.entry?.id === entry.id && form}
    </View>)}
    {data.observations.map((entry) => <View key={entry.id} style={s.historyEntry}>
      <Text style={s.label}>Observation · {displayTime(entry.occurredAt)}</Text>
      {entry.stage && <Text style={s.hint}>{DISCARD_STAGES[entry.stage]}</Text>}
      <Text style={s.text}>{entry.content}</Text>
      <View style={s.buttons}>
        <Action label="Modifier l’observation" disabled={busy} onPress={() => onEdit({ kind: 'observation', entry })} />
        <Action label="Supprimer l’observation" danger disabled={busy} onPress={() => onDelete('deleteObservation', entry.id)} />
      </View>
      {editor?.kind === 'observation' && editor.entry?.id === entry.id && form}
    </View>)}
  </View>;
}

const useStyles = themedStyles((c) => ({
  section: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 16, marginTop: 16, gap: 5 },
  title: { color: c.text, fontSize: 20, fontWeight: '800', marginBottom: 4 },
  label: { color: c.text, fontSize: 16, fontWeight: '800' },
  text: { color: c.text, fontSize: 15 },
  hint: { color: c.muted, fontSize: 14 },
  block: { padding: 12, borderRadius: 14, backgroundColor: c.primaryTint, gap: 4, marginVertical: 4 },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 4 },
  actionText: { color: c.link, fontSize: 15, fontWeight: '800' },
  primary: { backgroundColor: c.primary, borderRadius: 12, paddingHorizontal: 14 },
  primaryText: { color: c.onPrimary },
  dim: { opacity: 0.6 },
  danger: { color: c.danger },
  form: { padding: 12, borderColor: c.border, borderWidth: 1, borderRadius: 14, gap: 6 },
  input: { color: c.text, borderColor: c.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, minHeight: 46, fontSize: 16 },
  multiline: { minHeight: 72, textAlignVertical: 'top', paddingVertical: 9 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  options: { paddingHorizontal: 4, paddingBottom: 6 },
  option: { minHeight: 44, justifyContent: 'center', padding: 6, borderRadius: 10 },
  selected: { backgroundColor: c.neutralBg },
  history: { gap: 10 },
  historyEntry: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 9, gap: 3 },
}));
