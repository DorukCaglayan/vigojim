import { expandUniform } from '../domain/sets';
import { createRawTestDb, createTestDb, createTestLabels } from '../test-utils/sqljs-db';
import { createExercise, listExercises } from './catalog';
import { exportCsv } from './export';
import { initDatabase, migrate, SCHEMA_VERSION } from './migrations';
import { createSession, saveEntry } from './sessions';

describe('migrations', () => {
  it('brings a fresh database to the latest version and seeds it once', async () => {
    const db = await createTestDb();
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
    expect(version?.user_version).toBe(SCHEMA_VERSION);

    const count = (await listExercises(db)).length;
    await migrate(db);
    await initDatabase(db);
    expect((await listExercises(db)).length).toBe(count);
  });

  it('refuses a database from a newer app version', async () => {
    const db = await createRawTestDb();
    await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    await expect(migrate(db)).rejects.toThrow('newer than this app');
  });

  it('turns foreign keys on', async () => {
    const db = await createTestDb();
    expect(await db.getFirstAsync<{ foreign_keys: number }>('PRAGMA foreign_keys', [])).toEqual({ foreign_keys: 1 });
  });
});

describe('exportCsv', () => {
  it('writes one row per set, oldest first, escaping names', async () => {
    const db = await createTestDb();
    const { legDay } = await createTestLabels(db);
    const custom = await createExercise(db, { name: 'Press, "Heavy"', muscleGroup: 'Chest', equipment: 'dumbbell' });
    const legPress = (await listExercises(db)).find((e) => e.name === 'Leg Press')!;

    const later = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: null });
    await saveEntry(db, later.id, custom.id, [{ weightKg: 22.5, reps: 8 }]);
    const earlier = await createSession(db, { date: '2026-12-14', dayLabelId: legDay, workoutTypeId: 1 });
    await saveEntry(db, earlier.id, legPress.id, expandUniform(2, 12, 100));

    expect(await exportCsv(db)).toBe(
      [
        'date,day_label,workout_type,exercise,muscle_group,set,weight_kg,per_hand,reps',
        '2026-12-14,Leg Day,Strength,Leg Press,Quads,1,100,no,12',
        '2026-12-14,Leg Day,Strength,Leg Press,Quads,2,100,no,12',
        '2026-12-21,Leg Day,,"Press, ""Heavy""",Chest,1,22.5,yes,8',
        '',
      ].join('\n'),
    );
  });
});
