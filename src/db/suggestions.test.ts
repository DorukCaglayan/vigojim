import { expandUniform } from '../domain/sets';
import { createTestDb, createTestLabels } from '../test-utils/sqljs-db';
import { deleteDayLabel, listExercises, listWorkoutTypes } from './catalog';
import { createSession, saveEntry } from './sessions';
import { getTagUsage, lastTypeForLabel, listExercisesWithLastEntry, suggestScope } from './suggestions';
import type { Db } from './types';

let db: Db;
let legDay: number;
let chestDay: number;
let backDay: number;
let strength: number;
let hypertrophy: number;
let ex: Record<string, number>;

beforeEach(async () => {
  db = await createTestDb();
  ({ legDay, chestDay, backDay } = await createTestLabels(db));
  [strength, hypertrophy] = (await listWorkoutTypes(db)).map((t) => t.id);
  ex = Object.fromEntries((await listExercises(db)).map((e) => [e.name, e.id]));
});

async function log(date: string, dayLabelId: number, workoutTypeId: number | null, exercise = 'Squat') {
  const session = await createSession(db, { date, dayLabelId, workoutTypeId });
  await saveEntry(db, session.id, ex[exercise], expandUniform(3, 5, 100));
  return session.id;
}

// Dec 7, 14 and 21, 2026 are Mondays; Dec 17 and 24 are Thursdays.
describe('suggestScope', () => {
  beforeEach(async () => {
    await log('2026-12-07', backDay, null);
    await log('2026-12-14', legDay, strength);
    await log('2026-12-17', chestDay, hypertrophy, 'Bench Press');
  });

  it('suggests the latest workout on the same weekday', async () => {
    expect(await suggestScope(db, '2026-12-21')).toMatchObject({
      date: '2026-12-14',
      dayLabelId: legDay,
      dayLabelName: 'Leg Day',
      workoutTypeId: strength,
      workoutTypeName: 'Strength',
    });
    expect(await suggestScope(db, '2026-12-24')).toMatchObject({ dayLabelName: 'Chest + Forearms' });
  });

  it('suggests nothing for a weekday with no history', async () => {
    expect(await suggestScope(db, '2026-12-26')).toBeNull();
  });

  it('skips hidden labels', async () => {
    await deleteDayLabel(db, legDay);
    expect(await suggestScope(db, '2026-12-21')).toMatchObject({ dayLabelId: backDay, workoutTypeId: null });
  });

  it('ignores sessions with nothing saved', async () => {
    // Dec 18 and 25 are Fridays.
    await createSession(db, { date: '2026-12-18', dayLabelId: legDay, workoutTypeId: null });
    expect(await suggestScope(db, '2026-12-25')).toBeNull();
  });
});

describe('lastTypeForLabel', () => {
  it('returns the last type used with the label, null for untyped, undefined if never used', async () => {
    await log('2026-12-07', legDay, hypertrophy);
    await log('2026-12-14', legDay, strength);
    await log('2026-12-10', chestDay, null, 'Bench Press');

    expect(await lastTypeForLabel(db, legDay, { date: '2026-12-21' })).toBe(strength);
    expect(await lastTypeForLabel(db, legDay, { date: '2026-12-10' })).toBe(hypertrophy);
    expect(await lastTypeForLabel(db, chestDay, { date: '2026-12-21' })).toBeNull();
    expect(await lastTypeForLabel(db, backDay, { date: '2026-12-21' })).toBeUndefined();
  });
});

describe('listExercisesWithLastEntry', () => {
  it('lists logged exercises newest first with their last entry, then the rest by name', async () => {
    await log('2026-12-07', legDay, strength, 'Squat');
    await log('2026-12-14', legDay, strength, 'Leg Press');
    await log('2026-12-17', chestDay, hypertrophy, 'Bench Press');
    await log('2026-12-21', legDay, strength, 'Squat');

    const rows = await listExercisesWithLastEntry(db);
    expect(rows.slice(0, 3).map((r) => [r.exercise.name, r.last?.date, r.last?.workoutTypeName])).toEqual([
      ['Squat', '2026-12-21', 'Strength'],
      ['Bench Press', '2026-12-17', 'Hypertrophy'],
      ['Leg Press', '2026-12-14', 'Strength'],
    ]);
    expect(rows[0].last?.sets).toEqual(expandUniform(3, 5, 100));
    const neverLogged = rows.slice(3);
    expect(neverLogged.every((r) => r.last === null)).toBe(true);
    expect(neverLogged.map((r) => r.exercise.name)).toEqual([...neverLogged.map((r) => r.exercise.name)].sort((a, b) => a.localeCompare(b)));
  });
});

describe('getTagUsage', () => {
  it('counts sessions with something saved, per label and per type (null = no type)', async () => {
    await log('2026-12-07', legDay, strength);
    await log('2026-12-14', legDay, strength);
    await log('2026-12-17', chestDay, null, 'Bench Press');
    await createSession(db, { date: '2026-12-21', dayLabelId: backDay, workoutTypeId: strength });

    const usage = await getTagUsage(db);
    expect(Object.fromEntries(usage.dayLabels)).toEqual({ [legDay]: 2, [chestDay]: 1 });
    expect(usage.workoutTypes.get(strength)).toBe(2);
    expect(usage.workoutTypes.get(null)).toBe(1);
    expect(usage.workoutTypes.has(hypertrophy)).toBe(false);
  });
});

describe('hidden types', () => {
  it('lastTypeForLabel skips hidden types', async () => {
    await log('2026-12-07', legDay, hypertrophy);
    await log('2026-12-14', legDay, strength);
    await db.runAsync('UPDATE workout_types SET archived = 1 WHERE id = ?', [strength]);
    expect(await lastTypeForLabel(db, legDay, { date: '2026-12-21' })).toBe(hypertrophy);
  });
});
