import type { SetData } from './types';

export type Direction = 'up' | 'same' | 'down';
export type Metric = 'reps' | 'e1rm' | 'volume';

/** Relative differences within ±2% count as "same". */
export const SAME_BAND = 0.02;
/** Epley gets unreliable above this; heavier-rep sets are compared by volume instead. */
export const E1RM_MAX_REPS = 12;

const EPSILON = 1e-9;

export interface SetComparison {
  direction: Direction;
  metric: Metric;
  last: SetData;
  today: SetData;
  lastValue: number;
  todayValue: number;
  /**
   * `reps`: rep difference (today − last).
   * `e1rm` / `volume`: relative change (0.05 = +5%), or `null` when last time's value was 0.
   */
  change: number | null;
}

export interface VolumeComparison {
  direction: Direction;
  last: number;
  today: number;
  change: number | null;
}

export interface EntryComparison {
  top: SetComparison;
  volume: VolumeComparison;
}

export function epley1RM(set: SetData): number {
  return set.weightKg * (1 + set.reps / 30);
}

export function setVolume(set: SetData): number {
  return set.weightKg * set.reps;
}

export function totalVolume(sets: readonly SetData[]): number {
  return sets.reduce((sum, set) => sum + setVolume(set), 0);
}

/** Heaviest set; ties go to the set with more reps. */
export function topSet(sets: readonly SetData[]): SetData | null {
  let best: SetData | null = null;
  for (const set of sets) {
    if (
      best === null ||
      set.weightKg > best.weightKg + EPSILON ||
      (sameWeight(set.weightKg, best.weightKg) && set.reps > best.reps)
    ) {
      best = set;
    }
  }
  return best;
}

/**
 * Same weight → compare reps.
 * Heavier with at least as many reps → always up; lighter with no more reps → always down,
 * even inside the ±2% band (150×5 → 152.5×5 is "+2.5 kg", not "≈ same").
 * Otherwise (a weight/reps trade-off) → Epley e1RM, or set volume when either set is above 12 reps.
 */
export function compareSets(last: SetData, today: SetData): SetComparison {
  if (sameWeight(last.weightKg, today.weightKg)) {
    const change = today.reps - last.reps;
    return {
      direction: change > 0 ? 'up' : change < 0 ? 'down' : 'same',
      metric: 'reps',
      last,
      today,
      lastValue: last.reps,
      todayValue: today.reps,
      change,
    };
  }

  const useE1RM = last.reps <= E1RM_MAX_REPS && today.reps <= E1RM_MAX_REPS;
  const measure = useE1RM ? epley1RM : setVolume;
  const lastValue = measure(last);
  const todayValue = measure(today);
  const { direction: banded, change } = relative(lastValue, todayValue);
  const heavier = today.weightKg > last.weightKg;
  const direction: Direction =
    heavier && today.reps >= last.reps ? 'up' : !heavier && today.reps <= last.reps ? 'down' : banded;
  return { direction, metric: useE1RM ? 'e1rm' : 'volume', last, today, lastValue, todayValue, change };
}

/** Returns `null` when either side has no sets. */
export function compareEntries(
  lastSets: readonly SetData[],
  todaySets: readonly SetData[],
): EntryComparison | null {
  const lastTop = topSet(lastSets);
  const todayTop = topSet(todaySets);
  if (!lastTop || !todayTop) return null;

  const lastVolume = totalVolume(lastSets);
  const todayVolume = totalVolume(todaySets);
  return {
    top: compareSets(lastTop, todayTop),
    volume: { ...relative(lastVolume, todayVolume), last: lastVolume, today: todayVolume },
  };
}

function sameWeight(a: number, b: number): boolean {
  return Math.abs(a - b) < EPSILON;
}

function relative(last: number, today: number): { direction: Direction; change: number | null } {
  if (last === 0) {
    return { direction: today > 0 ? 'up' : 'same', change: null };
  }
  const change = (today - last) / last;
  if (Math.abs(change) <= SAME_BAND + EPSILON) return { direction: 'same', change };
  return { direction: change > 0 ? 'up' : 'down', change };
}
