import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { createExercise, listSearchableExercises, updateExercise, type SearchableExercise } from '../../db/catalog';
import { DuplicateNameError } from '../../db/errors';
import { findEarlierInScope, findLastTime, findTemplateSession, type PastEntry } from '../../db/history';
import { getSession, type SessionDetail } from '../../db/sessions';
import type { Db } from '../../db/types';
import { addDays, formatDay, formatShortDay } from '../../domain/dates';
import { DEFAULT_WEIGHT_STEP_KG, formatKg } from '../../domain/numbers';
import { findSimilar, hasExactMatch, searchExercises } from '../../domain/search';
import { EQUIPMENT, MUSCLE_GROUPS, type Equipment, type MuscleGroup } from '../../domain/types';
import { useData, useDb } from '../../state/data';
import { Button, Chip, Icon, SectionTitle } from '../../ui/controls';
import { Text } from '../../ui/Text';
import { colors, radius, space, touch, typography } from '../../ui/theme';
import { describeSets, equipmentLabel, scopeTitle } from '../format';

/** "Legs (10)": the picker groups by body area; exercises keep their exact muscle. */
const AREA: Record<MuscleGroup, string> = {
  Chest: 'Chest',
  Back: 'Back',
  Shoulders: 'Shoulders',
  Biceps: 'Arms',
  Triceps: 'Arms',
  Forearms: 'Forearms',
  Quads: 'Legs',
  Hamstrings: 'Legs',
  Glutes: 'Legs',
  Calves: 'Legs',
  Core: 'Core',
};
const AREAS = ['Legs', 'Chest', 'Back', 'Shoulders', 'Arms', 'Forearms', 'Core'];

/** Muscle group a new exercise most likely belongs to, from the day label's name. */
function guessMuscle(dayLabel: string): MuscleGroup | null {
  const name = dayLabel.toLowerCase();
  if (name.includes('leg')) return 'Quads';
  if (name.includes('chest') || name.includes('push')) return 'Chest';
  if (name.includes('back') || name.includes('pull')) return 'Back';
  if (name.includes('shoulder')) return 'Shoulders';
  if (name.includes('bicep') || name.includes('arm')) return 'Biceps';
  if (name.includes('tricep')) return 'Triceps';
  if (name.includes('forearm')) return 'Forearms';
  if (name.includes('core') || name.includes('abs')) return 'Core';
  return null;
}

/** Only when the name says so: "DB Row", "Smith Squat"… */
function guessEquipment(name: string): Equipment | null {
  const words = name.toLowerCase();
  if (/\b(db|dumbbell)\b/.test(words)) return 'dumbbell';
  if (/\b(bb|barbell|smith)\b/.test(words)) return 'barbell';
  if (/\bcable\b/.test(words)) return 'cable';
  if (/\bmachine\b/.test(words)) return 'machine';
  return null;
}

interface AddData {
  session: SessionDetail;
  fromLast: { exercise: SearchableExercise; last: PastEntry | null }[];
  templateDate: string | null;
  earlier: PastEntry[];
  exercises: SearchableExercise[];
}

async function loadAdd(db: Db, sessionId: number): Promise<AddData> {
  const session = await getSession(db, sessionId);
  const scope = { dayLabelId: session.dayLabelId, workoutTypeId: session.workoutTypeId };
  const anchor = { date: session.date, sessionId };
  const exercises = await listSearchableExercises(db);
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const template = await findTemplateSession(db, scope, anchor);
  const fromLast = [];
  for (const { exerciseId } of template?.exercises ?? []) {
    const exercise = byId.get(exerciseId);
    if (exercise) fromLast.push({ exercise, last: await findLastTime(db, exerciseId, scope, anchor) });
  }
  const earlier = await findEarlierInScope(
    db,
    scope,
    anchor,
    addDays(session.date, -56),
    (template?.exercises ?? []).map((e) => e.exerciseId),
  );
  return { session, fromLast, templateDate: template?.date ?? null, earlier, exercises };
}

export function AddSheet({ sessionId }: { sessionId: number }) {
  const { data } = useData((db) => loadAdd(db, sessionId), [sessionId]);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState<string | null>(null);
  if (!data) return <View style={styles.root} />;
  if (creating !== null) {
    return <NewExercise data={data} initialName={creating} onBack={() => setCreating(null)} />;
  }
  return <Picker data={data} query={query} setQuery={setQuery} onCreate={setCreating} />;
}

function openLog(sessionId: number, exerciseId: number) {
  router.replace({ pathname: '/log', params: { sessionId, exerciseId } });
}

function Picker({
  data,
  query,
  setQuery,
  onCreate,
}: {
  data: AddData;
  query: string;
  setQuery: (q: string) => void;
  onCreate: (name: string) => void;
}) {
  const { session, fromLast, earlier, exercises } = data;
  const title = scopeTitle(session.dayLabelName, session.workoutTypeName);
  const logged = new Set(session.entries.map((e) => e.exerciseId));
  const [openArea, setOpenArea] = useState<string | null>(() => {
    const muscle = guessMuscle(session.dayLabelName);
    return muscle ? AREA[muscle] : null;
  });
  const results = useMemo(() => (query.trim() ? searchExercises(exercises, query) : []), [exercises, query]);
  const byArea = useMemo(() => {
    const groups = new Map<string, SearchableExercise[]>(AREAS.map((area) => [area, []]));
    for (const exercise of exercises) groups.get(AREA[exercise.muscleGroup])?.push(exercise);
    return groups;
  }, [exercises]);

  const row = (exercise: SearchableExercise, detail: string, dim = false) => (
    <Pressable
      key={exercise.id}
      accessibilityRole="button"
      onPress={() => openLog(session.id, exercise.id)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text variant="bodyLg" color={dim ? 'onSurfaceVariant' : 'onSurface'} style={styles.flex}>
        {exercise.name}
      </Text>
      <Text variant="bodyMd" color={dim ? 'primary' : 'prefilled'} tabular>
        {detail}
      </Text>
    </Pressable>
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text variant="headlineMd">Add exercise</Text>
        {query.trim() ? (
          <View style={styles.group}>
            {results.slice(0, 30).map((exercise) =>
              row(exercise, logged.has(exercise.id) ? '✓ Logged' : equipmentLabel(exercise), logged.has(exercise.id)),
            )}
            {results.length === 0 ? (
              <Text variant="bodyMd" color="onSurfaceVariant">
                No exercise called “{query.trim()}”.
              </Text>
            ) : null}
          </View>
        ) : (
          <>
            {fromLast.length > 0 ? (
              <View style={styles.group}>
                <SectionTitle>
                  From last {title} · {data.templateDate ? formatDay(data.templateDate) : ''}
                </SectionTitle>
                {fromLast.map(({ exercise, last }) =>
                  logged.has(exercise.id)
                    ? row(exercise, '✓ Logged · tap to edit', true)
                    : row(exercise, last ? describeSets(exercise, last.sets) : ''),
                )}
              </View>
            ) : null}
            {earlier.length > 0 ? (
              <View style={styles.group}>
                <SectionTitle>Earlier in {title}</SectionTitle>
                {earlier.map((entry) => {
                  const exercise = exercises.find((e) => e.id === entry.exerciseId);
                  return exercise ? row(exercise, `${formatShortDay(entry.date)} · ${describeSets(exercise, entry.sets)}`) : null;
                })}
              </View>
            ) : null}
            <View style={styles.group}>
              <SectionTitle>All exercises</SectionTitle>
              {AREAS.map((area) => {
                const list = byArea.get(area) ?? [];
                if (list.length === 0) return null;
                const open = openArea === area;
                return (
                  <View key={area}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      onPress={() => setOpenArea(open ? null : area)}
                      style={styles.areaHeader}
                    >
                      <Text variant="titleMd" style={styles.flex}>
                        {area} ({list.length})
                      </Text>
                      <Icon name={open ? 'expand-less' : 'expand-more'} color={colors.onSurfaceVariant} />
                    </Pressable>
                    {open ? list.map((exercise) => row(exercise, logged.has(exercise.id) ? '✓ Logged' : '', logged.has(exercise.id))) : null}
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.searchBar}>
        {query.trim() && !hasExactMatch(exercises, query) ? (
          <Pressable accessibilityRole="button" onPress={() => onCreate(query.trim())} style={styles.createRow}>
            <Text variant="labelLg" color="primary">
              + Create “{query.trim()}”
            </Text>
          </Pressable>
        ) : null}
        <View style={styles.search}>
          <Icon name="search" color={colors.onSurfaceVariant} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search or create exercise"
            placeholderTextColor={colors.onSurfaceVariant}
            style={styles.input}
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            keyboardAppearance="dark"
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function NewExercise({ data, initialName, onBack }: { data: AddData; initialName: string; onBack: () => void }) {
  const { db, changed } = useDb();
  const [name, setName] = useState(initialName);
  const [equipment, setEquipment] = useState<Equipment | null>(() => guessEquipment(initialName));
  const [muscle, setMuscle] = useState<MuscleGroup | null>(() => guessMuscle(data.session.dayLabelName));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const similar = useMemo(() => findSimilar(data.exercises, name), [data.exercises, name]);

  async function create() {
    if (!equipment || !muscle || !name.trim() || busy) return;
    setBusy(true);
    try {
      const exercise = await createExercise(db, { name, muscleGroup: muscle, equipment });
      if (note.trim()) await updateExercise(db, exercise.id, { note });
      changed();
      openLog(data.session.id, exercise.id);
    } catch (error) {
      setBusy(false);
      if (error instanceof DuplicateNameError) {
        const existing = data.exercises.find((e) => e.name === error.existingName);
        Alert.alert(`${error.existingName} already exists`, undefined, [
          { text: 'Cancel', style: 'cancel' },
          ...(existing ? [{ text: `Use ${existing.name}`, onPress: () => openLog(data.session.id, existing.id) }] : []),
        ]);
      } else {
        Alert.alert('Could not create the exercise', String(error));
      }
    }
  }

  const stepLabel = (e: Equipment) =>
    e === 'bodyweight' ? 'added kg' : e === 'dumbbell' ? `±${formatKg(DEFAULT_WEIGHT_STEP_KG[e])} · per hand` : `±${formatKg(DEFAULT_WEIGHT_STEP_KG[e])} kg`;

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.titleRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to search" onPress={onBack} hitSlop={8}>
            <Icon name="chevron-left" size={28} />
          </Pressable>
          <Text variant="headlineMd">New exercise</Text>
        </View>

        <View style={styles.group}>
          <SectionTitle>Name</SectionTitle>
          <TextInput value={name} onChangeText={setName} style={[styles.field, styles.input]} keyboardAppearance="dark" />
          {similar.length > 0 ? (
            <View style={styles.similar}>
              <Text variant="bodyMd" color="onSurfaceVariant">
                Similar:
              </Text>
              {similar.map((exercise) => (
                <Pressable key={exercise.id} onPress={() => openLog(data.session.id, exercise.id)} hitSlop={6}>
                  <Text variant="labelMd" color="primary">
                    {exercise.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        <View style={styles.group}>
          <SectionTitle>Equipment</SectionTitle>
          <View style={styles.tiles}>
            {EQUIPMENT.map((e) => (
              <Pressable
                key={e}
                accessibilityRole="button"
                accessibilityState={{ selected: equipment === e }}
                onPress={() => setEquipment(e)}
                style={[styles.tile, equipment === e && styles.tileSelected]}
              >
                <Text variant="labelLg" color={equipment === e ? 'onPrimary' : 'onSurface'}>
                  {equipmentLabel({ equipment: e, perHand: false })}
                </Text>
                <Text variant="bodyMd" color={equipment === e ? 'onPrimary' : 'onSurfaceVariant'}>
                  {stepLabel(e)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.group}>
          <SectionTitle>Muscle group</SectionTitle>
          <View style={styles.chips}>
            {MUSCLE_GROUPS.map((m) => (
              <Chip key={m} label={m} selected={muscle === m} onPress={() => setMuscle(m)} />
            ))}
          </View>
        </View>

        <View style={styles.group}>
          <SectionTitle>Pinned note (optional)</SectionTitle>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="e.g. Seat height or pin position"
            placeholderTextColor={colors.onSurfaceVariant}
            style={[styles.field, styles.input]}
            keyboardAppearance="dark"
          />
        </View>
      </ScrollView>
      <View style={styles.footer}>
        <Button label="Create & log" onPress={create} disabled={!equipment || !muscle || !name.trim() || busy} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surfaceLow },
  flex: { flex: 1 },
  content: { padding: space.page, paddingTop: space.xl, gap: space.xl },
  group: { gap: space.sm },
  row: {
    minHeight: touch.min + 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.outlineVariant,
  },
  pressed: { backgroundColor: colors.surfaceContainer },
  areaHeader: { minHeight: touch.min + 4, flexDirection: 'row', alignItems: 'center' },
  searchBar: { padding: space.page, paddingTop: space.sm, gap: space.sm, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
  createRow: { minHeight: touch.min, justifyContent: 'center' },
  search: {
    minHeight: touch.primary - 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  input: { flex: 1, color: colors.onSurface, ...typography.bodyLg },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  field: {
    minHeight: touch.min + 4,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  similar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: {
    width: '48%',
    minHeight: 64,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    gap: 2,
  },
  tileSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  footer: { padding: space.page, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
});
