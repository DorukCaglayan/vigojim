import { transact } from './serialized';
import { touchSession } from './sessions';
import type { Db } from './types';

/** One row of the "TO LOG" checklist. Planned exercises are never saved as entries by themselves. */
export interface PlanItem {
  exerciseId: number;
  exerciseName: string;
  position: number;
  skipped: boolean;
  /** Already has saved sets in this session. */
  logged: boolean;
}

/** A workout with no activity for this long is over; its checklist can go. */
export const PLAN_IDLE_HOURS = 6;

/** Replaces the session's checklist ("Load last Leg Day · Strength"). */
export async function setPlan(db: Db, sessionId: number, exerciseIds: readonly number[]): Promise<void> {
  await db.withTransactionAsync(async (tx) => {
    await tx.runAsync('DELETE FROM planned_exercises WHERE session_id = ?', [sessionId]);
    for (const [position, exerciseId] of [...new Set(exerciseIds)].entries()) {
      await tx.runAsync('INSERT INTO planned_exercises (session_id, exercise_id, position) VALUES (?, ?, ?)', [
        sessionId,
        exerciseId,
        position,
      ]);
    }
    await touchSession(tx, sessionId);
  });
}

/** The checklist, without exercises hidden from the picker since it was made. */
export async function getPlan(db: Db, sessionId: number): Promise<PlanItem[]> {
  const rows = await db.getAllAsync<{
    exercise_id: number;
    name: string;
    position: number;
    skipped: number;
    logged: number;
  }>(
    `SELECT p.exercise_id, x.name, p.position, p.skipped,
            EXISTS (SELECT 1 FROM entries e JOIN sets st ON st.entry_id = e.id
                     WHERE e.session_id = p.session_id AND e.exercise_id = p.exercise_id) AS logged
       FROM planned_exercises p
       JOIN exercises x ON x.id = p.exercise_id
      WHERE p.session_id = ? AND x.archived = 0
      ORDER BY p.position`,
    [sessionId],
  );
  return rows.map((row) => ({
    exerciseId: row.exercise_id,
    exerciseName: row.name,
    position: row.position,
    skipped: !!row.skipped,
    logged: !!row.logged,
  }));
}

/** "Skip" / "Restore". Skipped items are never saved and never count as a regression. */
export async function setPlanItemSkipped(
  db: Db,
  sessionId: number,
  exerciseId: number,
  skipped: boolean,
): Promise<void> {
  await db.withTransactionAsync(async (tx) => {
    await tx.runAsync('UPDATE planned_exercises SET skipped = ? WHERE session_id = ? AND exercise_id = ?', [
      skipped ? 1 : 0,
      sessionId,
      exerciseId,
    ]);
    await touchSession(tx, sessionId);
  });
}

/**
 * Run at app start. A workout idle for `PLAN_IDLE_HOURS` is over: its checklist
 * goes, and so does the session if nothing was ever saved in it. Activity, not
 * the calendar day, decides, so a workout that runs past midnight keeps its list.
 * Returns the ids of the sessions that were removed.
 */
export async function cleanupStalePlans(db: Db, now: Date): Promise<number[]> {
  const cutoff = new Date(now.getTime() - PLAN_IDLE_HOURS * 60 * 60 * 1000).toISOString();
  return transact(db, async (tx) => {
    await tx.runAsync(
      `DELETE FROM planned_exercises
        WHERE session_id IN (SELECT id FROM sessions WHERE updated_at < ?)`,
      [cutoff],
    );
    const empty = await tx.getAllAsync<{ id: number }>(
      `SELECT id FROM sessions
        WHERE updated_at < ? AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.session_id = sessions.id)`,
      [cutoff],
    );
    for (const { id } of empty) await tx.runAsync('DELETE FROM sessions WHERE id = ?', [id]);
    return empty.map((row) => row.id);
  });
}
