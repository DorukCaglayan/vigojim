import { InvalidSetsError, expandUniform } from '../domain/sets';
import { createTestDb } from '../test-utils/sqljs-db';
import { listDayLabels, listExercises, listWorkoutTypes } from './catalog';
import { NotFoundError } from './errors';
import {
  createSession,
  deleteEntry,
  deleteSession,
  getSession,
  listSessionsOnDate,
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
  legDay = (await listDayLabels(db)).find((l) => l.name === 'Leg Day')!.id;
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
