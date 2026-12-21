import { expandUniform } from '../domain/sets';
import { createTestDb, createTestLabels } from '../test-utils/sqljs-db';
import {
  createDayLabel,
  createExercise,
  createWorkoutType,
  deleteDayLabel,
  deleteExercise,
  deleteWorkoutType,
  getExercise,
  listDayLabels,
  listExercises,
  listSearchableExercises,
  listWorkoutTypes,
  mergeDayLabels,
  mergeExercises,
  mergeWorkoutTypes,
  normalizeName,
  renameDayLabel,
  updateExercise,
} from './catalog';
import { DuplicateNameError } from './errors';
import { findLastTime } from './history';
import { getPlan, setPlan } from './plans';
import { LABEL_COLORS } from './seed';
import { createSession, getSession, saveEntry } from './sessions';
import type { Db } from './types';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});

describe('fresh database', () => {
  it('has no day labels until the user creates one', async () => {
    expect(await listDayLabels(db)).toEqual([]);
  });

  it('gives labels distinct colors, never the verdict green or amber', async () => {
    await createTestLabels(db);
    const colors = (await listDayLabels(db)).map((l) => l.color);
    expect(new Set(colors).size).toBe(colors.length);
    for (const color of LABEL_COLORS) expect(['#4ADE80', '#FBBF24']).not.toContain(color);
  });
});

const byName = async (name: string) => (await listExercises(db, { includeArchived: true })).find((e) => e.name === name)!;

describe('normalizeName', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeName('  Leg   Day ')).toBe('Leg Day');
  });

  it('rejects empty names', () => {
    expect(() => normalizeName('   ')).toThrow();
  });
});

describe('day labels', () => {
  beforeEach(async () => {
    await createTestLabels(db);
  });

  it('rejects case-insensitive duplicates', async () => {
    await expect(createDayLabel(db, 'leg day')).rejects.toThrow(DuplicateNameError);
    await expect(createDayLabel(db, '  LEG   DAY ')).rejects.toThrow(DuplicateNameError);
  });

  it('rename refuses a name used by another label but allows changing case', async () => {
    const [legDay, chest] = await listDayLabels(db);
    await expect(renameDayLabel(db, chest.id, 'Leg Day')).rejects.toThrow(DuplicateNameError);
    await renameDayLabel(db, legDay.id, 'leg day');
    expect((await listDayLabels(db))[0].name).toBe('leg day');
  });

  it('deleting a used label archives it and keeps its history; an unused one is deleted', async () => {
    const [legDay, , backDay] = await listDayLabels(db);
    await createSession(db, { date: '2026-12-21', dayLabelId: legDay.id, workoutTypeId: null });

    expect(await deleteDayLabel(db, legDay.id)).toBe('archived');
    expect(await deleteDayLabel(db, backDay.id)).toBe('deleted');
    expect((await listDayLabels(db)).map((l) => l.name)).toEqual(['Chest + Forearms']);
    expect((await listDayLabels(db, { includeArchived: true })).find((l) => l.id === legDay.id)?.archived).toBe(true);
  });

  it('re-creating an archived label revives it with the same id', async () => {
    const [legDay] = await listDayLabels(db);
    await createSession(db, { date: '2026-12-21', dayLabelId: legDay.id, workoutTypeId: null });
    await deleteDayLabel(db, legDay.id);

    const revived = await createDayLabel(db, 'Leg Day');
    expect(revived).toMatchObject({ id: legDay.id, archived: false });
  });

  it('merging moves all sessions, so they are compared together', async () => {
    const [legDay] = await listDayLabels(db);
    const legs = await createDayLabel(db, 'Legs');
    const squat = (await byName('Squat')).id;
    const old = await createSession(db, { date: '2026-12-07', dayLabelId: legs.id, workoutTypeId: null });
    await saveEntry(db, old.id, squat, expandUniform(3, 5, 100));

    await mergeDayLabels(db, legs.id, legDay.id);

    expect((await getSession(db, old.id)).dayLabelName).toBe('Leg Day');
    expect((await listDayLabels(db, { includeArchived: true })).some((l) => l.id === legs.id)).toBe(false);
    const last = await findLastTime(db, squat, { dayLabelId: legDay.id, workoutTypeId: null }, { date: '2026-12-21' });
    expect(last?.date).toBe('2026-12-07');
  });
});

describe('workout types', () => {
  it('seeds Strength and Hypertrophy', async () => {
    expect((await listWorkoutTypes(db)).map((t) => t.name)).toEqual(['Strength', 'Hypertrophy']);
  });

  it('create, merge and delete behave like day labels', async () => {
    const { legDay } = await createTestLabels(db);
    const [strength] = await listWorkoutTypes(db);
    const heavy = await createWorkoutType(db, 'Heavy');
    await expect(createWorkoutType(db, 'heavy')).rejects.toThrow(DuplicateNameError);

    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: heavy.id });
    await mergeWorkoutTypes(db, heavy.id, strength.id);
    expect((await getSession(db, session.id)).workoutTypeName).toBe('Strength');

    expect(await deleteWorkoutType(db, strength.id)).toBe('archived');
  });
});

describe('exercises', () => {
  it('ships a preset list with per-hand dumbbells, except single-dumbbell lifts', async () => {
    expect((await listExercises(db)).length).toBeGreaterThan(50);
    expect(await byName('Incline Dumbbell Press')).toMatchObject({ equipment: 'dumbbell', perHand: true, isCustom: false });
    expect(await byName('Goblet Squat')).toMatchObject({ equipment: 'dumbbell', perHand: false });
    expect(await byName('Leg Press')).toMatchObject({ equipment: 'machine', perHand: false });
  });

  it('creates custom exercises and blocks duplicates', async () => {
    const created = await createExercise(db, { name: ' Pendulum   Squat ', muscleGroup: 'Quads', equipment: 'machine' });
    expect(created).toMatchObject({ name: 'Pendulum Squat', isCustom: true, perHand: false });
    await expect(createExercise(db, { name: 'leg press', muscleGroup: 'Quads', equipment: 'machine' })).rejects.toThrow(
      DuplicateNameError,
    );
  });

  it('updates the pinned note and the weight step', async () => {
    const legPress = await byName('Leg Press');
    const updated = await updateExercise(db, legPress.id, { note: '  Seat 4, left machine ', weightStepKg: 10 });
    expect(updated).toMatchObject({ note: 'Seat 4, left machine', weightStepKg: 10 });
    expect((await updateExercise(db, legPress.id, { note: '   ' })).note).toBeNull();
    await expect(updateExercise(db, legPress.id, { name: 'squat' })).rejects.toThrow(DuplicateNameError);
  });

  it('deleting a used exercise archives it', async () => {
    const { legDay } = await createTestLabels(db);
    const legPress = await byName('Leg Press');
    const session = await createSession(db, { date: '2026-12-21', dayLabelId: legDay, workoutTypeId: null });
    await saveEntry(db, session.id, legPress.id, expandUniform(3, 12, 100));

    expect(await deleteExercise(db, legPress.id)).toBe('archived');
    expect((await getExercise(db, legPress.id)).archived).toBe(true);
    expect((await listExercises(db)).some((e) => e.id === legPress.id)).toBe(false);
    expect((await getSession(db, session.id)).entries[0].exerciseName).toBe('Leg Press');
  });

  it('merge moves history; when a session has both, sets are appended in order', async () => {
    const { legDay } = await createTestLabels(db);
    const legPress = await byName('Leg Press');
    const drift = await createExercise(db, { name: 'Leg Press Machine', muscleGroup: 'Quads', equipment: 'machine' });

    const both = await createSession(db, { date: '2026-12-14', dayLabelId: legDay, workoutTypeId: null });
    await saveEntry(db, both.id, legPress.id, [{ weightKg: 100, reps: 12 }]);
    await saveEntry(db, both.id, drift.id, [
      { weightKg: 110, reps: 10 },
      { weightKg: 110, reps: 8 },
    ]);
    const onlyDrift = await createSession(db, { date: '2026-12-07', dayLabelId: legDay, workoutTypeId: null });
    await saveEntry(db, onlyDrift.id, drift.id, expandUniform(3, 12, 95));

    await setPlan(db, both.id, [drift.id, legPress.id]);
    await mergeExercises(db, drift.id, legPress.id);

    const merged = await getSession(db, both.id);
    expect(merged.entries).toHaveLength(1);
    expect(merged.entries[0].sets).toEqual([
      { weightKg: 100, reps: 12 },
      { weightKg: 110, reps: 10 },
      { weightKg: 110, reps: 8 },
    ]);
    expect((await getSession(db, onlyDrift.id)).entries[0].exerciseName).toBe('Leg Press');
    expect(await listExercises(db, { includeArchived: true })).not.toContainEqual(
      expect.objectContaining({ id: drift.id }),
    );
    // The old name still finds it, and the checklist keeps one row.
    expect((await listSearchableExercises(db)).find((e) => e.id === legPress.id)?.aliases).toContain('Leg Press Machine');
    expect((await getPlan(db, both.id)).map((p) => p.exerciseName)).toEqual(['Leg Press']);
  });

  it('ships gym shorthand as aliases', async () => {
    const searchable = await listSearchableExercises(db);
    expect(searchable.find((e) => e.name === 'Romanian Deadlift')?.aliases).toContain('RDL');
    expect(searchable.find((e) => e.name === 'Overhead Press')?.aliases).toEqual(['Military Press', 'OHP']);
  });
});

describe('name identity', () => {
  it('treats case, Turkish letters, spaces and punctuation as the same name', async () => {
    await createDayLabel(db, 'Göğüs Günü');
    await expect(createDayLabel(db, 'GÖĞÜS GÜNÜ')).rejects.toThrow(DuplicateNameError);
    await expect(createDayLabel(db, 'gogus gunu')).rejects.toThrow(DuplicateNameError);
    await expect(createExercise(db, { name: 'Pullup', muscleGroup: 'Back', equipment: 'bodyweight' })).rejects.toThrow(
      'Pull-Up',
    );
    await expect(createWorkoutType(db, 'STRENGTH')).rejects.toThrow(DuplicateNameError);
  });

  it('reviving an archived label works across spellings', async () => {
    const label = await createDayLabel(db, 'Göğüs Günü');
    await createSession(db, { date: '2026-12-21', dayLabelId: label.id, workoutTypeId: null });
    await deleteDayLabel(db, label.id);
    expect(await createDayLabel(db, 'GÖĞÜS GÜNÜ')).toMatchObject({ id: label.id, name: 'Göğüs Günü', archived: false });
  });

  it('rejects names without a letter or digit', async () => {
    await expect(createDayLabel(db, ' + ')).rejects.toThrow('letter or digit');
  });

  it('renaming checks the same identity', async () => {
    const { legDay } = await createTestLabels(db);
    await expect(renameDayLabel(db, legDay, 'chest+forearms')).rejects.toThrow(DuplicateNameError);
  });
});
