import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { getExercise, updateExercise } from '../../db/catalog';
import { lookupExercise, type ExerciseLookup } from '../../db/history';
import { deleteEntry, getSession, restoreEntry, saveEntry, type SessionDetail } from '../../db/sessions';
import { getStepSizes } from '../../db/settings';
import type { Db } from '../../db/types';
import { compareEntries, topSet } from '../../domain/compare';
import { formatDay, toLocalDate } from '../../domain/dates';
import { formatKg, weightStepFor } from '../../domain/numbers';
import type { Exercise, SetData } from '../../domain/types';
import { isSuspiciousWeight, verdictLabel } from '../../domain/verdict';
import { useData, useDb } from '../../state/data';
import { useSnackbar } from '../../state/snackbar';
import { Button, Icon } from '../../ui/controls';
import { Keypad } from '../../ui/Keypad';
import { Text } from '../../ui/Text';
import { colors, radius, space, touch } from '../../ui/theme';
import { describeSets, equipmentLabel, rawLine, scopeTitle, whenAndType } from '../format';
import {
  addRow,
  copyNumbers,
  disablePerSet,
  enablePerSet,
  focusField,
  getField,
  initForm,
  isKgField,
  isLastField,
  isUntouched,
  nextField,
  pressKey,
  readSets,
  removeRow,
  rowsDiffer,
  sameRef,
  step,
  type FieldRef,
  type FormState,
} from './form';

interface LogData {
  session: SessionDetail;
  exercise: Exercise;
  kgStep: number;
  lookup: ExerciseLookup;
  saved: SetData[] | null;
}

async function loadLog(db: Db, sessionId: number, exerciseId: number): Promise<LogData> {
  const session = await getSession(db, sessionId);
  const exercise = await getExercise(db, exerciseId);
  const scope = { dayLabelId: session.dayLabelId, workoutTypeId: session.workoutTypeId };
  return {
    session,
    exercise,
    kgStep: weightStepFor(exercise, await getStepSizes(db)),
    lookup: await lookupExercise(db, exerciseId, scope, { date: session.date, sessionId }, []),
    saved: session.entries.find((entry) => entry.exerciseId === exerciseId)?.sets ?? null,
  };
}

export function LogSheet({ sessionId, exerciseId }: { sessionId: number; exerciseId: number }) {
  const { data } = useData((db) => loadLog(db, sessionId, exerciseId), [sessionId, exerciseId]);
  if (!data) return <View style={styles.root} />;
  return <LogForm data={data} />;
}

function LogForm({ data }: { data: LogData }) {
  const { db, changed } = useDb();
  const snackbar = useSnackbar();
  const { session, exercise, lookup, saved, kgStep } = data;
  const lastSets = lookup.kind === 'compared' ? lookup.lastTime.sets : null;
  const [form, setForm] = useState<FormState>(() =>
    initForm({ saved: saved ?? undefined, lastTime: lastSets ?? undefined, hasReference: lookup.kind === 'reference' }),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const update = (next: FormState) => {
    setForm(next);
    setError(null);
  };
  const result = readSets(form);
  const todaySets = result.ok ? result.sets : null;
  const comparison = lastSets && todaySets ? compareEntries(lastSets, todaySets) : null;
  const verdict = comparison ? verdictLabel(comparison.top) : null;
  const lastTop = lastSets ? topSet(lastSets) : null;
  const todayTop = todaySets ? topSet(todaySets) : null;
  const typo = lastTop && todayTop && isSuspiciousWeight(lastTop.weightKg, todayTop.weightKg);
  const editing = saved !== null;
  const isPastDate = session.date !== toLocalDate(new Date());
  const perHand = exercise.perHand ? ' (per hand)' : '';
  const kgLabel = exercise.equipment === 'bodyweight' ? '+KG' : `KG${perHand.toUpperCase()}`;

  async function save() {
    const read = readSets(form);
    if (!read.ok) {
      setForm(focusField(form, read.field));
      setError(read.error);
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      const entryId = await saveEntry(db, session.id, exercise.id, read.sets);
      changed();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const savedVerdict = lastSets ? verdictLabel(compareEntries(lastSets, read.sets)!.top) : null;
      snackbar({
        message: `${exercise.name} ${editing ? 'updated' : 'saved'} · ${savedVerdict ? `${savedVerdict.arrow} ${savedVerdict.text}` : 'Baseline'}`,
        action: {
          label: 'Undo',
          run: async () => {
            if (saved) await saveEntry(db, session.id, exercise.id, saved);
            else await deleteEntry(db, entryId);
            changed();
          },
        },
      });
      router.back();
    } catch (e) {
      setSaving(false);
      Alert.alert('Could not save', String(e));
    }
  }

  async function remove() {
    const entry = session.entries.find((e) => e.exerciseId === exercise.id);
    if (!entry) return;
    const snapshot = await deleteEntry(db, entry.id);
    changed();
    snackbar({
      message: `${exercise.name} deleted`,
      action: {
        label: 'Undo',
        run: async () => {
          await restoreEntry(db, snapshot);
          changed();
        },
      },
    });
    router.back();
  }

  function editNote() {
    Alert.prompt(
      'Pinned note',
      'Seat height, which machine… Shown every time.',
      async (text) => {
        await updateExercise(db, exercise.id, { note: text ?? '' });
        changed();
      },
      'plain-text',
      exercise.note ?? '',
    );
  }

  function toggleSetsDifferent() {
    if (form.mode === 'uniform') return update(enablePerSet(form));
    if (!rowsDiffer(form)) return update(disablePerSet(form));
    const first = form.rows[0];
    Alert.alert('Use one value for all sets?', undefined, [
      { text: 'Keep separate sets', style: 'cancel' },
      {
        text: `Use ${form.rows.length} × ${first.reps.value} @ ${first.kg.value} kg`,
        onPress: () => update(disablePerSet(form)),
      },
    ]);
  }

  const saveLabel = editing ? 'Save changes' : lastSets && isUntouched(form) ? 'Save · same as last time' : 'Save';

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {editing ? (
          <View style={styles.editBar}>
            <Button kind="text" label="Cancel" onPress={() => router.back()} style={styles.edgeButton} />
            <Button kind="danger" label="Delete" onPress={remove} style={styles.edgeButton} />
          </View>
        ) : null}

        {isPastDate ? (
          <Text variant="labelSm" color="onSurfaceVariant" uppercase>
            For {formatDay(session.date)} · {scopeTitle(session.dayLabelName, session.workoutTypeName)}
          </Text>
        ) : null}

        <View style={styles.header}>
          <Text variant="headlineMd">{exercise.name}</Text>
          <Text variant="bodyMd" color="onSurfaceVariant" tabular>
            {equipmentLabel(exercise)} · ±{formatKg(kgStep)} kg{perHand ? ' · per hand' : ''}
          </Text>
        </View>

        <Pressable accessibilityRole="button" onPress={editNote} style={styles.note}>
          <Icon name="push-pin" size={15} color={colors.onSurfaceVariant} />
          <Text variant="bodyMd" color="onSurfaceVariant">
            {exercise.note ?? '+ Add a pinned note (e.g. seat height)'}
          </Text>
        </Pressable>

        {lookup.kind === 'compared' ? (
          <View style={styles.strip}>
            <Text variant="labelSm" color="onSurfaceVariant" tabular>
              LAST TIME · {whenAndType(lookup.lastTime)} — {describeSets(exercise, lookup.lastTime.sets)}
            </Text>
          </View>
        ) : lookup.kind === 'reference' ? (
          <View style={[styles.strip, styles.reference]}>
            <Text variant="bodyMd" color="prefilled" tabular style={styles.flex}>
              Ref: {whenAndType(lookup.reference)} · different type — {describeSets(exercise, lookup.reference.sets)}
            </Text>
            <Button kind="text" label="Copy numbers" onPress={() => update(copyNumbers(lookup.reference.sets))} />
          </View>
        ) : (
          <Text variant="bodyLg" color="onSurfaceVariant">
            First time logging {exercise.name} — this sets your baseline.
          </Text>
        )}

        {form.mode === 'uniform' ? (
          <View style={styles.columns}>
            <Column label="SETS" refFor={{ kind: 'sets' }} form={form} onFocus={(r) => update(focusField(form, r))} onStep={(r, d) => update(step(form, r, d, kgStep))} />
            <Column label="REPS" refFor={{ kind: 'reps' }} form={form} onFocus={(r) => update(focusField(form, r))} onStep={(r, d) => update(step(form, r, d, kgStep))} />
            <Column
              label={kgLabel}
              refFor={{ kind: 'kg' }}
              form={form}
              stepLabel={formatKg(kgStep)}
              bodyweight={exercise.equipment === 'bodyweight'}
              onFocus={(r) => update(focusField(form, r))}
              onStep={(r, d) => update(step(form, r, d, kgStep))}
            />
          </View>
        ) : (
          <View style={styles.rows}>
            {form.rows.map((row, index) => (
              <SetRow
                key={index}
                index={index}
                form={form}
                onFocus={(r) => update(focusField(form, r))}
                onStep={(r, d) => update(step(form, r, d, kgStep))}
                onRemove={form.rows.length > 1 ? () => update(removeRow(form, index)) : undefined}
              />
            ))}
            {form.rows.length < 10 ? (
              <Button kind="text" label="+ Copy previous set" onPress={() => update(addRow(form))} />
            ) : null}
          </View>
        )}

        {lastSets && isUntouched(form) ? (
          <Text variant="bodyMd" color="onSurfaceVariant" center>
            from {formatDay(lookup.kind === 'compared' ? lookup.lastTime.date : session.date)}
          </Text>
        ) : null}

        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: form.mode === 'perSet' }}
          onPress={toggleSetsDifferent}
          style={styles.toggleRow}
        >
          <Text variant="labelLg" style={styles.flex}>
            Sets were different
          </Text>
          <View style={[styles.toggle, form.mode === 'perSet' && styles.toggleOn]}>
            <View style={[styles.knob, form.mode === 'perSet' && styles.knobOn]} />
          </View>
        </Pressable>

        <Preview
          verdict={verdict}
          line={comparison ? rawLine(exercise, comparison) : null}
          volume={form.mode === 'perSet' && comparison ? comparison.volume : null}
          baseline={!lastSets && !!todaySets}
        />

        {typo ? (
          <Text variant="bodyMd" color="down">
            That&apos;s much {todayTop!.weightKg > lastTop!.weightKg ? 'more' : 'less'} than last time ({formatKg(lastTop!.weightKg)} kg). Typo?
          </Text>
        ) : null}
        {error ? (
          <Text variant="bodyMd" color="danger">
            {error}
          </Text>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <Button label={saveLabel} onPress={save} disabled={saving} />
      </View>
      {form.focus ? (
        <Keypad
          decimal={isKgField(form.focus)}
          nextLabel={isLastField(form) ? 'Done' : 'Next'}
          onKey={(key) => update(pressKey(form, key))}
          onNext={() => update(nextField(form))}
          onHide={() => update(focusField(form, null))}
        />
      ) : null}
    </View>
  );
}

function Column({
  label,
  refFor,
  form,
  stepLabel,
  bodyweight,
  onFocus,
  onStep,
}: {
  label: string;
  refFor: FieldRef;
  form: FormState;
  stepLabel?: string;
  bodyweight?: boolean;
  onFocus: (ref: FieldRef) => void;
  onStep: (ref: FieldRef, direction: 1 | -1) => void;
}) {
  const value = getField(form, refFor);
  const focused = sameRef(form.focus, refFor);
  const shown = bodyweight && value.value === '0' ? 'BW' : value.value || '–';
  return (
    <View style={[styles.column, focused && styles.focused]}>
      <Text variant="labelSm" color={focused ? 'primary' : 'onSurfaceVariant'}>
        {label}
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${label}`} onPress={() => onFocus(refFor)} style={styles.valueButton}>
        <Text variant="numeral" color={value.touched ? 'onSurface' : 'prefilled'} tabular style={!value.touched && styles.grey}>
          {shown}
        </Text>
      </Pressable>
      <View style={styles.stepRow}>
        <StepButton label={stepLabel ? `−${stepLabel}` : '−'} onPress={() => onStep(refFor, -1)} />
        <StepButton label={stepLabel ? `+${stepLabel}` : '+'} onPress={() => onStep(refFor, 1)} />
      </View>
    </View>
  );
}

function SetRow({
  index,
  form,
  onFocus,
  onStep,
  onRemove,
}: {
  index: number;
  form: FormState;
  onFocus: (ref: FieldRef) => void;
  onStep: (ref: FieldRef, direction: 1 | -1) => void;
  onRemove?: () => void;
}) {
  const kgRef: FieldRef = { kind: 'rowKg', index };
  const repsRef: FieldRef = { kind: 'rowReps', index };
  const cell = (ref: FieldRef, suffix: string) => {
    const value = getField(form, ref);
    const focused = sameRef(form.focus, ref);
    return (
      <View style={[styles.cell, focused && styles.focused]}>
        <StepButton label="−" small onPress={() => onStep(ref, -1)} />
        <Pressable accessibilityRole="button" onPress={() => onFocus(ref)} style={styles.cellValue}>
          <Text variant="titleLg" color={value.touched ? 'onSurface' : 'prefilled'} tabular style={!value.touched && styles.grey}>
            {value.value || '–'}
          </Text>
          {suffix ? (
            <Text variant="labelSm" color="onSurfaceVariant">
              {suffix}
            </Text>
          ) : null}
        </Pressable>
        <StepButton label="+" small onPress={() => onStep(ref, 1)} />
      </View>
    );
  };
  return (
    <View style={styles.setRow}>
      <Text variant="labelMd" color="onSurfaceVariant" style={styles.setLabel}>
        Set {index + 1}
      </Text>
      {cell(kgRef, 'kg')}
      <Text variant="labelMd" color="onSurfaceVariant">
        ×
      </Text>
      {cell(repsRef, '')}
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Remove set ${index + 1}`} onPress={onRemove} hitSlop={8} style={styles.remove}>
          <Icon name="close" size={18} color={colors.onSurfaceVariant} />
        </Pressable>
      ) : (
        <View style={styles.remove} />
      )}
    </View>
  );
}

function StepButton({ label, onPress, small }: { label: string; onPress: () => void; small?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.step, small && styles.stepSmall, pressed && { backgroundColor: colors.surfaceHighest }]}
    >
      <Text variant="labelMd" tabular>
        {label}
      </Text>
    </Pressable>
  );
}

function Preview({
  verdict,
  line,
  volume,
  baseline,
}: {
  verdict: ReturnType<typeof verdictLabel> | null;
  line: string | null;
  volume: { last: number; today: number; change: number | null } | null;
  baseline: boolean;
}) {
  if (baseline) {
    return (
      <View style={[styles.preview, styles.previewBaseline]}>
        <Text variant="labelMd" color="onSurfaceVariant">
          Baseline — nothing earlier to compare with
        </Text>
      </View>
    );
  }
  if (!verdict || !line) return null;
  const tone = verdict.direction === 'up' ? 'up' : verdict.direction === 'down' ? 'down' : 'same';
  const background = tone === 'up' ? colors.upContainer : tone === 'down' ? colors.downContainer : colors.surfaceContainer;
  return (
    <View style={[styles.preview, { backgroundColor: background }]}>
      <Text variant="labelMd" color={tone} tabular center>
        {verdict.arrow} {verdict.text} · {line}
      </Text>
      {volume ? (
        <Text variant="bodyMd" color="onSurfaceVariant" tabular center>
          Vol {Math.round(volume.last).toLocaleString('en-US')} → {Math.round(volume.today).toLocaleString('en-US')} kg
          {volume.change !== null ? ` (${volume.change >= 0 ? '+' : '−'}${Math.abs(Math.round(volume.change * 100))}%)` : ''}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surfaceLow },
  flex: { flex: 1 },
  content: { padding: space.page, paddingTop: space.xl, gap: space.md },
  editBar: { flexDirection: 'row', justifyContent: 'space-between' },
  edgeButton: { paddingHorizontal: 0 },
  header: { gap: space.xs },
  note: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  strip: {
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainer,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  reference: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  columns: { flexDirection: 'row', gap: space.sm },
  column: {
    flex: 1,
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.surfaceContainer,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: space.sm,
  },
  focused: { borderWidth: 2, borderColor: colors.primary },
  valueButton: { minHeight: 48, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  grey: { textDecorationLine: 'underline', textDecorationStyle: 'dotted', textDecorationColor: colors.prefilled },
  stepRow: { flexDirection: 'row', gap: space.xs, alignSelf: 'stretch' },
  step: {
    flex: 1,
    minHeight: touch.min,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepSmall: { flex: 0, width: 36 },
  rows: { gap: space.sm },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  setLabel: { width: 44 },
  cell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainer,
    padding: space.xs,
  },
  cellValue: { flex: 1, minHeight: touch.min, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 2, paddingTop: 10 },
  remove: { width: 28, alignItems: 'center' },
  toggleRow: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center' },
  toggle: {
    width: 48,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surfaceHighest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: 3,
    justifyContent: 'center',
  },
  toggleOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.onSurfaceVariant },
  knobOn: { alignSelf: 'flex-end', backgroundColor: colors.onPrimary },
  preview: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 },
  previewBaseline: { borderWidth: 1, borderColor: colors.outline },
  footer: { paddingHorizontal: space.page, paddingVertical: space.md, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
});
