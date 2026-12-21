import { isLocalDate } from '../domain/dates';
import { normalizeSets } from '../domain/sets';
import type { LocalDate, Session, SetData } from '../domain/types';
import { appendSets } from './catalog';
import { NotFoundError } from './errors';
import { transact } from './serialized';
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

/** Everything needed to undo `deleteEntry`. */
export interface EntrySnapshot {
  entryId: number;
  sessionId: number;
  exerciseId: number;
  position: number;
  sets: SetData[];
}

/** Everything needed to undo `deleteSession`, including its "Load last" checklist. */
export interface SessionSnapshot {
  session: Session & { createdAt: string; updatedAt: string };
  entries: Omit<EntrySnapshot, 'sessionId'>[];
  plan: { exerciseId: number; position: number; skipped: boolean; createdAt: string }[];
}

interface SessionRow {
  id: number;
  date: string;
  day_label_id: number;
  workout_type_id: number | null;
  created_at: string;
  updated_at: string;
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** Marks the session as active now (used by "Still training?" and the checklist cleanup). */
export async function touchSession(db: Db, sessionId: number): Promise<void> {
  await db.runAsync(`UPDATE sessions SET updated_at = ${NOW} WHERE id = ?`, [sessionId]);
}

function assertDate(date: string): asserts date is LocalDate {
  if (!isLocalDate(date)) throw new Error(`Invalid date "${date}", expected YYYY-MM-DD.`);
}

export async function createSession(db: Db, input: Omit<Session, 'id'>): Promise<Session> {
  assertDate(input.date);
  const result = await db.runAsync('INSERT INTO sessions (date, day_label_id, workout_type_id) VALUES (?, ?, ?)', [
    input.date,
    input.dayLabelId,
    input.workoutTypeId,
  ]);
  return { id: result.lastInsertRowId, ...input };
}

export async function updateSession(db: Db, id: number, patch: Partial<Omit<Session, 'id'>>): Promise<Session> {
  return transact(db, async (tx) => {
    const row = await getSessionRow(tx, id);
    const next: Session = {
      id,
      date: patch.date ?? row.date,
      dayLabelId: patch.dayLabelId ?? row.day_label_id,
      workoutTypeId: patch.workoutTypeId === undefined ? row.workout_type_id : patch.workoutTypeId,
    };
    assertDate(next.date);
    await tx.runAsync(
      `UPDATE sessions SET date = ?, day_label_id = ?, workout_type_id = ?, updated_at = ${NOW} WHERE id = ?`,
      [next.date, next.dayLabelId, next.workoutTypeId, id],
    );
    return next;
  });
}

/** One consistent read of a session with its entries and sets. */
export async function getSession(db: Db, id: number): Promise<SessionDetail> {
  return transact(db, async (tx) => {
    const row = await tx.getFirstAsync<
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

    const entryRows = await tx.getAllAsync<{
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
      tx,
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
  });
}

export async function listSessionsOnDate(db: Db, date: LocalDate): Promise<SessionDetail[]> {
  const rows = await db.getAllAsync<{ id: number }>('SELECT id FROM sessions WHERE date = ? ORDER BY id', [date]);
  const sessions: SessionDetail[] = [];
  for (const row of rows) sessions.push(await getSession(db, row.id));
  return sessions;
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
  return transact(db, async (tx) => {
    await getSessionRow(tx, sessionId);
    const existing = await tx.getFirstAsync<{ id: number }>(
      'SELECT id FROM entries WHERE session_id = ? AND exercise_id = ?',
      [sessionId, exerciseId],
    );
    let entryId: number;
    if (existing) {
      entryId = existing.id;
      await tx.runAsync('DELETE FROM sets WHERE entry_id = ?', [entryId]);
    } else {
      const next = await tx.getFirstAsync<{ position: number }>(
        'SELECT COALESCE(MAX(position) + 1, 0) AS position FROM entries WHERE session_id = ?',
        [sessionId],
      );
      const result = await tx.runAsync('INSERT INTO entries (session_id, exercise_id, position) VALUES (?, ?, ?)', [
        sessionId,
        exerciseId,
        next?.position ?? 0,
      ]);
      entryId = result.lastInsertRowId;
    }
    await insertSets(tx, entryId, normalized);
    await touchSession(tx, sessionId);
    return entryId;
  });
}

export async function deleteEntry(db: Db, entryId: number): Promise<EntrySnapshot> {
  return transact(db, async (tx) => {
    const entry = await getEntryRow(tx, entryId);
    const sets = (await loadSets(tx, [entryId])).get(entryId) ?? [];
    await tx.runAsync('DELETE FROM entries WHERE id = ?', [entryId]);
    await touchSession(tx, entry.session_id);
    return { entryId, sessionId: entry.session_id, exerciseId: entry.exercise_id, position: entry.position, sets };
  });
}

/**
 * Undo for `deleteEntry`: the entry comes back with its id and place. If the
 * same exercise was logged in that session again in the meantime, the deleted
 * sets are appended to it instead. Returns the id of the entry that holds them.
 */
export async function restoreEntry(db: Db, snapshot: EntrySnapshot): Promise<number> {
  return transact(db, async (tx) => {
    await getSessionRow(tx, snapshot.sessionId);
    const existing = await tx.getFirstAsync<{ id: number }>(
      'SELECT id FROM entries WHERE session_id = ? AND exercise_id = ?',
      [snapshot.sessionId, snapshot.exerciseId],
    );
    let entryId: number;
    if (existing) {
      entryId = existing.id;
      const last = await tx.getFirstAsync<{ max: number }>(
        'SELECT COALESCE(MAX(position), 0) AS max FROM sets WHERE entry_id = ?',
        [entryId],
      );
      await insertSets(tx, entryId, snapshot.sets, last?.max ?? 0);
    } else {
      entryId = snapshot.entryId;
      await tx.runAsync('INSERT INTO entries (id, session_id, exercise_id, position) VALUES (?, ?, ?, ?)', [
        snapshot.entryId,
        snapshot.sessionId,
        snapshot.exerciseId,
        snapshot.position,
      ]);
      await insertSets(tx, entryId, snapshot.sets);
    }
    await touchSession(tx, snapshot.sessionId);
    return entryId;
  });
}

/**
 * "Move entry to…": fixes an entry logged under the wrong exercise. If the
 * session already has the target exercise, the sets are appended to it.
 * Returns the id of the entry that now holds the sets.
 */
export async function moveEntry(db: Db, entryId: number, targetExerciseId: number): Promise<number> {
  return transact(db, async (tx) => {
    const entry = await getEntryRow(tx, entryId);
    if (entry.exercise_id === targetExerciseId) return entryId;
    const target = await tx.getFirstAsync<{ id: number }>(
      'SELECT id FROM entries WHERE session_id = ? AND exercise_id = ?',
      [entry.session_id, targetExerciseId],
    );
    let resultId = entryId;
    if (target) {
      await appendSets(tx, entryId, target.id);
      await tx.runAsync('DELETE FROM entries WHERE id = ?', [entryId]);
      resultId = target.id;
    } else {
      await tx.runAsync('UPDATE entries SET exercise_id = ? WHERE id = ?', [targetExerciseId, entryId]);
    }
    await touchSession(tx, entry.session_id);
    return resultId;
  });
}

export async function deleteSession(db: Db, id: number): Promise<SessionSnapshot> {
  return transact(db, async (tx) => {
    const row = await getSessionRow(tx, id);
    const detail = await getSession(tx, id);
    const plan = await tx.getAllAsync<{ exercise_id: number; position: number; skipped: number; created_at: string }>(
      'SELECT exercise_id, position, skipped, created_at FROM planned_exercises WHERE session_id = ?',
      [id],
    );
    await tx.runAsync('DELETE FROM sessions WHERE id = ?', [id]);
    return {
      session: {
        id,
        date: row.date,
        dayLabelId: row.day_label_id,
        workoutTypeId: row.workout_type_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      entries: detail.entries.map((entry) => ({
        entryId: entry.id,
        exerciseId: entry.exerciseId,
        position: entry.position,
        sets: entry.sets,
      })),
      plan: plan.map((item) => ({
        exerciseId: item.exercise_id,
        position: item.position,
        skipped: !!item.skipped,
        createdAt: item.created_at,
      })),
    };
  });
}

/**
 * Undo for `deleteSession`: puts the session back exactly as it was, with the
 * same ids (never reused, thanks to AUTOINCREMENT) so same-day ordering and
 * "last time" lookups do not change. Returns the session id.
 */
export async function restoreSession(db: Db, snapshot: SessionSnapshot): Promise<number> {
  const { session } = snapshot;
  await db.withTransactionAsync(async (tx) => {
    await tx.runAsync(
      `INSERT INTO sessions (id, date, day_label_id, workout_type_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [session.id, session.date, session.dayLabelId, session.workoutTypeId, session.createdAt, session.updatedAt],
    );
    for (const entry of snapshot.entries) {
      await tx.runAsync('INSERT INTO entries (id, session_id, exercise_id, position) VALUES (?, ?, ?, ?)', [
        entry.entryId,
        session.id,
        entry.exerciseId,
        entry.position,
      ]);
      await insertSets(tx, entry.entryId, entry.sets);
    }
    for (const item of snapshot.plan) {
      await tx.runAsync(
        'INSERT INTO planned_exercises (session_id, exercise_id, position, skipped, created_at) VALUES (?, ?, ?, ?, ?)',
        [session.id, item.exerciseId, item.position, item.skipped ? 1 : 0, item.createdAt],
      );
    }
  });
  return session.id;
}

async function getSessionRow(db: Db, id: number): Promise<SessionRow> {
  const row = await db.getFirstAsync<SessionRow>('SELECT * FROM sessions WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('session', id);
  return row;
}

async function getEntryRow(db: Db, id: number): Promise<{ session_id: number; exercise_id: number; position: number }> {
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

/** Inserts sets numbered from `after + 1`. */
async function insertSets(db: Db, entryId: number, sets: readonly SetData[], after = 0): Promise<void> {
  for (const [i, set] of sets.entries()) {
    await db.runAsync('INSERT INTO sets (entry_id, position, weight_kg, reps) VALUES (?, ?, ?, ?)', [
      entryId,
      after + i + 1,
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
