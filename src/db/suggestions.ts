import type { Exercise, LocalDate, Scope } from '../domain/types';
import { listExercises } from './catalog';
import { loadPastEntries, type Anchor, type PastEntry } from './history';
import type { Db } from './types';

const HAS_SAVED_ENTRY = `EXISTS (SELECT 1 FROM entries e JOIN sets st ON st.entry_id = e.id WHERE e.session_id = s.id)`;

export interface ScopeSuggestion extends Scope {
  date: LocalDate;
  dayLabelName: string;
  workoutTypeName: string | null;
}

/**
 * Today's preselected chips: the label + type of the latest earlier workout on
 * the same weekday ("you trained Leg Day · Strength last Monday").
 */
export async function suggestScope(db: Db, date: LocalDate): Promise<ScopeSuggestion | null> {
  const row = await db.getFirstAsync<{
    date: string;
    day_label_id: number;
    day_label_name: string;
    workout_type_id: number | null;
    workout_type_name: string | null;
  }>(
    `SELECT s.date, s.day_label_id, d.name AS day_label_name, s.workout_type_id, t.name AS workout_type_name
       FROM sessions s
       JOIN day_labels d ON d.id = s.day_label_id
       LEFT JOIN workout_types t ON t.id = s.workout_type_id
      WHERE s.date < ? AND strftime('%w', s.date) = strftime('%w', ?)
        AND d.archived = 0 AND (t.id IS NULL OR t.archived = 0) AND ${HAS_SAVED_ENTRY}
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [date, date],
  );
  if (!row) return null;
  return {
    date: row.date,
    dayLabelId: row.day_label_id,
    dayLabelName: row.day_label_name,
    workoutTypeId: row.workout_type_id,
    workoutTypeName: row.workout_type_name,
  };
}

/**
 * Picking a label switches the type to the one last used with it (hidden
 * types are skipped, they have no chip). `undefined` = nothing to switch to,
 * keep the current type.
 */
export async function lastTypeForLabel(db: Db, dayLabelId: number, anchor: Anchor): Promise<number | null | undefined> {
  const row = await db.getFirstAsync<{ workout_type_id: number | null }>(
    `SELECT s.workout_type_id FROM sessions s
       LEFT JOIN workout_types t ON t.id = s.workout_type_id
      WHERE s.day_label_id = ? AND (s.date < ? OR (s.date = ? AND s.id < ?))
        AND (t.id IS NULL OR t.archived = 0) AND ${HAS_SAVED_ENTRY}
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [dayLabelId, anchor.date, anchor.date, anchor.sessionId ?? Number.MAX_SAFE_INTEGER],
  );
  return row ? row.workout_type_id : undefined;
}

/** Exercises tab ("Recent"): every exercise with its newest entry, most recent first; never-logged last. */
export async function listExercisesWithLastEntry(
  db: Db,
  options: { includeArchived?: boolean } = {},
): Promise<{ exercise: Exercise; last: PastEntry | null }[]> {
  const exercises = await listExercises(db, options);
  const rows = await db.getAllAsync<{
    exercise_id: number;
    entry_id: number | null;
  }>(
    `SELECT x.id AS exercise_id,
            (SELECT e.id FROM entries e JOIN sessions s ON s.id = e.session_id
              WHERE e.exercise_id = x.id AND EXISTS (SELECT 1 FROM sets st WHERE st.entry_id = e.id)
              ORDER BY s.date DESC, s.id DESC LIMIT 1) AS entry_id
       FROM exercises x`,
    [],
  );
  const entries = await loadPastEntries(
    db,
    rows.flatMap((row) => (row.entry_id === null ? [] : [row.entry_id])),
  );
  const lastByExercise = new Map(rows.map((row) => [row.exercise_id, row.entry_id === null ? null : entries.get(row.entry_id) ?? null]));
  return exercises
    .map((exercise) => ({ exercise, last: lastByExercise.get(exercise.id) ?? null }))
    .sort((a, b) => {
      if (a.last && b.last) return b.last.date.localeCompare(a.last.date) || b.last.sessionId - a.last.sessionId;
      if (a.last || b.last) return a.last ? -1 : 1;
      return a.exercise.name.localeCompare(b.exercise.name);
    });
}

/** "Leg Day · 19 workouts", "No type · 6": sessions with something saved, per label and per type. */
export async function getTagUsage(
  db: Db,
): Promise<{ dayLabels: Map<number, number>; workoutTypes: Map<number | null, number> }> {
  const labelRows = await db.getAllAsync<{ id: number; n: number }>(
    `SELECT s.day_label_id AS id, COUNT(*) AS n FROM sessions s WHERE ${HAS_SAVED_ENTRY} GROUP BY s.day_label_id`,
    [],
  );
  const typeRows = await db.getAllAsync<{ id: number | null; n: number }>(
    `SELECT s.workout_type_id AS id, COUNT(*) AS n FROM sessions s WHERE ${HAS_SAVED_ENTRY} GROUP BY s.workout_type_id`,
    [],
  );
  return {
    dayLabels: new Map(labelRows.map((row) => [row.id, row.n])),
    workoutTypes: new Map(typeRows.map((row) => [row.id, row.n])),
  };
}
