import { compareEntries, E1RM_MAX_REPS, epley1RM, setVolume, topSet, type EntryComparison } from '../domain/compare';
import { monthRange } from '../domain/dates';
import type { LocalDate, Scope, SetData } from '../domain/types';
import { getSession, loadSets, type SessionEntry } from './sessions';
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
  entryId: number;
  sessionId: number;
  date: LocalDate;
  exerciseId: number;
  exerciseName: string;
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
  exercise_id: number;
  exercise_name: string;
  day_label_id: number;
  day_label_name: string;
  workout_type_id: number | null;
  workout_type_name: string | null;
}

const PAST_ENTRY_SELECT = `
  SELECT e.id AS entry_id, s.id AS session_id, s.date,
         e.exercise_id, x.name AS exercise_name,
         s.day_label_id, d.name AS day_label_name,
         s.workout_type_id, t.name AS workout_type_name
    FROM entries e
    JOIN exercises x ON x.id = e.exercise_id
    JOIN sessions s ON s.id = e.session_id
    JOIN day_labels d ON d.id = s.day_label_id
    LEFT JOIN workout_types t ON t.id = s.workout_type_id`;

const BEFORE_ANCHOR = '(s.date < ? OR (s.date = ? AND s.id < ?))';
const AFTER_ANCHOR = '(s.date > ? OR (s.date = ? AND s.id > ?))';
const HAS_SETS = 'EXISTS (SELECT 1 FROM sets WHERE sets.entry_id = e.id)';
const HAS_SAVED_ENTRY = `EXISTS (SELECT 1 FROM entries e WHERE e.session_id = s.id AND ${HAS_SETS})`;

/** Parameters for BEFORE_ANCHOR / AFTER_ANCHOR. A session that does not exist yet comes after all same-day ones. */
function anchorParams(anchor: Anchor): SqlValue[] {
  return [anchor.date, anchor.date, anchor.sessionId ?? Number.MAX_SAFE_INTEGER];
}

async function withSets(db: Db, rows: PastEntryRow[]): Promise<PastEntry[]> {
  const sets = await loadSets(
    db,
    rows.map((row) => row.entry_id),
  );
  return rows.map((row) => ({
    entryId: row.entry_id,
    sessionId: row.session_id,
    date: row.date,
    exerciseId: row.exercise_id,
    exerciseName: row.exercise_name,
    dayLabelId: row.day_label_id,
    dayLabelName: row.day_label_name,
    workoutTypeId: row.workout_type_id,
    workoutTypeName: row.workout_type_name,
    sets: sets.get(row.entry_id) ?? [],
  }));
}

/** Full details of specific entries, keyed by entry id. */
export async function loadPastEntries(db: Db, entryIds: readonly number[]): Promise<Map<number, PastEntry>> {
  const rows: PastEntryRow[] = [];
  for (let i = 0; i < entryIds.length; i += 500) {
    const chunk = entryIds.slice(i, i + 500);
    rows.push(
      ...(await db.getAllAsync<PastEntryRow>(
        `${PAST_ENTRY_SELECT} WHERE e.id IN (${chunk.map(() => '?').join(', ')})`,
        [...chunk],
      )),
    );
  }
  return new Map((await withSets(db, rows)).map((entry) => [entry.entryId, entry]));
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

/**
 * After saving a past date: the next later session in scope that has this
 * exercise. Its "last time" is now the session just saved, so the UI can say
 * "Your Mon, Dec 14 Leg Day · Strength now compares with this workout".
 */
export async function findAffectedLaterSession(
  db: Db,
  exerciseId: number,
  scope: Scope,
  anchor: Anchor,
): Promise<{ sessionId: number; date: LocalDate } | null> {
  const row = await db.getFirstAsync<{ session_id: number; date: string }>(
    `SELECT s.id AS session_id, s.date
       FROM entries e JOIN sessions s ON s.id = e.session_id
      WHERE e.exercise_id = ? AND s.day_label_id = ? AND s.workout_type_id IS ?
        AND ${AFTER_ANCHOR} AND ${HAS_SETS}
      ORDER BY s.date, s.id
      LIMIT 1`,
    [exerciseId, scope.dayLabelId, scope.workoutTypeId, ...anchorParams(anchor)],
  );
  return row ? { sessionId: row.session_id, date: row.date } : null;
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

export interface SessionComparison {
  /** "vs Mon, Dec 14": the previous session in scope, if any. */
  previousDate: LocalDate | null;
  entries: { entry: SessionEntry; lookup: ExerciseLookup }[];
  /** "↑ 2 up · = 1 same · ↓ 0 down"; `baseline` counts entries with nothing to compare with. */
  counts: { up: number; same: number; down: number; baseline: number };
}

/** Verdicts for every saved exercise of a session. Computed on read, never stored. */
export async function compareSession(db: Db, sessionId: number): Promise<SessionComparison> {
  const session = await getSession(db, sessionId);
  const scope = { dayLabelId: session.dayLabelId, workoutTypeId: session.workoutTypeId };
  const anchor = { date: session.date, sessionId };
  const previous = await findTemplateSession(db, scope, anchor);
  const counts = { up: 0, same: 0, down: 0, baseline: 0 };
  const entries: SessionComparison['entries'] = [];
  for (const entry of session.entries) {
    const lookup = await lookupExercise(db, entry.exerciseId, scope, anchor, entry.sets);
    if (lookup.kind === 'compared' && lookup.comparison) counts[lookup.comparison.top.direction] += 1;
    else counts.baseline += 1;
    entries.push({ entry, lookup });
  }
  return { previousDate: previous?.date ?? null, entries, counts };
}

export interface TemplateSession {
  sessionId: number;
  date: LocalDate;
  workoutTypeId: number | null;
  workoutTypeName: string | null;
  exercises: { exerciseId: number; exerciseName: string }[];
}

async function loadTemplate(
  db: Db,
  session: { id: number; date: string; workout_type_id: number | null; workout_type_name: string | null } | null,
): Promise<TemplateSession | null> {
  if (!session) return null;
  const exercises = await db.getAllAsync<{ exercise_id: number; exercise_name: string }>(
    `SELECT e.exercise_id, x.name AS exercise_name
       FROM entries e JOIN exercises x ON x.id = e.exercise_id
      WHERE e.session_id = ? AND ${HAS_SETS} AND x.archived = 0
      ORDER BY e.position, e.id`,
    [session.id],
  );
  return {
    sessionId: session.id,
    date: session.date,
    workoutTypeId: session.workout_type_id,
    workoutTypeName: session.workout_type_name,
    exercises: exercises.map((row) => ({ exerciseId: row.exercise_id, exerciseName: row.exercise_name })),
  };
}

const TEMPLATE_SELECT = `
  SELECT s.id, s.date, s.workout_type_id, t.name AS workout_type_name
    FROM sessions s LEFT JOIN workout_types t ON t.id = s.workout_type_id`;

/**
 * "Load last Leg Day · Strength": exercises of the latest earlier session in
 * scope, in order, leaving out exercises hidden from the picker.
 */
export async function findTemplateSession(db: Db, scope: Scope, anchor: Anchor): Promise<TemplateSession | null> {
  const session = await db.getFirstAsync<{
    id: number;
    date: string;
    workout_type_id: number | null;
    workout_type_name: string | null;
  }>(
    `${TEMPLATE_SELECT}
      WHERE s.day_label_id = ? AND s.workout_type_id IS ? AND ${BEFORE_ANCHOR} AND ${HAS_SAVED_ENTRY}
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [scope.dayLabelId, scope.workoutTypeId, ...anchorParams(anchor)],
  );
  return loadTemplate(db, session);
}

/**
 * For a new day label + type with no history: "Copy exercise list from Leg Day
 * · Strength (Dec 14)" — the latest earlier session of the label, any type.
 */
export async function findLabelTemplate(db: Db, dayLabelId: number, anchor: Anchor): Promise<TemplateSession | null> {
  const session = await db.getFirstAsync<{
    id: number;
    date: string;
    workout_type_id: number | null;
    workout_type_name: string | null;
  }>(
    `${TEMPLATE_SELECT}
      WHERE s.day_label_id = ? AND ${BEFORE_ANCHOR} AND ${HAS_SAVED_ENTRY}
      ORDER BY s.date DESC, s.id DESC
      LIMIT 1`,
    [dayLabelId, ...anchorParams(anchor)],
  );
  return loadTemplate(db, session);
}

/** Exercise picker's top section: exercises from the last session in scope. */
export async function recentExerciseIds(db: Db, scope: Scope, anchor: Anchor): Promise<number[]> {
  const template = await findTemplateSession(db, scope, anchor);
  return template ? template.exercises.map((exercise) => exercise.exerciseId) : [];
}

/**
 * Picker section "EARLIER IN LEG DAY · STRENGTH": exercises done in scope since
 * `sinceDate` that are not in `excludeExerciseIds` (the last session's list)
 * and not hidden, newest entry of each.
 */
export async function findEarlierInScope(
  db: Db,
  scope: Scope,
  anchor: Anchor,
  sinceDate: LocalDate,
  excludeExerciseIds: readonly number[],
): Promise<PastEntry[]> {
  const rows = await db.getAllAsync<PastEntryRow>(
    `${PAST_ENTRY_SELECT}
      WHERE s.day_label_id = ? AND s.workout_type_id IS ? AND s.date >= ? AND x.archived = 0
        AND ${BEFORE_ANCHOR} AND ${HAS_SETS}
      ORDER BY s.date DESC, s.id DESC`,
    [scope.dayLabelId, scope.workoutTypeId, sinceDate, ...anchorParams(anchor)],
  );
  const excluded = new Set(excludeExerciseIds);
  const newest = new Map<number, PastEntryRow>();
  for (const row of rows) {
    if (!excluded.has(row.exercise_id) && !newest.has(row.exercise_id)) newest.set(row.exercise_id, row);
  }
  return withSets(db, [...newest.values()]);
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

/**
 * Adds each entry's verdict against the previous entry in its own day label +
 * type. Pass the complete history of one exercise, newest first (as
 * `getExerciseHistory` returns it); a filtered or truncated list would compare
 * against the wrong entries.
 */
export function withVerdicts(history: readonly PastEntry[]): { entry: PastEntry; comparison: EntryComparison | null }[] {
  const previousInScope = new Map<string, PastEntry>();
  const result: { entry: PastEntry; comparison: EntryComparison | null }[] = [];
  for (const entry of [...history].reverse()) {
    const key = `${entry.dayLabelId}:${entry.workoutTypeId ?? 'none'}`;
    const previous = previousInScope.get(key);
    result.push({ entry, comparison: previous ? compareEntries(previous.sets, entry.sets) : null });
    previousInScope.set(key, entry);
  }
  return result.reverse();
}

/**
 * History rows with verdicts, newest first. Use this instead of
 * `getExerciseHistory({ limit })` + `withVerdicts`: the limit is applied after
 * comparing, so the oldest visible row still gets its verdict.
 */
export async function getExerciseHistoryWithVerdicts(
  db: Db,
  exerciseId: number,
  options: { workoutTypeId?: number | null | 'all'; dayLabelId?: number | 'all'; limit?: number } = {},
): Promise<{ entry: PastEntry; comparison: EntryComparison | null }[]> {
  const rows = withVerdicts(
    await getExerciseHistory(db, exerciseId, { workoutTypeId: options.workoutTypeId, dayLabelId: options.dayLabelId }),
  );
  return options.limit === undefined ? rows : rows.slice(0, options.limit);
}

/**
 * "Best (Hypertrophy): 90 × 6 · Thu, Dec 10 · est. 1RM 108 kg". Ranked like the
 * comparison engine: by Epley estimate among sets of up to 12 reps (by volume
 * if every set is above 12); ties go to more reps, then more weight, so
 * bodyweight sets (0 kg) rank by reps.
 */
export function personalBest(history: readonly PastEntry[]): { entry: PastEntry; set: SetData; e1rm: number } | null {
  const all = history.flatMap((entry) => entry.sets.map((set) => ({ entry, set })));
  const capped = all.filter((candidate) => candidate.set.reps <= E1RM_MAX_REPS);
  const pool = capped.length > 0 ? capped : all;
  const score = capped.length > 0 ? epley1RM : setVolume;
  let best: (typeof all)[number] | null = null;
  for (const candidate of pool) {
    if (!best) {
      best = candidate;
      continue;
    }
    const difference = score(candidate.set) - score(best.set);
    if (
      difference > 1e-9 ||
      (Math.abs(difference) <= 1e-9 &&
        (candidate.set.reps > best.set.reps ||
          (candidate.set.reps === best.set.reps && candidate.set.weightKg > best.set.weightKg)))
    ) {
      best = candidate;
    }
  }
  return best ? { ...best, e1rm: epley1RM(best.set) } : null;
}

/** Top set of each entry, oldest first, for the history chart. */
export function chartPoints(history: readonly PastEntry[]): { date: LocalDate; set: SetData; e1rm: number; volume: number }[] {
  return [...history].reverse().flatMap((entry) => {
    const set = topSet(entry.sets);
    if (!set) return [];
    return [{ date: entry.date, set, e1rm: epley1RM(set), volume: entry.sets.reduce((sum, s) => sum + s.weightKg * s.reps, 0) }];
  });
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

/** Sessions with at least one saved exercise in a month (`month` 1–12), for the calendar. */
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
      WHERE s.date BETWEEN ? AND ? AND ${HAS_SAVED_ENTRY}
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
