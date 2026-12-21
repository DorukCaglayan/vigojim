import type { ExerciseLookup, PastEntry } from '../db/history';
import type { EntryComparison } from '../domain/compare';
import { formatDay, formatShortDay } from '../domain/dates';
import { summarizeSets } from '../domain/sets';
import type { Exercise, SetData } from '../domain/types';
import { formatSet, verdictLabel, type VerdictLabel } from '../domain/verdict';

type ExerciseLike = Pick<Exercise, 'perHand' | 'equipment'>;

export function describeSets(exercise: ExerciseLike, sets: readonly SetData[]): string {
  return summarizeSets(sets, { perHand: exercise.perHand, bodyweight: exercise.equipment === 'bodyweight' });
}

/** Chip verdict; `null` = Baseline (nothing earlier in this day label + type). */
export function verdictOf(lookup: ExerciseLookup): VerdictLabel | null {
  return lookup.kind === 'compared' && lookup.comparison ? verdictLabel(lookup.comparison.top) : null;
}

/** "Last 95×12 → Today 100×12" */
export function rawLine(exercise: ExerciseLike, comparison: EntryComparison): string {
  const options = { bodyweight: exercise.equipment === 'bodyweight' };
  return `Last ${formatSet(comparison.top.last, options)} → Today ${formatSet(comparison.top.today, options)}`;
}

/** "Strength · Mon, Dec 14" / "No type · Mon, Dec 14" */
export function whenAndType(entry: PastEntry): string {
  return `${entry.workoutTypeName ?? 'No type'} · ${formatDay(entry.date)}`;
}

/** Grey line under a not-yet-logged exercise. */
export function lastTimeLine(exercise: ExerciseLike, lookup: ExerciseLookup): string {
  if (lookup.kind === 'compared') return `Last time: ${describeSets(exercise, lookup.lastTime.sets)}`;
  if (lookup.kind === 'reference') {
    return `Ref: ${lookup.reference.workoutTypeName ?? 'No type'} · ${formatShortDay(lookup.reference.date)} · ${describeSets(exercise, lookup.reference.sets)}`;
  }
  return 'First time';
}

const EQUIPMENT_LABEL: Record<Exercise['equipment'], string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbell',
  machine: 'Machine',
  cable: 'Cable',
  bodyweight: 'Bodyweight',
  other: 'Other',
};

export function equipmentLabel(exercise: ExerciseLike): string {
  return EQUIPMENT_LABEL[exercise.equipment];
}

/** "Leg Day · Strength" */
export function scopeTitle(dayLabelName: string, workoutTypeName: string | null): string {
  return workoutTypeName ? `${dayLabelName} · ${workoutTypeName}` : dayLabelName;
}
