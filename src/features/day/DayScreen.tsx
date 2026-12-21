import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { createDayLabel, createWorkoutType } from '../../db/catalog';
import { DuplicateNameError } from '../../db/errors';
import { setPlan, setPlanItemSkipped } from '../../db/plans';
import { loadSampleHistory } from '../../db/sample';
import { SUGGESTED_DAY_LABELS } from '../../db/seed';
import { createSession } from '../../db/sessions';
import { lastTypeForLabel } from '../../db/suggestions';
import { formatDay, formatShortDay, weekdayName } from '../../domain/dates';
import type { LocalDate } from '../../domain/types';
import { useData, useDb } from '../../state/data';
import { Button, Card, Chip, Dot, Icon, IconButton, SectionTitle, VerdictChip } from '../../ui/controls';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';
import { colors, radius, space } from '../../ui/theme';
import { describeSets, lastTimeLine, rawLine, scopeTitle, verdictOf } from '../format';
import { loadDayBasics, loadStart, loadWorkout, type DayBasics, type WorkoutModel, type WorkoutRow } from './model';

/** Today, or a past day opened from the Calendar. */
export function DayScreen({ date, isToday }: { date: LocalDate; isToday: boolean }) {
  const { data: basics } = useData((db) => loadDayBasics(db, date, new Date()), [date]);
  const [selected, setSelected] = useState<number | null>(null);
  const [startingAnother, setStartingAnother] = useState(false);

  if (!basics) return <Screen>{null}</Screen>;

  const session = basics.sessions.find((s) => s.id === selected) ?? basics.sessions[basics.sessions.length - 1];
  if (!session || startingAnother) {
    return (
      <StartPanel
        date={date}
        isToday={isToday}
        basics={basics}
        onStarted={(id) => {
          setSelected(id);
          setStartingAnother(false);
        }}
        onCancel={startingAnother && session ? () => setStartingAnother(false) : undefined}
      />
    );
  }
  return (
    <WorkoutPanel
      sessionId={session.id}
      basics={basics}
      isToday={isToday}
      onSelect={setSelected}
      onStartAnother={() => setStartingAnother(true)}
    />
  );
}

function Header({ date, isToday, basics }: { date: LocalDate; isToday: boolean; basics: DayBasics }) {
  return (
    <View style={styles.header}>
      <Text variant={isToday ? 'labelMd' : 'labelSm'} color="onSurfaceVariant" uppercase={!isToday}>
        {isToday ? formatDay(date) : `Past date · ${formatDay(date)} — compared with workouts before this date`}
      </Text>
      {basics.backup.needsAttention ? (
        <View accessibilityLabel="Back up recommended" style={styles.backupDot}>
          <Dot color={colors.down} size={8} />
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Start: pick a day label and type, then load last time's list.
// ---------------------------------------------------------------------------

function StartPanel({
  date,
  isToday,
  basics,
  onStarted,
  onCancel,
}: {
  date: LocalDate;
  isToday: boolean;
  basics: DayBasics;
  onStarted: (sessionId: number) => void;
  onCancel?: () => void;
}) {
  const { db, changed } = useDb();
  // Until the user picks, the chips follow the suggestion (same weekday last week).
  const [pickedLabel, setLabelId] = useState<number | null>(null);
  const [pickedType, setTypeId] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const labelId = pickedLabel ?? basics.suggestion?.dayLabelId ?? null;
  const typeId = pickedType !== undefined ? pickedType : (basics.suggestion?.workoutTypeId ?? null);

  const scope = labelId === null ? null : { dayLabelId: labelId, workoutTypeId: typeId };
  const { data: startData } = useData((d) => (scope ? loadStart(d, date, scope) : Promise.resolve(null)), [date, labelId, typeId]);

  const label = basics.labels.find((l) => l.id === labelId) ?? null;
  const type = basics.types.find((t) => t.id === typeId) ?? null;
  const title = label ? scopeTitle(label.name, type?.name ?? null) : '';
  const firstLaunch = basics.labels.length === 0;

  async function pickLabel(id: number) {
    setLabelId(id);
    const lastType = await lastTypeForLabel(db, id, { date });
    if (lastType !== undefined) setTypeId(lastType);
  }

  async function createLabel(name: string) {
    try {
      const created = await createDayLabel(db, name);
      changed();
      setLabelId(created.id);
    } catch (error) {
      if (error instanceof DuplicateNameError) {
        const existing = basics.labels.find((l) => l.name === error.existingName);
        Alert.alert(`"${name.trim()}" already exists`, `Use ${error.existingName}.`);
        if (existing) setLabelId(existing.id);
      } else {
        Alert.alert('Could not add the label', String(error));
      }
    }
  }

  async function createType(name: string) {
    try {
      const created = await createWorkoutType(db, name);
      changed();
      setTypeId(created.id);
    } catch (error) {
      if (error instanceof DuplicateNameError) {
        const existing = basics.types.find((t) => t.name === error.existingName);
        Alert.alert(`"${name.trim()}" already exists`, `Use ${error.existingName}.`);
        if (existing) setTypeId(existing.id);
      } else {
        Alert.alert('Could not add the type', String(error));
      }
    }
  }

  async function start(plan: number[] | null) {
    if (labelId === null || busy) return;
    setBusy(true);
    try {
      const session = await createSession(db, { date, dayLabelId: labelId, workoutTypeId: typeId });
      if (plan && plan.length > 0) await setPlan(db, session.id, plan);
      changed();
      onStarted(session.id);
      if (!plan || plan.length === 0) router.push({ pathname: '/add', params: { sessionId: session.id } });
    } finally {
      setBusy(false);
    }
  }

  const template = startData?.template ?? null;
  const labelTemplate = startData?.labelTemplate ?? null;
  const suggested =
    basics.suggestion && basics.suggestion.dayLabelId === labelId && basics.suggestion.workoutTypeId === typeId
      ? basics.suggestion
      : null;

  let primary: { label: string; run: () => void; disabled?: boolean };
  if (!label) primary = { label: 'Log an exercise', run: () => undefined, disabled: true };
  else if (template) primary = { label: `Load last ${title}`, run: () => start(template.exercises.map((e) => e.exerciseId)) };
  else if (labelTemplate && labelTemplate.exercises.length > 0) {
    primary = {
      label: `Copy exercise list from ${scopeTitle(label.name, labelTemplate.workoutTypeName)} (${formatShortDay(labelTemplate.date)})`,
      run: () => start(labelTemplate.exercises.map((e) => e.exerciseId)),
    };
  } else primary = { label: 'Log an exercise', run: () => start(null) };

  return (
    <Screen
      bottomBar={
        <View style={styles.startBar}>
          <Button label={primary.label} onPress={primary.run} disabled={primary.disabled || busy} />
          {!label ? (
            <Text variant="bodyMd" color="onSurfaceVariant" center>
              Choose a day label first
            </Text>
          ) : template || labelTemplate ? (
            <Button kind="text" label="Log a single exercise" onPress={() => start(null)} disabled={busy} />
          ) : null}
        </View>
      }
    >
      <Header date={date} isToday={isToday} basics={basics} />
      <Text variant="headlineLg">{firstLaunch ? 'Log your first workout' : 'What are you training?'}</Text>
      {onCancel ? <Button kind="text" label="Back to the current workout" onPress={onCancel} style={styles.leftButton} /> : null}

      <View style={styles.group}>
        <SectionTitle>Day label</SectionTitle>
        <View style={styles.chips}>
          {basics.labels.map((l) => (
            <Chip key={l.id} label={l.name} dotColor={l.color} selected={l.id === labelId} onPress={() => pickLabel(l.id)} />
          ))}
          {firstLaunch
            ? SUGGESTED_DAY_LABELS.map((name) => (
                <Chip key={name} label={name} variant="suggestion" onPress={() => createLabel(name)} />
              ))
            : null}
          <Chip
            label="+ New"
            variant="action"
            onPress={() => Alert.prompt('New day label', 'For example "Leg Day" or "Push".', (text) => text?.trim() && createLabel(text))}
          />
        </View>
        {suggested ? (
          <Text variant="bodyMd" color="onSurfaceVariant">
            Suggested · you trained {scopeTitle(suggested.dayLabelName, suggested.workoutTypeName)} last {weekdayName(date)}
          </Text>
        ) : null}
      </View>

      <View style={styles.group}>
        <SectionTitle>Type</SectionTitle>
        <View style={styles.chips}>
          <Chip label="No type" selected={typeId === null} onPress={() => setTypeId(null)} />
          {basics.types.map((t) => (
            <Chip key={t.id} label={t.name} selected={t.id === typeId} onPress={() => setTypeId(t.id)} />
          ))}
          <Chip
            label="+ New"
            variant="action"
            onPress={() => Alert.prompt('New workout type', 'For example "Power" or "Deload".', (text) => text?.trim() && createType(text))}
          />
        </View>
      </View>

      {label && startData ? (
        template ? (
          <Card style={styles.preview}>
            <SectionTitle>
              Last {title} — {formatDay(template.date)}
            </SectionTitle>
            {startData.preview.map((item) => (
              <View key={item.exercise.id} style={styles.previewRow}>
                <Text variant="bodyLg" style={styles.flex}>
                  {item.exercise.name}
                </Text>
                <Text variant="bodyMd" color="prefilled" tabular>
                  {item.last ? describeSets(item.exercise, item.last.sets) : ''}
                </Text>
              </View>
            ))}
          </Card>
        ) : (
          <Card>
            <Text variant="bodyLg" color="onSurfaceVariant">
              No {title} yet — this workout sets your baseline.
            </Text>
            {labelTemplate ? (
              <Text variant="bodyMd" color="onSurfaceVariant" style={styles.top}>
                Copying the list copies names only, no numbers.
              </Text>
            ) : null}
          </Card>
        )
      ) : null}

      {firstLaunch ? (
        <Text variant="bodyMd" color="onSurfaceVariant">
          Your data stays on this iPhone. Back it up anytime in Settings.
        </Text>
      ) : null}
      {__DEV__ && firstLaunch ? (
        <Button
          kind="secondary"
          label="Load sample history (dev only)"
          onPress={async () => {
            await loadSampleHistory(db, date);
            changed();
          }}
        />
      ) : null}
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// Workout in progress: one checklist, logged exercises keep their place.
// ---------------------------------------------------------------------------

function WorkoutPanel({
  sessionId,
  basics,
  isToday,
  onSelect,
  onStartAnother,
}: {
  sessionId: number;
  basics: DayBasics;
  isToday: boolean;
  onSelect: (sessionId: number) => void;
  onStartAnother: () => void;
}) {
  const { db, changed } = useDb();
  const { data: model } = useData((d) => loadWorkout(d, sessionId), [sessionId]);

  if (!model || model.session.id !== sessionId) return <Screen>{null}</Screen>;
  const { session } = model;

  const openLog = (exerciseId: number) =>
    router.push({ pathname: '/log', params: { sessionId: session.id, exerciseId } });
  const openAdd = () => router.push({ pathname: '/add', params: { sessionId: session.id } });

  async function skip(row: WorkoutRow, skipped: boolean) {
    await setPlanItemSkipped(db, session.id, row.exercise.id, skipped);
    changed();
  }

  const allDone = model.total > 0 && !model.next;

  return (
    <Screen
      bottomBar={
        <>
          <Button
            style={styles.flex}
            label={model.next ? `Log next: ${model.next.exercise.name}` : '+ Log another exercise'}
            onPress={() => (model.next ? openLog(model.next.exercise.id) : openAdd())}
          />
          {model.next ? <IconButton icon="add" accessibilityLabel="Add exercise" onPress={openAdd} /> : null}
        </>
      }
    >
      <Header date={session.date} isToday={isToday} basics={basics} />

      {basics.sessions.length > 1 ? (
        <View style={styles.chips}>
          {basics.sessions.map((s) => (
            <Chip
              key={s.id}
              label={scopeTitle(s.dayLabelName, s.workoutTypeName)}
              dotColor={s.dayLabelColor}
              selected={s.id === session.id}
              onPress={() => onSelect(s.id)}
            />
          ))}
        </View>
      ) : null}

      <View style={styles.titleBlock}>
        <View style={styles.titleRow}>
          <Dot color={session.dayLabelColor} size={12} />
          <Text variant="headlineLg" style={styles.flex} numberOfLines={1}>
            {scopeTitle(session.dayLabelName, session.workoutTypeName)}
          </Text>
        </View>
        <Text variant="bodyMd" color="onSurfaceVariant">
          {model.previousDate
            ? `vs ${formatDay(model.previousDate)}`
            : `First ${scopeTitle(session.dayLabelName, session.workoutTypeName)} — no comparison yet`}
        </Text>
      </View>

      {model.logged > 0 ? <SummaryStrip model={model} /> : null}

      <View style={styles.group}>
        <SectionTitle>{model.previousDate ? `Today's list · from ${formatDay(model.previousDate)}` : "Today's list"}</SectionTitle>
        {model.rows.length === 0 ? (
          <Card>
            <Text variant="bodyLg" color="onSurfaceVariant">
              No exercises yet. Log each exercise right after you finish it.
            </Text>
          </Card>
        ) : (
          model.rows.map((row) => (
            <ExerciseRow
              key={row.exercise.id}
              row={row}
              onPress={() => openLog(row.exercise.id)}
              onSkip={row.status === 'pending' ? () => skip(row, true) : undefined}
            />
          ))
        )}
      </View>

      {allDone ? (
        <Text variant="bodyMd" color="onSurfaceVariant" center>
          All {model.logged} logged · Everything is saved. Nothing to finish.
        </Text>
      ) : null}

      {model.skipped.length > 0 ? (
        <View style={styles.group}>
          <SectionTitle>Skipped ({model.skipped.length})</SectionTitle>
          {model.skipped.map((row) => (
            <View key={row.exercise.id} style={styles.skippedRow}>
              <Text variant="bodyLg" color="onSurfaceVariant" style={styles.flex}>
                {row.exercise.name}
              </Text>
              <Button kind="text" label="Restore" onPress={() => skip(row, false)} />
            </View>
          ))}
        </View>
      ) : null}

      <Button kind="text" label="Start another workout today" onPress={onStartAnother} />
    </Screen>
  );
}

function SummaryStrip({ model }: { model: WorkoutModel }) {
  return (
    <View style={styles.summary}>
      <Text variant="labelMd" tabular>
        <Text variant="labelMd" color="up">
          ↑ {model.counts.up} up
        </Text>
        <Text variant="labelMd" color="onSurfaceVariant">
          {'  ·  '}
        </Text>
        <Text variant="labelMd" color="same">
          = {model.counts.same} same
        </Text>
        <Text variant="labelMd" color="onSurfaceVariant">
          {'  ·  '}
        </Text>
        <Text variant="labelMd" color="down">
          ↓ {model.counts.down} down
        </Text>
        <Text variant="labelMd" color="onSurfaceVariant">
          {'  ·  '}
          {model.logged} of {model.total} logged
        </Text>
      </Text>
    </View>
  );
}

function ExerciseRow({ row, onPress, onSkip }: { row: WorkoutRow; onPress: () => void; onSkip?: () => void }) {
  const { exercise, lookup, entry } = row;
  const done = row.status === 'done' && entry;
  return (
    <Card onPress={onPress} style={styles.row}>
      <View style={[styles.check, done ? styles.checkDone : styles.checkOpen]}>
        {done ? <Icon name="check" size={14} color={colors.onPrimary} /> : null}
      </View>
      <View style={styles.rowBody}>
        <Text variant="titleMd">{exercise.name}</Text>
        {done ? (
          <>
            {lookup.kind === 'compared' && lookup.comparison ? (
              <Text variant="bodyLg" tabular>
                {rawLine(exercise, lookup.comparison)}
              </Text>
            ) : null}
            <Text variant="bodyMd" color="onSurfaceVariant" tabular>
              {describeSets(exercise, entry.sets)}
            </Text>
          </>
        ) : (
          <Text variant="bodyMd" color="prefilled" tabular>
            {lastTimeLine(exercise, lookup)}
          </Text>
        )}
        {exercise.note && !done ? (
          <View style={styles.note}>
            <Icon name="push-pin" size={14} color={colors.onSurfaceVariant} />
            <Text variant="bodyMd" color="onSurfaceVariant">
              {exercise.note}
            </Text>
          </View>
        ) : null}
      </View>
      {done ? (
        <VerdictChip verdict={verdictOf(lookup)} />
      ) : onSkip ? (
        <Pressable accessibilityRole="button" onPress={onSkip} hitSlop={8} style={styles.skip}>
          <Text variant="labelMd" color="onSurfaceVariant">
            Skip
          </Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { marginTop: space.sm },
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: space.xs },
  backupDot: { padding: space.sm },
  group: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  startBar: { flex: 1, gap: space.xs },
  leftButton: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  preview: { gap: space.md },
  previewRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  titleBlock: { gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  summary: {
    borderRadius: radius.md,
    backgroundColor: colors.surfaceLow,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  rowBody: { flex: 1, gap: space.xs },
  check: { width: 20, height: 20, borderRadius: 10, marginTop: 1, alignItems: 'center', justifyContent: 'center' },
  checkDone: { backgroundColor: colors.primary },
  checkOpen: { borderWidth: 2, borderColor: colors.outline },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  skip: { minHeight: 44, paddingHorizontal: space.sm, justifyContent: 'center' },
  skippedRow: { flexDirection: 'row', alignItems: 'center' },
});
