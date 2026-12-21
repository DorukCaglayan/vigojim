import { isLocalDate } from '../domain/dates';
import { normalizeSets } from '../domain/sets';
import type { LocalDate, Session, SetData } from '../domain/types';
import { NotFoundError } from './errors';
import type { Db } from './types';

export interface SessionEntry {
  id: number;
  exerciseId: number;
  exerciseName: string;
  perHand: boolean;
  position: number;
  sets: SetData[];
}

export interface SessionDetail extends Session {
  dayLabelName: string;
  dayLabelColor: string;
  workoutTypeName: string | null;
  entries: SessionEntry[];
}

/** Everything needed to undo a delete. */
export interface EntrySnapshot {
  sessionId: number;
  exerciseId: number;
  position: number;
  sets: SetData[];
}

export interface SessionSnapshot {
  session: Omit<Session, 'id'>;
  entries: Omit<EntrySnapshot, 'sessionId'>[];
}

interface SessionRow {
  id: number;
  date: string;
  day_label_id: number;
  workout_type_id: number | null;
  updated_at: string;
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

async function touchSession(db: Db, sessionId: number): Promise<void> {
  await db.runAsync(`UPDATE sessions SET updated_at = ${NOW} WHERE id = ?`, [sessionId]);
}

function assertDate(date: string): asserts date is LocalDate {
  if (!isLocalDate(date)) throw new Error(`Invalid date "${date}", expected YYYY-MM-DD.`);
}

export async function createSession(db: Db, input: Omit<Session, 'id'>): Promise<Session> {
  assertDate(input.date);
  const result = await db.runAsync(
    'INSERT INTO sessions (date, day_label_id, workout_type_id) VALUES (?, ?, ?)',
    [input.date, input.dayLabelId, input.workoutTypeId],
  );
  return { id: result.lastInsertRowId, ...input };
}

export async function updateSession(
  db: Db,
  id: number,
  patch: Partial<Omit<Session, 'id'>>,
): Promise<Session> {
  const row = await getSessionRow(db, id);
  const next: Session = {
    id,
    date: patch.date ?? row.date,
    dayLabelId: patch.dayLabelId ?? row.day_label_id,
    workoutTypeId: patch.workoutTypeId === undefined ? row.workout_type_id : patch.workoutTypeId,
  };
  assertDate(next.date);
  await db.runAsync(
    `UPDATE sessions SET date = ?, day_label_id = ?, workout_type_id = ?, updated_at = ${NOW} WHERE id = ?`,
    [next.date, next.dayLabelId, next.workoutTypeId, id],
  );
  return next;
}

export async function getSession(db: Db, id: number): Promise<SessionDetail> {
  const row = await db.getFirstAsync<
    SessionRow & { day_label_name: string; day_label_color: string; workout_type_name: string | null }
  >(
    `SELECT s.*, d.name AS day_label_name, d.color AS day_label_color, t.name AS workout_type_name
       FROM sessions s
       JOIN day_labels d ON d.id = s.day_label_id
       LEFT JOIN workout_types t ON t.id = s.workout_type_id
      WHERE s.id = ?`,
    [id],
  );
  if (!row) throw new NotFoundError('session', id);

  const entryRows = await db.getAllAsync<{
    id: number;
    exercise_id: number;
    exercise_name: string;
    per_hand: number;
    position: number;
  }>(
    `SELECT e.id, e.exercise_id, x.name AS exercise_name, x.per_hand, e.position
       FROM entries e
       JOIN exercises x ON x.id = e.exercise_id
      WHERE e.session_id = ?
      ORDER BY e.position, e.id`,
    [id],
  );
  const setsByEntry = await loadSets(
    db,
    entryRows.map((entry) => entry.id),
  );

  return {
    id: row.id,
    date: row.date,
    dayLabelId: row.day_label_id,
    workoutTypeId: row.workout_type_id,
    dayLabelName: row.day_label_name,
    dayLabelColor: row.day_label_color,
    workoutTypeName: row.workout_type_name,
    entries: entryRows.map((entry) => ({
      id: entry.id,
      exerciseId: entry.exercise_id,
      exerciseName: entry.exercise_name,
      perHand: !!entry.per_hand,
      position: entry.position,
      sets: setsByEntry.get(entry.id) ?? [],
    })),
  };
}

export async function listSessionsOnDate(db: Db, date: LocalDate): Promise<SessionDetail[]> {
  const rows = await db.getAllAsync<{ id: number }>('SELECT id FROM sessions WHERE date = ? ORDER BY id', [date]);
  return Promise.all(rows.map((row) => getSession(db, row.id)));
}

/**
 * Saves the confirmed sets of one exercise in a session, replacing any sets
 * saved before. Prefilled values the user has not confirmed must not be passed in.
 */
export async function saveEntry(
  db: Db,
  sessionId: number,
  exerciseId: number,
  sets: readonly SetData[],
): Promise<number> {
  const normalized = normalizeSets(sets);
  await getSessionRow(db, sessionId);
  let entryId = 0;
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM entries WHERE session_id = ? AND exercise_id = ?',
      [sessionId, exerciseId],
    );
    if (existing) {
      entryId = existing.id;
      await db.runAsync('DELETE FROM sets WHERE entry_id = ?', [entryId]);
    } else {
      const next = await db.getFirstAsync<{ position: number }>(
        'SELECT COALESCE(MAX(position) + 1, 0) AS position FROM entries WHERE session_id = ?',
        [sessionId],
      );
      const result = await db.runAsync('INSERT INTO entries (session_id, exercise_id, position) VALUES (?, ?, ?)', [
        sessionId,
        exerciseId,
        next?.position ?? 0,
      ]);
      entryId = result.lastInsertRowId;
    }
    await insertSets(db, entryId, normalized);
    await touchSession(db, sessionId);
  });
  return entryId;
}

export async function deleteEntry(db: Db, entryId: number): Promise<EntrySnapshot> {
  const entry = await getEntryRow(db, entryId);
  const sets = (await loadSets(db, [entryId])).get(entryId) ?? [];
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM entries WHERE id = ?', [entryId]);
    await touchSession(db, entry.session_id);
  });
  return { sessionId: entry.session_id, exerciseId: entry.exercise_id, position: entry.position, sets };
}

/**
 * "Move entry to…": fixes an entry logged under the wrong exercise. If the
 * session already has the target exercise, the sets are appended to it.
 * Returns the id of the entry that now holds the sets.
 */
export async function moveEntry(db: Db, entryId: number, targetExerciseId: number): Promise<number> {
  const entry = await getEntryRow(db, entryId);
  if (entry.exercise_id === targetExerciseId) return entryId;
  let resultId = entryId;
  await db.withTransactionAsync(async () => {
    const target = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM entries WHERE session_id = ? AND exercise_id = ?',
      [entry.session_id, targetExerciseId],
    );
    if (target) {
      const last = await db.getFirstAsync<{ max: number }>(
        'SELECT COALESCE(MAX(position), 0) AS max FROM sets WHERE entry_id = ?',
        [target.id],
      );
      await db.runAsync('UPDATE sets SET entry_id = ?, position = position + ? WHERE entry_id = ?', [
        target.id,
        last?.max ?? 0,
        entryId,
      ]);
      await db.runAsync('DELETE FROM entries WHERE id = ?', [entryId]);
      resultId = target.id;
    } else {
      await db.runAsync('UPDATE entries SET exercise_id = ? WHERE id = ?', [targetExerciseId, entryId]);
    }
    await touchSession(db, entry.session_id);
  });
  return resultId;
}

/** Undo for `deleteEntry`. Returns the new entry id. */
export async function restoreEntry(db: Db, snapshot: EntrySnapshot): Promise<number> {
  let entryId = 0;
  await db.withTransactionAsync(async () => {
    const result = await db.runAsync('INSERT INTO entries (session_id, exercise_id, position) VALUES (?, ?, ?)', [
      snapshot.sessionId,
      snapshot.exerciseId,
      snapshot.position,
    ]);
    entryId = result.lastInsertRowId;
    await insertSets(db, entryId, snapshot.sets);
    await touchSession(db, snapshot.sessionId);
  });
  return entryId;
}

export async function deleteSession(db: Db, id: number): Promise<SessionSnapshot> {
  const detail = await getSession(db, id);
  await db.runAsync('DELETE FROM sessions WHERE id = ?', [id]);
  return {
    session: { date: detail.date, dayLabelId: detail.dayLabelId, workoutTypeId: detail.workoutTypeId },
    entries: detail.entries.map((entry) => ({
      exerciseId: entry.exerciseId,
      position: entry.position,
      sets: entry.sets,
    })),
  };
}

/** Undo for `deleteSession`. Returns the new session id. */
export async function restoreSession(db: Db, snapshot: SessionSnapshot): Promise<number> {
  let sessionId = 0;
  await db.withTransactionAsync(async () => {
    const session = await createSession(db, snapshot.session);
    sessionId = session.id;
    for (const entry of snapshot.entries) {
      const result = await db.runAsync('INSERT INTO entries (session_id, exercise_id, position) VALUES (?, ?, ?)', [
        sessionId,
        entry.exerciseId,
        entry.position,
      ]);
      await insertSets(db, result.lastInsertRowId, entry.sets);
    }
  });
  return sessionId;
}

async function getSessionRow(db: Db, id: number): Promise<SessionRow> {
  const row = await db.getFirstAsync<SessionRow>('SELECT * FROM sessions WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('session', id);
  return row;
}

async function getEntryRow(
  db: Db,
  id: number,
): Promise<{ session_id: number; exercise_id: number; position: number }> {
  const row = await db.getFirstAsync<{ session_id: number; exercise_id: number; position: number }>(
    'SELECT session_id, exercise_id, position FROM entries WHERE id = ?',
    [id],
  );
  if (!row) throw new NotFoundError('entry', id);
  return row;
}

/**
 * The most recently edited session that has something saved, for "Still
 * training? Add to yesterday's…" after midnight.
 */
export async function lastActivity(db: Db): Promise<{ sessionId: number; date: LocalDate; updatedAt: string } | null> {
  const row = await db.getFirstAsync<{ id: number; date: string; updated_at: string }>(
    `SELECT s.id, s.date, s.updated_at FROM sessions s
      WHERE EXISTS (SELECT 1 FROM entries e WHERE e.session_id = s.id)
      ORDER BY s.updated_at DESC, s.id DESC
      LIMIT 1`,
    [],
  );
  return row ? { sessionId: row.id, date: row.date, updatedAt: row.updated_at } : null;
}

async function insertSets(db: Db, entryId: number, sets: readonly SetData[]): Promise<void> {
  for (const [i, set] of sets.entries()) {
    await db.runAsync('INSERT INTO sets (entry_id, position, weight_kg, reps) VALUES (?, ?, ?, ?)', [
      entryId,
      i + 1,
      set.weightKg,
      set.reps,
    ]);
  }
}

/** Keeps `IN (...)` lists under SQLite's bound-parameter limit. */
const IN_CHUNK = 500;

/** Sets of many entries, ordered by set number. */
export async function loadSets(db: Db, entryIds: readonly number[]): Promise<Map<number, SetData[]>> {
  const byEntry = new Map<number, SetData[]>();
  for (let i = 0; i < entryIds.length; i += IN_CHUNK) {
    const chunk = entryIds.slice(i, i + IN_CHUNK);
    const rows = await db.getAllAsync<{ entry_id: number; weight_kg: number; reps: number }>(
      `SELECT entry_id, weight_kg, reps FROM sets
        WHERE entry_id IN (${chunk.map(() => '?').join(', ')})
        ORDER BY entry_id, position`,
      [...chunk],
    );
    for (const row of rows) {
      const sets = byEntry.get(row.entry_id) ?? [];
      sets.push({ weightKg: row.weight_kg, reps: row.reps });
      byEntry.set(row.entry_id, sets);
    }
  }
  return byEntry;
}
