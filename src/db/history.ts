import { compareEntries, type EntryComparison } from '../domain/compare';
import { monthRange } from '../domain/dates';
import type { LocalDate, Scope, SetData } from '../domain/types';
import { loadSets } from './sessions';
import type { Db, SqlValue } from './types';

/**
 * "Before" this point in time. Sessions on an earlier date always count;
 * sessions on the same date count only if they were created before `sessionId`.
 * Omit `sessionId` when the session does not exist yet.
 */
export interface Anchor {
  date: LocalDate;
  sessionId?: number;
}

export interface PastEntry {
  sessionId: number;
  date: LocalDate;
  dayLabelId: number;
  dayLabelName: string;
  workoutTypeId: number | null;
  workoutTypeName: string | null;
  sets: SetData[];
}

interface PastEntryRow {
  entry_id: number;
  session_id: number;
  date: string;
  day_label_id: number;
  day_label_name: string;
  workout_type_id: number | null;
  workout_type_name: string | null;
}

const PAST_ENTRY_SELECT = `
  SELECT e.id AS entry_id, s.id AS session_id, s.date,
         s.day_label_id, d.name AS day_label_name,
         s.workout_type_id, t.name AS workout_type_name
    FROM entries e
    JOIN sessions s ON s.id = e.session_id
    JOIN day_labels d ON d.id = s.day_label_id
    LEFT JOIN workout_types t ON t.id = s.workout_type_id`;

const BEFORE_ANCHOR = '(s.date < ? OR (s.date = ? AND s.id < ?))';
const HAS_SETS = 'EXISTS (SELECT 1 FROM sets WHERE sets.entry_id = e.id)';

function anchorParams(anchor: Anchor): SqlValue[] {
  return [anchor.date, anchor.date, anchor.sessionId ?? Number.MAX_SAFE_INTEGER];
}

async function withSets(db: Db, rows: PastEntryRow[]): Promise<PastEntry[]> {
  const sets = await loadSets(
    db,
    rows.map((row) => row.entry_id),
  );
  return rows.map((row) => ({
    sessionId: row.session_id,
    date: row.date,
    dayLabelId: row.day_label_id,
    dayLabelName: row.day_label_name,
    workoutTypeId: row.workout_type_id,
    workoutTypeName: row.workout_type_name,
    sets: sets.get(row.entry_id) ?? [],
  }));
}

/**
 * "Last time" for an exercise: the most recent earlier session with the same
 * day label + workout type that has saved sets for it. Used for both the prefill
 * and the comparison, so they always agree.
 */
export async function findLastTime(
  db: Db,
  exerciseId: number,
  scope: Scope,
  anchor: Anchor,
): Promise<PastEntry | null> {
  const rows = await db.getAllAsync<PastEntryRow>(
    `${PAST_ENTRY_SELECT}
      WHERE e.exercise_id = ? AND s.day_label_id = ? AND s.workout_type_id IS ?
        AND ${BEFORE_ANCHOR} AND ${HAS_SETS}
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [exerciseId, scope.dayLabelId, scope.workoutTypeId, ...anchorParams(anchor)],
  );
  return (await withSets(db, rows))[0] ?? null;
}

/**
 * For the first session of a day label + type: the most recent earlier entry of
 * the same day label with a different (or no) type. Shown greyed out as a
 * reference only, never compared.
 */
export async function findOtherTypeReference(
  db: Db,
  exerciseId: number,
  scope: Scope,
  anchor: Anchor,
): Promise<PastEntry | null> {
  const rows = await db.getAllAsync<PastEntryRow>(
    `${PAST_ENTRY_SELECT}
      WHERE e.exercise_id = ? AND s.day_label_id = ? AND s.workout_type_id IS NOT ?
        AND ${BEFORE_ANCHOR} AND ${HAS_SETS}
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [exerciseId, scope.dayLabelId, scope.workoutTypeId, ...anchorParams(anchor)],
  );
  return (await withSets(db, rows))[0] ?? null;
}

export type ExerciseLookup =
  | { kind: 'compared'; lastTime: PastEntry; comparison: EntryComparison | null }
  | { kind: 'reference'; reference: PastEntry }
  | { kind: 'none' };

/**
 * Everything the entry sheet needs for one exercise. Pass `todaySets = []` before
 * anything is confirmed: you still get `lastTime` for the prefill, with no verdict.
 */
export async function lookupExercise(
  db: Db,
  exerciseId: number,
  scope: Scope,
  anchor: Anchor,
  todaySets: readonly SetData[],
): Promise<ExerciseLookup> {
  const lastTime = await findLastTime(db, exerciseId, scope, anchor);
  if (lastTime) {
    return { kind: 'compared', lastTime, comparison: compareEntries(lastTime.sets, todaySets) };
  }
  const reference = await findOtherTypeReference(db, exerciseId, scope, anchor);
  return reference ? { kind: 'reference', reference } : { kind: 'none' };
}

export interface TemplateSession {
  sessionId: number;
  date: LocalDate;
  exercises: { exerciseId: number; exerciseName: string }[];
}

/** "Load last Leg Day · Strength": exercises of the latest earlier session in scope, in order. */
export async function findTemplateSession(db: Db, scope: Scope, anchor: Anchor): Promise<TemplateSession | null> {
  const session = await db.getFirstAsync<{ id: number; date: string }>(
    `SELECT s.id, s.date FROM sessions s
      WHERE s.day_label_id = ? AND s.workout_type_id IS ? AND ${BEFORE_ANCHOR}
        AND EXISTS (SELECT 1 FROM entries e WHERE e.session_id = s.id AND ${HAS_SETS})
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [scope.dayLabelId, scope.workoutTypeId, ...anchorParams(anchor)],
  );
  if (!session) return null;
  const exercises = await db.getAllAsync<{ exercise_id: number; exercise_name: string }>(
    `SELECT e.exercise_id, x.name AS exercise_name
       FROM entries e JOIN exercises x ON x.id = e.exercise_id
      WHERE e.session_id = ? AND ${HAS_SETS}
      ORDER BY e.position, e.id`,
    [session.id],
  );
  return {
    sessionId: session.id,
    date: session.date,
    exercises: exercises.map((row) => ({ exerciseId: row.exercise_id, exerciseName: row.exercise_name })),
  };
}

/** Exercise picker's top section: exercises from the last session in scope. */
export async function recentExerciseIds(db: Db, scope: Scope, anchor: Anchor): Promise<number[]> {
  const template = await findTemplateSession(db, scope, anchor);
  return template ? template.exercises.map((exercise) => exercise.exerciseId) : [];
}

/**
 * Past entries of one exercise, newest first. `workoutTypeId`: a type id, `null`
 * for untyped sessions only, or `'all'`.
 */
export async function getExerciseHistory(
  db: Db,
  exerciseId: number,
  options: { workoutTypeId?: number | null | 'all'; dayLabelId?: number | 'all'; limit?: number } = {},
): Promise<PastEntry[]> {
  const where = ['e.exercise_id = ?', HAS_SETS];
  const params: SqlValue[] = [exerciseId];
  // `null` means "untyped only", so `??` would be wrong here.
  const typeFilter = options.workoutTypeId === undefined ? 'all' : options.workoutTypeId;
  if (typeFilter !== 'all') {
    where.push('s.workout_type_id IS ?');
    params.push(typeFilter);
  }
  const labelFilter = options.dayLabelId ?? 'all';
  if (labelFilter !== 'all') {
    where.push('s.day_label_id = ?');
    params.push(labelFilter);
  }
  params.push(options.limit ?? -1);
  const rows = await db.getAllAsync<PastEntryRow>(
    `${PAST_ENTRY_SELECT}
      WHERE ${where.join(' AND ')}
      ORDER BY s.date DESC, s.id DESC
      LIMIT ?`,
    params,
  );
  return withSets(db, rows);
}

export interface CalendarSession {
  sessionId: number;
  date: LocalDate;
  dayLabelId: number;
  dayLabelName: string;
  dayLabelColor: string;
  workoutTypeName: string | null;
  exerciseCount: number;
}

/** Sessions in a month (`month` 1–12) for the calendar dots. */
export async function getCalendarMonth(db: Db, year: number, month: number): Promise<CalendarSession[]> {
  const { from, to } = monthRange(year, month);
  const rows = await db.getAllAsync<{
    id: number;
    date: string;
    day_label_id: number;
    day_label_name: string;
    day_label_color: string;
    workout_type_name: string | null;
    exercise_count: number;
  }>(
    `SELECT s.id, s.date, s.day_label_id, d.name AS day_label_name, d.color AS day_label_color,
            t.name AS workout_type_name,
            (SELECT COUNT(*) FROM entries e WHERE e.session_id = s.id) AS exercise_count
       FROM sessions s
       JOIN day_labels d ON d.id = s.day_label_id
       LEFT JOIN workout_types t ON t.id = s.workout_type_id
      WHERE s.date BETWEEN ? AND ?
      ORDER BY s.date, s.id`,
    [from, to],
  );
  return rows.map((row) => ({
    sessionId: row.id,
    date: row.date,
    dayLabelId: row.day_label_id,
    dayLabelName: row.day_label_name,
    dayLabelColor: row.day_label_color,
    workoutTypeName: row.workout_type_name,
    exerciseCount: row.exercise_count,
  }));
}
