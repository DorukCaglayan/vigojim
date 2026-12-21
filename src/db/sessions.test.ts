import { InvalidSetsError, expandUniform } from '../domain/sets';
import { createTestDb, createTestLabels } from '../test-utils/sqljs-db';
import { listExercises, listWorkoutTypes } from './catalog';
import { NotFoundError } from './errors';
import { getPlan, setPlan, setPlanItemSkipped } from './plans';
import {
  createSession,
  deleteEntry,
  deleteSession,
  getSession,
  lastActivity,
  listSessionsOnDate,
  moveEntry,
  restoreEntry,
  restoreSession,
  saveEntry,
  updateSession,
} from './sessions';
import type { Db } from './types';

let db: Db;
let legDay: number;
let strength: number;
let ex: Record<string, number>;

beforeEach(async () => {
  db = await createTestDb();
  ({ legDay } = await createTestLabels(db));
  strength = (await listWorkoutTypes(db)).find((t) => t.name === 'Strength')!.id;
  ex = Object.fromEntries((await listExercises(db)).map((e) => [e.name, e.id]));
});

async function newSession(date = '2026-12-21') {
  return createSession(db, { date, dayLabelId: legDay, workoutTypeId: strength });
}

describe('sessions', () => {
  it('rejects invalid dates', async () => {
    await expect(createSession(db, { date: '2026-02-30', dayLabelId: legDay, workoutTypeId: null })).rejects.toThrow(
      'Invalid date',
    );
  });

  it('rejects unknown day labels (foreign keys are on)', async () => {
    await expect(createSession(db, { date: '2026-12-21', dayLabelId: 9999, workoutTypeId: null })).rejects.toThrow();
  });

  it('getSession returns names, entries in order and sets in order', async () => {
    const session = await newSession();
    await saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 100));
    await saveEntry(db, session.id, ex['Bulgarian Split Squat'], [
      { weightKg: 20, reps: 10 },
      { weightKg: 20, reps: 8 },
    ]);

    const detail = await getSession(db, session.id);
    expect(detail).toMatchObject({ dayLabelName: 'Leg Day', workoutTypeName: 'Strength', date: '2026-12-21' });
    expect(detail.entries.map((e) => [e.exerciseName, e.perHand, e.sets])).toEqual([
      ['Leg Press', false, expandUniform(3, 12, 100)],
      [
        'Bulgarian Split Squat',
        true,
        [
          { weightKg: 20, reps: 10 },
          { weightKg: 20, reps: 8 },
        ],
      ],
    ]);
  });

  it('updateSession can change type, including to untyped', async () => {
    const session = await newSession();
    expect(await updateSession(db, session.id, { workoutTypeId: null })).toMatchObject({ workoutTypeId: null });
    expect((await getSession(db, session.id)).workoutTypeName).toBeNull();
    await expect(updateSession(db, 9999, { date: '2026-12-22' })).rejects.toThrow(NotFoundError);
  });

  it('listSessionsOnDate returns every session of that day', async () => {
    await newSession('2026-12-21');
    await newSession('2026-12-21');
    await newSession('2026-12-22');
    expect(await listSessionsOnDate(db, '2026-12-21')).toHaveLength(2);
  });
});

describe('saveEntry', () => {
  it('re-saving an exercise replaces its sets and keeps its place', async () => {
    const session = await newSession();
    const first = await saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 100));
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100));
    const again = await saveEntry(db, session.id, ex['Leg Press'], [{ weightKg: 105, reps: 10 }]);

    expect(again).toBe(first);
    const detail = await getSession(db, session.id);
    expect(detail.entries.map((e) => e.exerciseName)).toEqual(['Leg Press', 'Squat']);
    expect(detail.entries[0].sets).toEqual([{ weightKg: 105, reps: 10 }]);
  });

  it('writes nothing when the sets are invalid', async () => {
    const session = await newSession();
    await expect(saveEntry(db, session.id, ex['Leg Press'], [])).rejects.toThrow(InvalidSetsError);
    await expect(saveEntry(db, session.id, ex['Leg Press'], [{ weightKg: 100, reps: 0 }])).rejects.toThrow(
      InvalidSetsError,
    );
    expect((await getSession(db, session.id)).entries).toEqual([]);
  });

  it('rolls back when the exercise does not exist', async () => {
    const session = await newSession();
    await expect(saveEntry(db, session.id, 9999, expandUniform(1, 5, 100))).rejects.toThrow();
    expect((await getSession(db, session.id)).entries).toEqual([]);
  });

  it('fails for a missing session', async () => {
    await expect(saveEntry(db, 9999, ex['Leg Press'], expandUniform(1, 5, 100))).rejects.toThrow(NotFoundError);
  });
});

describe('undo', () => {
  it('deleteEntry + restoreEntry brings the exercise back in place', async () => {
    const session = await newSession();
    await saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 100));
    const squat = await saveEntry(db, session.id, ex['Squat'], [
      { weightKg: 100, reps: 5 },
      { weightKg: 105, reps: 3 },
    ]);
    await saveEntry(db, session.id, ex['Leg Extension'], expandUniform(3, 12, 50));
    const before = await getSession(db, session.id);

    const snapshot = await deleteEntry(db, squat);
    expect((await getSession(db, session.id)).entries.map((e) => e.exerciseName)).toEqual(['Leg Press', 'Leg Extension']);

    await restoreEntry(db, snapshot);
    const after = await getSession(db, session.id);
    expect(after.entries.map((e) => [e.exerciseName, e.sets])).toEqual(before.entries.map((e) => [e.exerciseName, e.sets]));
  });

  it('deleteSession removes entries and sets; restoreSession brings everything back', async () => {
    const session = await newSession();
    await saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 100));
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100));
    const before = await getSession(db, session.id);

    const snapshot = await deleteSession(db, session.id);
    const orphans = await db.getFirstAsync<{ entries: number; sets: number }>(
      'SELECT (SELECT COUNT(*) FROM entries) AS entries, (SELECT COUNT(*) FROM sets) AS sets',
      [],
    );
    expect(orphans).toEqual({ entries: 0, sets: 0 });

    const restoredId = await restoreSession(db, snapshot);
    const after = await getSession(db, restoredId);
    expect({ ...after, id: 0, entries: after.entries.map((e) => ({ ...e, id: 0 })) }).toEqual({
      ...before,
      id: 0,
      entries: before.entries.map((e) => ({ ...e, id: 0 })),
    });
  });
});

describe('moveEntry', () => {
  it('moves an entry logged under the wrong exercise', async () => {
    const session = await newSession();
    const entry = await saveEntry(db, session.id, ex['Hack Squat'], expandUniform(3, 12, 100));
    expect(await moveEntry(db, entry, ex['Leg Press'])).toBe(entry);
    expect((await getSession(db, session.id)).entries.map((e) => e.exerciseName)).toEqual(['Leg Press']);
  });

  it('appends to the target when the session already has it', async () => {
    const session = await newSession();
    const target = await saveEntry(db, session.id, ex['Leg Press'], [{ weightKg: 100, reps: 12 }]);
    const wrong = await saveEntry(db, session.id, ex['Hack Squat'], [{ weightKg: 100, reps: 10 }]);
    expect(await moveEntry(db, wrong, ex['Leg Press'])).toBe(target);
    const detail = await getSession(db, session.id);
    expect(detail.entries).toHaveLength(1);
    expect(detail.entries[0].sets).toEqual([
      { weightKg: 100, reps: 12 },
      { weightKg: 100, reps: 10 },
    ]);
  });
});

describe('lastActivity', () => {
  it('returns the most recently edited session with something saved', async () => {
    expect(await lastActivity(db)).toBeNull();
    const older = await newSession('2026-12-20');
    await saveEntry(db, older.id, ex['Squat'], expandUniform(3, 5, 100));
    const empty = await newSession('2026-12-21');
    expect((await lastActivity(db))?.sessionId).toBe(older.id);

    await saveEntry(db, empty.id, ex['Squat'], expandUniform(3, 5, 100));
    // Make the order unambiguous regardless of clock resolution.
    await db.runAsync("UPDATE sessions SET updated_at = '2026-12-21T20:00:00.000Z' WHERE id = ?", [empty.id]);
    await db.runAsync("UPDATE sessions SET updated_at = '2026-12-20T20:00:00.000Z' WHERE id = ?", [older.id]);
    expect(await lastActivity(db)).toMatchObject({ sessionId: empty.id, date: '2026-12-21' });
  });

  it('saving an entry touches updated_at', async () => {
    const session = await newSession();
    await db.runAsync("UPDATE sessions SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [session.id]);
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100));
    const row = await db.getFirstAsync<{ updated_at: string }>('SELECT updated_at FROM sessions WHERE id = ?', [session.id]);
    expect(row!.updated_at > '2000-01-01T00:00:00.000Z').toBe(true);
  });
});

describe('faithful undo', () => {
  it('restoreEntry appends to the exercise if it was logged again before Undo', async () => {
    const session = await newSession();
    const squat = await saveEntry(db, session.id, ex['Squat'], expandUniform(2, 5, 100));
    const snapshot = await deleteEntry(db, squat);
    await saveEntry(db, session.id, ex['Squat'], [{ weightKg: 90, reps: 5 }]);

    await restoreEntry(db, snapshot);
    expect((await getSession(db, session.id)).entries[0].sets).toEqual([
      { weightKg: 90, reps: 5 },
      { weightKg: 100, reps: 5 },
      { weightKg: 100, reps: 5 },
    ]);
  });

  it('restoreEntry into a deleted session fails cleanly', async () => {
    const session = await newSession();
    const squat = await saveEntry(db, session.id, ex['Squat'], expandUniform(2, 5, 100));
    const snapshot = await deleteEntry(db, squat);
    await deleteSession(db, session.id);
    await expect(restoreEntry(db, snapshot)).rejects.toThrow(NotFoundError);
  });

  it('restoreSession keeps the id, so same-day order and "last time" do not change', async () => {
    const morning = await newSession();
    await saveEntry(db, morning.id, ex['Leg Press'], expandUniform(3, 10, 100));
    const evening = await newSession();
    await saveEntry(db, evening.id, ex['Leg Press'], expandUniform(3, 12, 100));

    const snapshot = await deleteSession(db, morning.id);
    expect(await restoreSession(db, snapshot)).toBe(morning.id);
    expect((await listSessionsOnDate(db, '2026-12-21')).map((s) => s.id)).toEqual([morning.id, evening.id]);
  });

  it('restoreSession brings back the checklist with skipped items', async () => {
    const session = await newSession();
    await setPlan(db, session.id, [ex['Squat'], ex['Leg Press'], ex['Leg Extension']]);
    await setPlanItemSkipped(db, session.id, ex['Leg Extension'], true);
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100));
    const before = await getPlan(db, session.id);

    await restoreSession(db, await deleteSession(db, session.id));
    expect(await getPlan(db, session.id)).toEqual(before);
  });

  it('ids of deleted sessions are never handed out again', async () => {
    const first = await newSession();
    await deleteSession(db, first.id);
    const second = await newSession();
    expect(second.id).not.toBe(first.id);
  });
});
