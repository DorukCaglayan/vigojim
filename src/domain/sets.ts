import { formatKg, MAX_REPS, MAX_WEIGHT_KG, roundKg } from './numbers';
import type { SetData } from './types';

export const MAX_SETS = 30;

export class InvalidSetsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSetsError';
  }
}

/** "3 × 12 @ 100 kg" → three identical sets. */
export function expandUniform(setCount: number, reps: number, weightKg: number): SetData[] {
  return Array.from({ length: setCount }, () => ({ weightKg, reps }));
}

export function isUniform(sets: readonly SetData[]): boolean {
  return sets.every((set) => set.weightKg === sets[0].weightKg && set.reps === sets[0].reps);
}

/**
 * Uniform sets → "3 × 12 @ 100 kg".
 * Mixed sets → "90×6, 85×8 kg".
 * Bodyweight exercises without added weight → "3 × 8 @ BW".
 */
export function summarizeSets(
  sets: readonly SetData[],
  options: { perHand?: boolean; bodyweight?: boolean } = {},
): string {
  if (sets.length === 0) return '';
  const unit = options.perHand ? 'kg (per hand)' : 'kg';
  const weight = (kg: number) => (options.bodyweight && kg === 0 ? 'BW' : formatKg(kg));
  if (isUniform(sets)) {
    const load = options.bodyweight && sets[0].weightKg === 0 ? 'BW' : `${formatKg(sets[0].weightKg)} ${unit}`;
    return `${sets.length} × ${sets[0].reps} @ ${load}`;
  }
  const allBodyweight = options.bodyweight && sets.every((set) => set.weightKg === 0);
  return `${sets.map((set) => `${weight(set.weightKg)}×${set.reps}`).join(', ')}${allBodyweight ? '' : ` ${unit}`}`;
}

/** Throws `InvalidSetsError` on bad input; returns the sets with weights rounded to 0.01 kg. */
export function normalizeSets(sets: readonly SetData[]): SetData[] {
  if (sets.length === 0) throw new InvalidSetsError('An exercise needs at least one set.');
  if (sets.length > MAX_SETS) throw new InvalidSetsError(`At most ${MAX_SETS} sets per exercise.`);
  return sets.map((set, index) => {
    const n = index + 1;
    if (!Number.isFinite(set.weightKg) || set.weightKg < 0 || set.weightKg > MAX_WEIGHT_KG) {
      throw new InvalidSetsError(`Set ${n}: weight must be between 0 and ${MAX_WEIGHT_KG} kg.`);
    }
    if (!Number.isInteger(set.reps) || set.reps < 1 || set.reps > MAX_REPS) {
      throw new InvalidSetsError(`Set ${n}: reps must be a whole number between 1 and ${MAX_REPS}.`);
    }
    return { weightKg: roundKg(set.weightKg), reps: set.reps };
  });
}
