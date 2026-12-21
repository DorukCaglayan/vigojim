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

/** Replaces the session's checklist ("Load last Leg Day · Strength"). */
export async function setPlan(db: Db, sessionId: number, exerciseIds: readonly number[]): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM planned_exercises WHERE session_id = ?', [sessionId]);
    for (const [position, exerciseId] of [...new Set(exerciseIds)].entries()) {
      await db.runAsync('INSERT INTO planned_exercises (session_id, exercise_id, position) VALUES (?, ?, ?)', [
        sessionId,
        exerciseId,
        position,
      ]);
    }
  });
}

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
      WHERE p.session_id = ?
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
  await db.runAsync('UPDATE planned_exercises SET skipped = ? WHERE session_id = ? AND exercise_id = ?', [
    skipped ? 1 : 0,
    sessionId,
    exerciseId,
  ]);
}

/**
 * Run at app start with the ISO time of local midnight. Checklists end with
 * the day, and sessions that never got a saved exercise disappear with them.
 */
export async function cleanupStalePlans(db: Db, localMidnightIso: string): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM planned_exercises WHERE created_at < ?', [localMidnightIso]);
    await db.runAsync(
      `DELETE FROM sessions
        WHERE created_at < ?
          AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.session_id = sessions.id)`,
      [localMidnightIso],
    );
  });
}
