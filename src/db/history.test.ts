import { expandUniform } from '../domain/sets';
import type { Scope, SetData } from '../domain/types';
import { createTestDb } from '../test-utils/sqljs-db';
import { createDayLabel, listDayLabels, listExercises, listWorkoutTypes } from './catalog';
import {
  findLastTime,
  findOtherTypeReference,
  findTemplateSession,
  getCalendarMonth,
  getExerciseHistory,
  lookupExercise,
  recentExerciseIds,
} from './history';
import { createSession, saveEntry } from './sessions';
import type { Db } from './types';

let db: Db;
let legDay: number;
let chestDay: number;
let strength: number;
let hypertrophy: number;
let ex: Record<string, number>;

beforeEach(async () => {
  db = await createTestDb();
  const labels = await listDayLabels(db);
  legDay = labels.find((l) => l.name === 'Leg Day')!.id;
  chestDay = labels.find((l) => l.name === 'Chest + Forearms')!.id;
  const types = await listWorkoutTypes(db);
  strength = types.find((t) => t.name === 'Strength')!.id;
  hypertrophy = types.find((t) => t.name === 'Hypertrophy')!.id;
  ex = Object.fromEntries((await listExercises(db)).map((e) => [e.name, e.id]));
});

/** Creates a session and logs `exercises` in order. Returns the session id. */
async function log(
  date: string,
  dayLabelId: number,
  workoutTypeId: number | null,
  exercises: [name: string, sets: SetData[]][],
): Promise<number> {
  const session = await createSession(db, { date, dayLabelId, workoutTypeId });
  for (const [name, sets] of exercises) await saveEntry(db, session.id, ex[name], sets);
  return session.id;
}

const legStrength = (): Scope => ({ dayLabelId: legDay, workoutTypeId: strength });

describe('findLastTime', () => {
  it('only looks at the same day label + workout type', async () => {
    await log('2026-12-07', legDay, strength, [['Leg Press', expandUniform(3, 12, 95)]]);
    await log('2026-12-14', legDay, hypertrophy, [['Leg Press', expandUniform(3, 15, 70)]]);
    await log('2026-12-15', chestDay, strength, [['Leg Press', expandUniform(3, 5, 140)]]);

    const last = await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' });
    expect(last).toMatchObject({ date: '2026-12-07', workoutTypeName: 'Strength', dayLabelName: 'Leg Day' });
    expect(last?.sets).toEqual(expandUniform(3, 12, 95));
  });

  it('untyped sessions compare only with untyped sessions', async () => {
    await log('2026-12-07', legDay, null, [['Leg Press', expandUniform(3, 10, 90)]]);
    await log('2026-12-14', legDay, strength, [['Leg Press', expandUniform(3, 5, 120)]]);

    const untyped = await findLastTime(db, ex['Leg Press'], { dayLabelId: legDay, workoutTypeId: null }, { date: '2026-12-21' });
    expect(untyped?.date).toBe('2026-12-07');
    expect(untyped?.workoutTypeName).toBeNull();
  });

  it('a retroactive entry compares with sessions before its own date, not later ones', async () => {
    await log('2026-12-07', legDay, strength, [['Leg Press', expandUniform(3, 12, 90)]]);
    await log('2026-12-21', legDay, strength, [['Leg Press', expandUniform(3, 12, 100)]]);

    const last = await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-14' });
    expect(last?.date).toBe('2026-12-07');
  });

  it('goes further back when the last session in scope skipped the exercise', async () => {
    await log('2026-12-07', legDay, strength, [['Leg Press', expandUniform(3, 12, 95)], ['Squat', expandUniform(3, 5, 100)]]);
    await log('2026-12-14', legDay, strength, [['Squat', expandUniform(3, 5, 102.5)]]);

    const last = await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' });
    expect(last?.date).toBe('2026-12-07');
  });

  it('never returns the session itself, and orders same-day sessions by creation', async () => {
    const morning = await log('2026-12-21', legDay, strength, [['Leg Press', expandUniform(3, 12, 95)]]);
    const evening = await log('2026-12-21', legDay, strength, [['Leg Press', expandUniform(3, 12, 100)]]);

    expect(await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-21', sessionId: morning })).toBeNull();
    const fromEvening = await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-21', sessionId: evening });
    expect(fromEvening?.sessionId).toBe(morning);
    // A session that does not exist yet sees both.
    const fromNew = await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' });
    expect(fromNew?.sessionId).toBe(evening);
  });

  it('ignores entries that have no saved sets', async () => {
    await log('2026-12-07', legDay, strength, [['Leg Press', expandUniform(3, 12, 95)]]);
    const empty = await createSession(db, { date: '2026-12-14', dayLabelId: legDay, workoutTypeId: strength });
    await db.runAsync('INSERT INTO entries (session_id, exercise_id, position) VALUES (?, ?, 0)', [empty.id, ex['Leg Press']]);

    const last = await findLastTime(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' });
    expect(last?.date).toBe('2026-12-07');
  });
});

describe('findOtherTypeReference', () => {
  it('finds the latest entry of the same day label with another type', async () => {
    await log('2026-12-07', legDay, hypertrophy, [['Leg Press', expandUniform(3, 15, 70)]]);
    await log('2026-12-10', chestDay, strength, [['Leg Press', expandUniform(3, 5, 140)]]);

    const reference = await findOtherTypeReference(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' });
    expect(reference).toMatchObject({ date: '2026-12-07', workoutTypeName: 'Hypertrophy' });
  });

  it('includes untyped sessions as "another type"', async () => {
    await log('2026-12-07', legDay, null, [['Leg Press', expandUniform(3, 10, 80)]]);
    const reference = await findOtherTypeReference(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' });
    expect(reference?.workoutTypeName).toBeNull();
  });
});

describe('lookupExercise', () => {
  it('compares against last time in scope: 90×6 → 85×8 is about the same', async () => {
    await log('2026-12-14', chestDay, strength, [['Bench Press', [{ weightKg: 90, reps: 6 }]]]);
    const scope = { dayLabelId: chestDay, workoutTypeId: strength };

    const result = await lookupExercise(db, ex['Bench Press'], scope, { date: '2026-12-21' }, [{ weightKg: 85, reps: 8 }]);
    expect(result.kind).toBe('compared');
    if (result.kind !== 'compared') return;
    expect(result.lastTime.date).toBe('2026-12-14');
    expect(result.comparison?.top).toMatchObject({ metric: 'e1rm', direction: 'same' });
  });

  it('gives last time for the prefill but no verdict before anything is confirmed', async () => {
    await log('2026-12-14', legDay, strength, [['Leg Press', expandUniform(3, 12, 95)]]);
    const result = await lookupExercise(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' }, []);
    expect(result).toMatchObject({ kind: 'compared', comparison: null });
  });

  it('first session of a type: reference only, never a verdict', async () => {
    await log('2026-12-14', legDay, hypertrophy, [['Leg Press', expandUniform(3, 15, 70)]]);
    const result = await lookupExercise(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' }, expandUniform(3, 5, 120));
    expect(result.kind).toBe('reference');
    if (result.kind !== 'reference') return;
    expect(result.reference.workoutTypeName).toBe('Hypertrophy');
  });

  it('never done before: nothing', async () => {
    const result = await lookupExercise(db, ex['Leg Press'], legStrength(), { date: '2026-12-21' }, []);
    expect(result).toEqual({ kind: 'none' });
  });
});

describe('findTemplateSession', () => {
  it('returns the last session in scope with its exercises in logged order', async () => {
    await log('2026-12-07', legDay, strength, [['Squat', expandUniform(3, 5, 100)]]);
    await log('2026-12-14', legDay, strength, [
      ['Leg Press', expandUniform(3, 12, 95)],
      ['Leg Extension', expandUniform(3, 12, 50)],
      ['Standing Calf Raise', expandUniform(4, 15, 60)],
    ]);
    await log('2026-12-17', legDay, hypertrophy, [['Hack Squat', expandUniform(3, 12, 60)]]);

    const template = await findTemplateSession(db, legStrength(), { date: '2026-12-21' });
    expect(template?.date).toBe('2026-12-14');
    expect(template?.exercises.map((e) => e.exerciseName)).toEqual(['Leg Press', 'Leg Extension', 'Standing Calf Raise']);
    expect(await recentExerciseIds(db, legStrength(), { date: '2026-12-21' })).toEqual([
      ex['Leg Press'],
      ex['Leg Extension'],
      ex['Standing Calf Raise'],
    ]);
  });

  it('skips sessions with nothing saved', async () => {
    await log('2026-12-07', legDay, strength, [['Squat', expandUniform(3, 5, 100)]]);
    await createSession(db, { date: '2026-12-14', dayLabelId: legDay, workoutTypeId: strength });
    const template = await findTemplateSession(db, legStrength(), { date: '2026-12-21' });
    expect(template?.date).toBe('2026-12-07');
  });

  it('is null when there is no earlier session in scope', async () => {
    expect(await findTemplateSession(db, legStrength(), { date: '2026-12-21' })).toBeNull();
  });
});

describe('getExerciseHistory', () => {
  beforeEach(async () => {
    await log('2026-12-01', legDay, strength, [['Leg Press', expandUniform(3, 5, 120)]]);
    await log('2026-12-04', legDay, hypertrophy, [['Leg Press', expandUniform(3, 15, 70)]]);
    await log('2026-12-08', legDay, null, [['Leg Press', expandUniform(3, 10, 90)]]);
    await log('2026-12-11', legDay, strength, [['Leg Press', expandUniform(3, 5, 125)]]);
  });

  it('lists all entries newest first by default', async () => {
    const history = await getExerciseHistory(db, ex['Leg Press']);
    expect(history.map((h) => h.date)).toEqual(['2026-12-11', '2026-12-08', '2026-12-04', '2026-12-01']);
  });

  it('filters by workout type, or untyped only with null', async () => {
    expect((await getExerciseHistory(db, ex['Leg Press'], { workoutTypeId: strength })).map((h) => h.date)).toEqual([
      '2026-12-11',
      '2026-12-01',
    ]);
    expect((await getExerciseHistory(db, ex['Leg Press'], { workoutTypeId: null })).map((h) => h.date)).toEqual([
      '2026-12-08',
    ]);
  });

  it('respects the limit', async () => {
    expect(await getExerciseHistory(db, ex['Leg Press'], { limit: 2 })).toHaveLength(2);
  });
});

describe('getCalendarMonth', () => {
  it('returns the sessions of the month with label color and exercise count', async () => {
    await log('2026-11-30', legDay, strength, [['Squat', expandUniform(3, 5, 100)]]);
    await log('2026-12-01', legDay, strength, [
      ['Squat', expandUniform(3, 5, 100)],
      ['Leg Press', expandUniform(3, 12, 95)],
    ]);
    await log('2026-12-31', chestDay, null, [['Bench Press', expandUniform(3, 8, 80)]]);
    await log('2027-01-01', chestDay, null, [['Bench Press', expandUniform(3, 8, 80)]]);

    const month = await getCalendarMonth(db, 2026, 12);
    expect(month.map((s) => [s.date, s.dayLabelName, s.workoutTypeName, s.exerciseCount])).toEqual([
      ['2026-12-01', 'Leg Day', 'Strength', 2],
      ['2026-12-31', 'Chest + Forearms', null, 1],
    ]);
    expect(month[0].dayLabelColor).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it('new labels get an unused color', async () => {
    const used = new Set((await listDayLabels(db)).map((l) => l.color));
    const label = await createDayLabel(db, 'Full Body');
    expect(used.has(label.color)).toBe(false);
  });
});
