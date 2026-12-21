import { nameKey } from '../domain/text';
import type { DayLabel, Equipment, Exercise, MuscleGroup, WorkoutType } from '../domain/types';
import { DuplicateNameError, NotFoundError } from './errors';
import { LABEL_COLORS } from './seed';
import { transact } from './serialized';
import type { Db } from './types';

/**
 * "  leg   day " → "leg day". Two names are the same when their `nameKey` is
 * ("Pull-Up" = "pullup", "Göğüs Günü" = "GÖĞÜS GÜNÜ").
 */
export function normalizeName(name: string): string {
  const normalized = name.trim().replace(/\s+/g, ' ');
  if (!nameKey(normalized)) throw new Error('Name needs at least one letter or digit.');
  return normalized;
}

// ---------------------------------------------------------------------------
// Day labels and workout types share one shape: name + order + archived.
// Deleting either never deletes history: if sessions use it, it is archived.
// ---------------------------------------------------------------------------

type TagTable = 'day_labels' | 'workout_types';
type TagColumn = 'day_label_id' | 'workout_type_id';

const TAGS = {
  day_labels: { column: 'day_label_id', kind: 'day label' },
  workout_types: { column: 'workout_type_id', kind: 'workout type' },
} as const satisfies Record<TagTable, { column: TagColumn; kind: string }>;

interface TagRow {
  id: number;
  name: string;
  color?: string;
  sort_order: number;
  archived: number;
}

async function listTags(db: Db, table: TagTable, includeArchived: boolean): Promise<TagRow[]> {
  return db.getAllAsync<TagRow>(
    `SELECT * FROM ${table} WHERE archived = 0 OR ? ORDER BY sort_order, id`,
    [includeArchived ? 1 : 0],
  );
}

async function getTag(db: Db, table: TagTable, id: number): Promise<TagRow> {
  const row = await db.getFirstAsync<TagRow>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!row) throw new NotFoundError(TAGS[table].kind, id);
  return row;
}

/**
 * Creating a name that already exists as an archived tag brings that tag back
 * (with its history) instead of failing.
 */
async function createTag(db: Db, table: TagTable, rawName: string, extra: { color?: string } = {}): Promise<number> {
  const name = normalizeName(rawName);
  return transact(db, async (tx) => {
    const existing = await tx.getFirstAsync<TagRow>(`SELECT * FROM ${table} WHERE name_key = ?`, [nameKey(name)]);
    if (existing) {
      if (!existing.archived) throw new DuplicateNameError(TAGS[table].kind, existing.name);
      await tx.runAsync(`UPDATE ${table} SET archived = 0 WHERE id = ?`, [existing.id]);
      return existing.id;
    }
    const order = await tx.getFirstAsync<{ next: number }>(
      `SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM ${table}`,
      [],
    );
    const sortOrder = order?.next ?? 0;
    const result =
      table === 'day_labels'
        ? await tx.runAsync('INSERT INTO day_labels (name, name_key, color, sort_order) VALUES (?, ?, ?, ?)', [
            name,
            nameKey(name),
            extra.color ?? (await nextLabelColor(tx)),
            sortOrder,
          ])
        : await tx.runAsync('INSERT INTO workout_types (name, name_key, sort_order) VALUES (?, ?, ?)', [
            name,
            nameKey(name),
            sortOrder,
          ]);
    return result.lastInsertRowId;
  });
}

async function renameTag(db: Db, table: TagTable, id: number, rawName: string): Promise<void> {
  const name = normalizeName(rawName);
  await db.withTransactionAsync(async (tx) => {
    await getTag(tx, table, id);
    const clash = await tx.getFirstAsync<TagRow>(`SELECT * FROM ${table} WHERE name_key = ? AND id != ?`, [
      nameKey(name),
      id,
    ]);
    if (clash) throw new DuplicateNameError(TAGS[table].kind, clash.name);
    await tx.runAsync(`UPDATE ${table} SET name = ?, name_key = ? WHERE id = ?`, [name, nameKey(name), id]);
  });
}

async function deleteTag(db: Db, table: TagTable, id: number): Promise<'deleted' | 'archived'> {
  return transact(db, async (tx) => {
    await getTag(tx, table, id);
    const used = await tx.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sessions WHERE ${TAGS[table].column} = ?`,
      [id],
    );
    if (used && used.n > 0) {
      await tx.runAsync(`UPDATE ${table} SET archived = 1 WHERE id = ?`, [id]);
      return 'archived';
    }
    await tx.runAsync(`DELETE FROM ${table} WHERE id = ?`, [id]);
    return 'deleted';
  });
}

/** Moves every session from `sourceId` to `targetId`, then removes the source. */
async function mergeTags(db: Db, table: TagTable, sourceId: number, targetId: number): Promise<void> {
  if (sourceId === targetId) return;
  await db.withTransactionAsync(async (tx) => {
    await getTag(tx, table, sourceId);
    await getTag(tx, table, targetId);
    await tx.runAsync(`UPDATE sessions SET ${TAGS[table].column} = ? WHERE ${TAGS[table].column} = ?`, [
      targetId,
      sourceId,
    ]);
    await tx.runAsync(`DELETE FROM ${table} WHERE id = ?`, [sourceId]);
  });
}

async function nextLabelColor(db: Db): Promise<string> {
  const rows = await db.getAllAsync<{ color: string }>('SELECT color FROM day_labels WHERE archived = 0', []);
  const used = new Set(rows.map((row) => row.color));
  return LABEL_COLORS.find((color) => !used.has(color)) ?? LABEL_COLORS[rows.length % LABEL_COLORS.length];
}

function toDayLabel(row: TagRow): DayLabel {
  return {
    id: row.id,
    name: row.name,
    color: row.color ?? LABEL_COLORS[0],
    sortOrder: row.sort_order,
    archived: !!row.archived,
  };
}

function toWorkoutType(row: TagRow): WorkoutType {
  return { id: row.id, name: row.name, sortOrder: row.sort_order, archived: !!row.archived };
}

export async function listDayLabels(db: Db, options: { includeArchived?: boolean } = {}): Promise<DayLabel[]> {
  return (await listTags(db, 'day_labels', options.includeArchived ?? false)).map(toDayLabel);
}

export async function createDayLabel(db: Db, name: string, color?: string): Promise<DayLabel> {
  const id = await createTag(db, 'day_labels', name, { color });
  return toDayLabel(await getTag(db, 'day_labels', id));
}

export async function renameDayLabel(db: Db, id: number, name: string): Promise<void> {
  await renameTag(db, 'day_labels', id, name);
}

export async function setDayLabelColor(db: Db, id: number, color: string): Promise<void> {
  await db.withTransactionAsync(async (tx) => {
    await getTag(tx, 'day_labels', id);
    await tx.runAsync('UPDATE day_labels SET color = ? WHERE id = ?', [color, id]);
  });
}

export async function deleteDayLabel(db: Db, id: number): Promise<'deleted' | 'archived'> {
  return deleteTag(db, 'day_labels', id);
}

export async function mergeDayLabels(db: Db, sourceId: number, targetId: number): Promise<void> {
  await mergeTags(db, 'day_labels', sourceId, targetId);
}

export async function listWorkoutTypes(db: Db, options: { includeArchived?: boolean } = {}): Promise<WorkoutType[]> {
  return (await listTags(db, 'workout_types', options.includeArchived ?? false)).map(toWorkoutType);
}

export async function createWorkoutType(db: Db, name: string): Promise<WorkoutType> {
  const id = await createTag(db, 'workout_types', name);
  return toWorkoutType(await getTag(db, 'workout_types', id));
}

export async function renameWorkoutType(db: Db, id: number, name: string): Promise<void> {
  await renameTag(db, 'workout_types', id, name);
}

export async function deleteWorkoutType(db: Db, id: number): Promise<'deleted' | 'archived'> {
  return deleteTag(db, 'workout_types', id);
}

export async function mergeWorkoutTypes(db: Db, sourceId: number, targetId: number): Promise<void> {
  await mergeTags(db, 'workout_types', sourceId, targetId);
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

interface ExerciseRow {
  id: number;
  name: string;
  muscle_group: MuscleGroup;
  equipment: Equipment;
  per_hand: number;
  weight_step_kg: number | null;
  note: string | null;
  is_custom: number;
  archived: number;
}

function toExercise(row: ExerciseRow): Exercise {
  return {
    id: row.id,
    name: row.name,
    muscleGroup: row.muscle_group,
    equipment: row.equipment,
    perHand: !!row.per_hand,
    weightStepKg: row.weight_step_kg,
    note: row.note,
    isCustom: !!row.is_custom,
    archived: !!row.archived,
  };
}

export async function listExercises(db: Db, options: { includeArchived?: boolean } = {}): Promise<Exercise[]> {
  const rows = await db.getAllAsync<ExerciseRow>('SELECT * FROM exercises WHERE archived = 0 OR ? ORDER BY name', [
    options.includeArchived ? 1 : 0,
  ]);
  return rows.map(toExercise);
}

export async function getExercise(db: Db, id: number): Promise<Exercise> {
  const row = await db.getFirstAsync<ExerciseRow>('SELECT * FROM exercises WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('exercise', id);
  return toExercise(row);
}

/** Like tags, re-creating an archived exercise brings it back with its history. */
export async function createExercise(
  db: Db,
  input: { name: string; muscleGroup: MuscleGroup; equipment: Equipment; perHand?: boolean },
): Promise<Exercise> {
  const name = normalizeName(input.name);
  return transact(db, async (tx) => {
    const existing = await tx.getFirstAsync<ExerciseRow>('SELECT * FROM exercises WHERE name_key = ?', [
      nameKey(name),
    ]);
    if (existing) {
      if (!existing.archived) throw new DuplicateNameError('exercise', existing.name);
      await tx.runAsync('UPDATE exercises SET archived = 0 WHERE id = ?', [existing.id]);
      return getExercise(tx, existing.id);
    }
    const perHand = input.perHand ?? input.equipment === 'dumbbell';
    const result = await tx.runAsync(
      `INSERT INTO exercises (name, name_key, muscle_group, equipment, per_hand, is_custom)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [name, nameKey(name), input.muscleGroup, input.equipment, perHand ? 1 : 0],
    );
    return getExercise(tx, result.lastInsertRowId);
  });
}

export async function updateExercise(
  db: Db,
  id: number,
  patch: Partial<Pick<Exercise, 'name' | 'muscleGroup' | 'equipment' | 'perHand' | 'weightStepKg' | 'note'>>,
): Promise<Exercise> {
  const newName = patch.name === undefined ? undefined : normalizeName(patch.name);
  return transact(db, async (tx) => {
    const current = await getExercise(tx, id);
    const name = newName ?? current.name;
    const clash = await tx.getFirstAsync<ExerciseRow>('SELECT * FROM exercises WHERE name_key = ? AND id != ?', [
      nameKey(name),
      id,
    ]);
    if (clash) throw new DuplicateNameError('exercise', clash.name);
    const note = patch.note === undefined ? current.note : patch.note?.trim() || null;
    await tx.runAsync(
      `UPDATE exercises
          SET name = ?, name_key = ?, muscle_group = ?, equipment = ?, per_hand = ?, weight_step_kg = ?, note = ?
        WHERE id = ?`,
      [
        name,
        nameKey(name),
        patch.muscleGroup ?? current.muscleGroup,
        patch.equipment ?? current.equipment,
        (patch.perHand ?? current.perHand) ? 1 : 0,
        patch.weightStepKg === undefined ? current.weightStepKg : patch.weightStepKg,
        note,
        id,
      ],
    );
    return getExercise(tx, id);
  });
}

export async function deleteExercise(db: Db, id: number): Promise<'deleted' | 'archived'> {
  return transact(db, async (tx) => {
    await getExercise(tx, id);
    const used = await tx.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM entries WHERE exercise_id = ?', [id]);
    if (used && used.n > 0) {
      await tx.runAsync('UPDATE exercises SET archived = 1 WHERE id = ?', [id]);
      return 'archived';
    }
    await tx.runAsync('DELETE FROM exercises WHERE id = ?', [id]);
    return 'deleted';
  });
}

/**
 * Fixes name drift ("Leg press" vs "Leg Press Machine"): moves all history of
 * `sourceId` onto `targetId`. If a session logged both, the source's sets are
 * appended after the target's.
 */
export async function mergeExercises(db: Db, sourceId: number, targetId: number): Promise<void> {
  if (sourceId === targetId) return;
  await db.withTransactionAsync(async (tx) => {
    await getExercise(tx, sourceId);
    await getExercise(tx, targetId);
    const collisions = await tx.getAllAsync<{ source_entry: number; target_entry: number }>(
      `SELECT s.id AS source_entry, t.id AS target_entry
         FROM entries s
         JOIN entries t ON t.session_id = s.session_id AND t.exercise_id = ?
        WHERE s.exercise_id = ?`,
      [targetId, sourceId],
    );
    for (const { source_entry, target_entry } of collisions) {
      await appendSets(tx, source_entry, target_entry);
      await tx.runAsync('DELETE FROM entries WHERE id = ?', [source_entry]);
    }
    await tx.runAsync('UPDATE entries SET exercise_id = ? WHERE exercise_id = ?', [targetId, sourceId]);
    // Checklists that had both keep the target's row; the rest move over.
    await tx.runAsync('UPDATE OR IGNORE planned_exercises SET exercise_id = ? WHERE exercise_id = ?', [
      targetId,
      sourceId,
    ]);
    // The old name keeps working in search.
    await tx.runAsync('UPDATE OR IGNORE exercise_aliases SET exercise_id = ? WHERE exercise_id = ?', [
      targetId,
      sourceId,
    ]);
    await tx.runAsync(
      'INSERT OR IGNORE INTO exercise_aliases (exercise_id, alias) SELECT ?, name FROM exercises WHERE id = ?',
      [targetId, sourceId],
    );
    await tx.runAsync('DELETE FROM exercises WHERE id = ?', [sourceId]);
  });
}

/** Moves all sets of one entry to the end of another. Call inside a transaction. */
export async function appendSets(tx: Db, fromEntryId: number, toEntryId: number): Promise<void> {
  const last = await tx.getFirstAsync<{ max: number }>(
    'SELECT COALESCE(MAX(position), 0) AS max FROM sets WHERE entry_id = ?',
    [toEntryId],
  );
  await tx.runAsync('UPDATE sets SET entry_id = ?, position = position + ? WHERE entry_id = ?', [
    toEntryId,
    last?.max ?? 0,
    fromEntryId,
  ]);
}

export interface SearchableExercise extends Exercise {
  aliases: string[];
}

/** Exercises with their aliases, for `searchExercises` / `findSimilar`. */
export async function listSearchableExercises(
  db: Db,
  options: { includeArchived?: boolean } = {},
): Promise<SearchableExercise[]> {
  const exercises = await listExercises(db, options);
  const rows = await db.getAllAsync<{ exercise_id: number; alias: string }>(
    'SELECT exercise_id, alias FROM exercise_aliases ORDER BY alias',
    [],
  );
  const aliases = new Map<number, string[]>();
  for (const row of rows) aliases.set(row.exercise_id, [...(aliases.get(row.exercise_id) ?? []), row.alias]);
  return exercises.map((exercise) => ({ ...exercise, aliases: aliases.get(exercise.id) ?? [] }));
}
