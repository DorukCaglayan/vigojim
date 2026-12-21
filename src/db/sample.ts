import { addDays } from '../domain/dates';
import { expandUniform } from '../domain/sets';
import type { LocalDate, SetData } from '../domain/types';
import { createDayLabel, listExercises, listWorkoutTypes, updateExercise } from './catalog';
import { createSession, saveEntry } from './sessions';
import type { Db } from './types';

type Workout = [daysAgo: number, label: string, type: 'Strength' | 'Hypertrophy' | null, exercises: [string, SetData[]][]];

/** Two weeks of plausible history, so "Load last" and verdicts can be tried right away. */
const SAMPLE: Workout[] = [
  [14, 'Leg Day', 'Strength', [['Squat', expandUniform(3, 5, 97.5)], ['Leg Press', expandUniform(3, 12, 90)], ['Lying Leg Curl', expandUniform(3, 10, 42.5)]]],
  [11, 'Chest + Forearms', 'Hypertrophy', [['Bench Press', [{ weightKg: 87.5, reps: 6 }, { weightKg: 87.5, reps: 6 }, { weightKg: 85, reps: 6 }]], ['Incline Dumbbell Press', expandUniform(3, 8, 18)], ['Wrist Curl', expandUniform(3, 15, 25)]]],
  [9, 'Back + Biceps', 'Hypertrophy', [['Lat Pulldown', expandUniform(3, 10, 60)], ['Seated Cable Row', expandUniform(3, 10, 55)], ['Dumbbell Curl', expandUniform(3, 10, 14)], ['Pull-Up', expandUniform(3, 8, 0)]]],
  [7, 'Leg Day', 'Strength', [['Squat', expandUniform(3, 5, 100)], ['Leg Press', expandUniform(3, 12, 95)], ['Lying Leg Curl', expandUniform(3, 10, 45)], ['Standing Calf Raise', expandUniform(3, 15, 60)]]],
  [4, 'Chest + Forearms', 'Hypertrophy', [['Bench Press', expandUniform(3, 6, 90)], ['Incline Dumbbell Press', expandUniform(3, 8, 20)], ['Wrist Curl', expandUniform(3, 15, 25)]]],
  [2, 'Back + Biceps', 'Hypertrophy', [['Lat Pulldown', expandUniform(3, 10, 60)], ['Seated Cable Row', expandUniform(3, 10, 55)], ['Dumbbell Curl', expandUniform(3, 10, 14)], ['Pull-Up', expandUniform(3, 9, 0)]]],
];

/** Development only (Expo Go): never shown in a TestFlight build. */
export async function loadSampleHistory(db: Db, today: LocalDate): Promise<void> {
  const exercises = new Map((await listExercises(db)).map((e) => [e.name, e.id]));
  const types = new Map((await listWorkoutTypes(db)).map((t) => [t.name, t.id]));
  const labels = new Map<string, number>();
  for (const [, label] of SAMPLE) {
    if (!labels.has(label)) labels.set(label, (await createDayLabel(db, label)).id);
  }
  for (const [daysAgo, label, type, entries] of SAMPLE) {
    const session = await createSession(db, {
      date: addDays(today, -daysAgo),
      dayLabelId: labels.get(label)!,
      workoutTypeId: type ? types.get(type)! : null,
    });
    for (const [name, sets] of entries) await saveEntry(db, session.id, exercises.get(name)!, sets);
  }
  await updateExercise(db, exercises.get('Leg Press')!, { note: 'Seat 4 · back pad 2nd hole' });
}
