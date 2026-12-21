import { expandUniform } from '../domain/sets';
import { createTestDb, createTestLabels } from '../test-utils/sqljs-db';
import { listExercises, listWorkoutTypes } from './catalog';
import { migrate } from './migrations';
import { transact } from './serialized';
import { createSession, getSession, moveEntry, saveEntry } from './sessions';
import type { Db } from './types';

let db: Db;
let legDay: number;
let ex: Record<string, number>;

beforeEach(async () => {
  db = await createTestDb();
  ({ legDay } = await createTestLabels(db));
  ex = Object.fromEntries((await listExercises(db)).map((e) => [e.name, e.id]));
});

describe('serialized access', () => {
  it('a double-tapped Save runs twice in turn: no mixed sets, no errors', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: null });
    await saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 100));

    const first = saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 105));
    const second = saveEntry(db, session.id, ex['Leg Press'], expandUniform(2, 11, 110));
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);

    expect((await getSession(db, session.id)).entries[0].sets).toEqual(expandUniform(2, 11, 110));
  });

  it('a move racing a save never loses sets', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: null });
    const hack = await saveEntry(db, session.id, ex['Hack Squat'], expandUniform(3, 10, 80));
    await saveEntry(db, session.id, ex['Leg Press'], expandUniform(3, 12, 100));

    await Promise.all([
      moveEntry(db, hack, ex['Leg Press']),
      saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100)),
    ]);

    const detail = await getSession(db, session.id);
    expect(detail.entries.map((e) => [e.exerciseName, e.sets.length])).toEqual([
      ['Leg Press', 6],
      ['Squat', 3],
    ]);
  });

  it('a failed transaction rolls back completely and the queue keeps working', async () => {
    await expect(
      db.withTransactionAsync(async (tx) => {
        await tx.runAsync("INSERT INTO settings (key, value) VALUES ('a', '1')", []);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await db.getFirstAsync("SELECT * FROM settings WHERE key = 'a'", [])).toBeNull();
    expect((await listWorkoutTypes(db)).length).toBe(2);
  });

  it('nested transactions use savepoints: an inner failure only undoes the inner part', async () => {
    await db.withTransactionAsync(async (tx) => {
      await tx.runAsync("INSERT INTO settings (key, value) VALUES ('outer', '1')", []);
      await expect(
        tx.withTransactionAsync(async (inner) => {
          await inner.runAsync("INSERT INTO settings (key, value) VALUES ('inner', '1')", []);
          throw new Error('inner failed');
        }),
      ).rejects.toThrow('inner failed');
    });
    const keys = await db.getAllAsync<{ key: string }>('SELECT key FROM settings ORDER BY key', []);
    expect(keys.map((row) => row.key)).toEqual(['outer']);
  });

  it('transact returns the value of its task', async () => {
    expect(await transact(db, async (tx) => (await tx.getFirstAsync<{ n: number }>('SELECT 41 + 1 AS n', []))!.n)).toBe(42);
  });
});

describe('migration runner', () => {
  it('a table-rebuild migration keeps child rows (foreign keys are off while migrating)', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: null });
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100));

    const applied = async () => {};
    await migrate(db, [
      applied,
      async (tx) => {
        await tx.execAsync(`
          CREATE TABLE sessions_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            day_label_id INTEGER NOT NULL REFERENCES day_labels(id) ON DELETE RESTRICT,
            workout_type_id INTEGER REFERENCES workout_types(id) ON DELETE RESTRICT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            note TEXT
          );
          INSERT INTO sessions_new (id, date, day_label_id, workout_type_id, created_at, updated_at)
            SELECT id, date, day_label_id, workout_type_id, created_at, updated_at FROM sessions;
          DROP TABLE sessions;
          ALTER TABLE sessions_new RENAME TO sessions;
        `);
      },
    ]);

    expect((await getSession(db, session.id)).entries[0].sets).toEqual(expandUniform(3, 5, 100));
    expect(await db.getFirstAsync('PRAGMA foreign_keys', [])).toEqual({ foreign_keys: 1 });
    expect(await db.getFirstAsync('PRAGMA user_version', [])).toEqual({ user_version: 2 });
  });

  it('a migration that leaves broken references is rolled back', async () => {
    const applied = async () => {};
    await expect(
      migrate(db, [
        applied,
        async (tx) => {
          await tx.runAsync('INSERT INTO entries (session_id, exercise_id, position) VALUES (999, 1, 0)', []);
        },
      ]),
    ).rejects.toThrow('broken references');
    expect(await db.getFirstAsync('PRAGMA user_version', [])).toEqual({ user_version: 1 });
    expect(await db.getFirstAsync('SELECT COUNT(*) AS n FROM entries', [])).toEqual({ n: 0 });
    expect(await db.getFirstAsync('PRAGMA foreign_keys', [])).toEqual({ foreign_keys: 1 });
  });
});
