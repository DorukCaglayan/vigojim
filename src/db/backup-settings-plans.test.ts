import { expandUniform } from '../domain/sets';
import { createTestDb, createTestLabels } from '../test-utils/sqljs-db';
import {
  BackupFormatError,
  backupFileName,
  createBackup,
  parseBackup,
  restoreBackup,
  serializeBackup,
  summarizeBackup,
} from './backup';
import { createExercise, listExercises, listWorkoutTypes } from './catalog';
import { exportCsv } from './export';
import { SCHEMA_VERSION } from './migrations';
import { cleanupStalePlans, getPlan, setPlan, setPlanItemSkipped } from './plans';
import {
  getBackupStatus,
  getSetting,
  getStepSizes,
  markBackedUp,
  setSetting,
  setStepSize,
  snoozeBackupNudge,
} from './settings';
import { createSession, getSession, listSessionsOnDate, saveEntry } from './sessions';
import type { Db } from './types';

let db: Db;
let legDay: number;
let strength: number;
let ex: Record<string, number>;

beforeEach(async () => {
  db = await createTestDb();
  ({ legDay } = await createTestLabels(db));
  strength = (await listWorkoutTypes(db))[0].id;
  ex = Object.fromEntries((await listExercises(db)).map((e) => [e.name, e.id]));
});

async function logWorkouts(count: number) {
  for (let i = 0; i < count; i++) {
    const session = await createSession(db, {
      date: `2026-12-${String(i + 1).padStart(2, '0')}`,
      dayLabelId: legDay,
      workoutTypeId: strength,
    });
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100 + i));
  }
}

describe('backup', () => {
  it('round-trips everything: restore into an empty database gives identical data', async () => {
    await logWorkouts(3);
    await createExercise(db, { name: 'Pendulum Squat', muscleGroup: 'Quads', equipment: 'machine' });
    await setSetting(db, 'theme', 'dark');
    const text = serializeBackup(await createBackup(db, new Date('2026-12-21T18:40:00Z')));

    const other = await createTestDb();
    await restoreBackup(other, parseBackup(text));

    expect(await exportCsv(other)).toBe(await exportCsv(db));
    expect(await listExercises(other)).toEqual(await listExercises(db));
    expect(await getSetting(other, 'theme', 'light')).toBe('dark');
  });

  it('replaces existing data instead of merging', async () => {
    await logWorkouts(1);
    const backup = await createBackup(db, new Date('2026-12-21T18:40:00Z'));
    await logWorkouts(3);

    await restoreBackup(db, backup);
    expect(summarizeBackup(await createBackup(db, new Date()))).toMatchObject({ workouts: 1, sets: 3 });
  });

  it('a broken backup changes nothing', async () => {
    await logWorkouts(2);
    const backup = await createBackup(db, new Date('2026-12-21T18:40:00Z'));
    const before = await exportCsv(db);
    // A set pointing at an entry that does not exist violates a foreign key.
    backup.tables.sets.push({ id: 999, entry_id: 12345, position: 1, weight_kg: 100, reps: 5 });

    await expect(restoreBackup(db, backup)).rejects.toThrow();
    expect(await exportCsv(db)).toBe(before);
  });

  it('summarizes for the restore preview', async () => {
    await logWorkouts(2);
    await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: null });
    expect(summarizeBackup(await createBackup(db, new Date('2026-12-21T18:40:00Z')))).toEqual({
      exportedAt: '2026-12-21T18:40:00.000Z',
      workouts: 2,
      sets: 6,
    });
  });

  it.each([
    ['not json', 'hello'],
    ['another app', JSON.stringify({ format: 'strong-export', tables: {} })],
    ['missing table', JSON.stringify({ format: 'vigojim-backup', formatVersion: 1, schemaVersion: SCHEMA_VERSION, exportedAt: 'x', tables: {} })],
  ])('rejects %s', (_, text) => {
    expect(() => parseBackup(text)).toThrow(BackupFormatError);
    expect(() => parseBackup(text)).toThrow("This file isn't a vigojim backup.");
  });

  it('rejects backups from a newer app version', async () => {
    const backup = await createBackup(db, new Date());
    expect(() => parseBackup(JSON.stringify({ ...backup, schemaVersion: SCHEMA_VERSION + 1 }))).toThrow('newer version');
  });

  it('ignores unknown columns and rejects non-scalar values', async () => {
    const backup = JSON.parse(serializeBackup(await createBackup(db, new Date()))) as ReturnType<typeof JSON.parse>;
    backup.tables.settings.push({ key: 'x', value: '1', 'evil); DROP TABLE sets; --': 1 });
    expect(parseBackup(JSON.stringify(backup)).tables.settings.at(-1)).toEqual({ key: 'x', value: '1' });

    backup.tables.settings.push({ key: 'y', value: { nested: true } });
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(BackupFormatError);
  });

  it('names files by local date', () => {
    expect(backupFileName(new Date(2026, 11, 21, 23, 50))).toBe('vigojim-backup-2026-12-21.json');
    expect(backupFileName(new Date(2026, 11, 21), 'before-restore')).toBe('vigojim-before-restore-2026-12-21.json');
  });
});

describe('settings', () => {
  it('stores JSON values and falls back when missing', async () => {
    expect(await getSetting(db, 'show_volume_line', true)).toBe(true);
    await setSetting(db, 'show_volume_line', false);
    await setSetting(db, 'show_volume_line', false);
    expect(await getSetting(db, 'show_volume_line', true)).toBe(false);
  });

  it('step sizes override the equipment defaults', async () => {
    expect((await getStepSizes(db)).barbell).toBe(2.5);
    await setStepSize(db, 'barbell', 1.25);
    expect(await getStepSizes(db)).toMatchObject({ barbell: 1.25, machine: 5, other: 1 });
    await expect(setStepSize(db, 'machine', 0)).rejects.toThrow();
  });

  it('backup status: nothing to warn about on a fresh install', async () => {
    expect(await getBackupStatus(db, new Date('2026-12-21T12:00:00Z'))).toEqual({
      lastBackupAt: null,
      workoutCount: 0,
      needsAttention: false,
      showNudge: false,
    });
  });

  it('backup status: warns after 14 days, nudges after 30 days with 5+ workouts, "Later" snoozes', async () => {
    await logWorkouts(5);
    const now = new Date('2026-12-21T12:00:00Z');
    expect(await getBackupStatus(db, now)).toMatchObject({ needsAttention: true, showNudge: true });

    await markBackedUp(db, new Date('2026-12-10T12:00:00Z'));
    expect(await getBackupStatus(db, now)).toMatchObject({ needsAttention: false, showNudge: false });

    await markBackedUp(db, new Date('2026-11-17T12:00:00Z'));
    expect(await getBackupStatus(db, now)).toMatchObject({ needsAttention: true, showNudge: true });

    await snoozeBackupNudge(db, new Date('2026-12-19T12:00:00Z'));
    expect(await getBackupStatus(db, now)).toMatchObject({ needsAttention: true, showNudge: false });
  });
});

describe('plans', () => {
  it('keeps the checklist with logged and skipped state', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: strength });
    await setPlan(db, session.id, [ex['Squat'], ex['Leg Press'], ex['Lying Leg Curl'], ex['Squat']]);
    await saveEntry(db, session.id, ex['Squat'], expandUniform(3, 5, 100));
    await setPlanItemSkipped(db, session.id, ex['Leg Press'], true);

    expect((await getPlan(db, session.id)).map((p) => [p.exerciseName, p.logged, p.skipped])).toEqual([
      ['Squat', true, false],
      ['Leg Press', false, true],
      ['Lying Leg Curl', false, false],
    ]);
  });

  it('cleanup drops checklists of idle workouts and sessions that never got an exercise', async () => {
    const finished = await createSession(db, { date: '2026-12-20', dayLabelId: legDay, workoutTypeId: strength });
    await saveEntry(db, finished.id, ex['Squat'], expandUniform(3, 5, 100));
    await setPlan(db, finished.id, [ex['Squat'], ex['Leg Press']]);
    const abandoned = await createSession(db, { date: '2026-12-20', dayLabelId: legDay, workoutTypeId: strength });
    await setPlan(db, abandoned.id, [ex['Squat']]);
    await db.execAsync("UPDATE sessions SET updated_at = '2026-12-20T18:00:00.000Z'");
    // Loaded at 23:30 and still going after midnight.
    const lateNight = await createSession(db, { date: '2026-12-20', dayLabelId: legDay, workoutTypeId: strength });
    await setPlan(db, lateNight.id, [ex['Squat'], ex['Leg Press']]);
    await db.runAsync("UPDATE sessions SET updated_at = '2026-12-20T23:50:00.000Z' WHERE id = ?", [lateNight.id]);

    const removed = await cleanupStalePlans(db, new Date('2026-12-21T00:30:00.000Z'));

    expect(removed).toEqual([abandoned.id]);
    expect(await getPlan(db, finished.id)).toEqual([]);
    expect((await getSession(db, finished.id)).entries).toHaveLength(1);
    expect(await getPlan(db, lateNight.id)).toHaveLength(2);
    expect((await listSessionsOnDate(db, '2026-12-20')).map((s) => s.id)).toEqual([finished.id, lateNight.id]);
  });

  it('checklist activity keeps the workout alive', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: strength });
    await db.runAsync("UPDATE sessions SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [session.id]);
    await setPlan(db, session.id, [ex['Squat']]);
    const row = await db.getFirstAsync<{ updated_at: string }>('SELECT updated_at FROM sessions WHERE id = ?', [
      session.id,
    ]);
    expect(row!.updated_at > '2000-01-01T00:00:00.000Z').toBe(true);
  });

  it('leaves out exercises hidden after the checklist was made', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: strength });
    await setPlan(db, session.id, [ex['Squat'], ex['Leg Extension']]);
    await db.runAsync('UPDATE exercises SET archived = 1 WHERE id = ?', [ex['Leg Extension']]);
    expect((await getPlan(db, session.id)).map((p) => p.exerciseName)).toEqual(['Squat']);
  });
});

describe('backup restore details', () => {
  it('rebuilds name keys, so duplicates are still caught after a restore', async () => {
    await createExercise(db, { name: 'Pendulum Squat', muscleGroup: 'Quads', equipment: 'machine' });
    const backup = await createBackup(db, new Date('2026-12-21T18:40:00Z'));
    const other = await createTestDb();
    await restoreBackup(other, parseBackup(serializeBackup(backup)));
    await expect(createExercise(other, { name: 'pendulum-squat', muscleGroup: 'Quads', equipment: 'machine' })).rejects.toThrow(
      'already exists',
    );
  });

  it('restores large histories (multi-row inserts)', async () => {
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: strength });
    const backup = await createBackup(db, new Date('2026-12-21T18:40:00Z'));
    const entryRows = PRESET_SAMPLE.map((name, i) => ({ id: 1000 + i, session_id: session.id, exercise_id: ex[name], position: i }));
    backup.tables.entries.push(...entryRows);
    for (const entry of entryRows) {
      for (let position = 1; position <= 30; position++) {
        backup.tables.sets.push({ id: entry.id * 100 + position, entry_id: entry.id, position, weight_kg: 50, reps: 10 });
      }
    }
    await restoreBackup(db, backup);
    expect(summarizeBackup(await createBackup(db, new Date())).sets).toBe(entryRows.length * 30);
  });
});

const PRESET_SAMPLE = ['Squat', 'Leg Press', 'Bench Press', 'Deadlift', 'Pull-Up', 'Lat Pulldown', 'Barbell Row', 'Overhead Press', 'Hammer Curl', 'Leg Extension'];
