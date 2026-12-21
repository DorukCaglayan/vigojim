import type { Equipment } from './types';

export const DEFAULT_WEIGHT_STEP_KG: Record<Equipment, number> = {
  barbell: 2.5,
  dumbbell: 2,
  machine: 5,
  cable: 2.5,
  bodyweight: 2.5,
  other: 2.5,
};

export const MAX_WEIGHT_KG = 1000;
export const MAX_REPS = 100;

/**
 * Accepts both "92.5" and "92,5" (and a trailing separator while typing, "92.").
 * Returns `null` for anything that is not a non-negative number.
 */
export function parseDecimal(input: string): number | null {
  const normalized = input.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(normalized)) return null;
  return Number(normalized);
}

export function parseReps(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const reps = Number(trimmed);
  return reps >= 1 && reps <= MAX_REPS ? reps : null;
}

/** Rounds to 2 decimals so repeated ± steps never drift (e.g. 0.1 + 0.2). */
export function roundKg(value: number): number {
  return Math.round(value * 100) / 100;
}

export function weightStepFor(exercise: { equipment: Equipment; weightStepKg: number | null }): number {
  return exercise.weightStepKg ?? DEFAULT_WEIGHT_STEP_KG[exercise.equipment];
}

export function stepWeight(currentKg: number, stepKg: number, direction: 1 | -1): number {
  return Math.min(MAX_WEIGHT_KG, Math.max(0, roundKg(currentKg + direction * stepKg)));
}

/** 92.5 → "92.5", 100 → "100". */
export function formatKg(value: number): string {
  return String(roundKg(value));
}
