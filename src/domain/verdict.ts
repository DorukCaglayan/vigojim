import type { SetComparison } from './compare';
import { formatKg } from './numbers';
import type { SetData } from './types';

export interface VerdictLabel {
  direction: 'up' | 'same' | 'down';
  /** `=` when nothing changed, `≈` when the change is inside the ±2% band. */
  arrow: '↑' | '↓' | '=' | '≈';
  /** "+2 reps", "+5 kg", "+4% est. 1RM", "−5% volume", "same". */
  text: string;
}

const MINUS = '−';

function sign(value: number): string {
  return value > 0 ? '+' : MINUS;
}

/** Chip copy for a comparison: arrow + sign + word, never just a color. */
export function verdictLabel(comparison: SetComparison): VerdictLabel {
  const { direction, metric, last, today, change } = comparison;

  if (metric === 'reps') {
    const reps = change ?? 0;
    if (reps === 0) return { direction: 'same', arrow: '=', text: 'same' };
    const unit = Math.abs(reps) === 1 ? 'rep' : 'reps';
    return { direction, arrow: reps > 0 ? '↑' : '↓', text: `${sign(reps)}${Math.abs(reps)} ${unit}` };
  }

  if (metric === 'load') return { direction: 'same', arrow: '≈', text: 'different load' };
  if (direction === 'same') return { direction, arrow: '≈', text: 'same' };
  const arrow = direction === 'up' ? '↑' : '↓';

  // Same reps (or nothing to take a percentage of): the weight change says it best.
  if (change === null || last.reps === today.reps) {
    const kg = today.weightKg - last.weightKg;
    return { direction, arrow, text: `${sign(kg)}${formatKg(Math.abs(kg))} kg` };
  }
  // Round the size, not the signed value, so −2.5% and +2.5% read the same. Anything
  // that would round to 2% or less keeps a decimal, so it never looks like the "same" band.
  const magnitude = Math.abs(change) * 100;
  const shown = Math.round(magnitude) <= 2 ? magnitude.toFixed(1) : String(Math.round(magnitude));
  const what = metric === 'e1rm' ? 'est. 1RM' : 'volume';
  return { direction, arrow, text: `${sign(change)}${shown}% ${what}` };
}

/** "100×5", or "BW×8" for bodyweight exercises with no added weight. */
export function formatSet(set: SetData, options: { bodyweight?: boolean } = {}): string {
  const weight = options.bodyweight && set.weightKg === 0 ? 'BW' : formatKg(set.weightKg);
  return `${weight}×${set.reps}`;
}

/** "Last 90×6 → Today 85×8 · ≈ same" — the one-line form for history rows and VoiceOver. */
export function comparisonLine(comparison: SetComparison, options: { bodyweight?: boolean } = {}): string {
  const { arrow, text } = verdictLabel(comparison);
  return `Last ${formatSet(comparison.last, options)} → Today ${formatSet(comparison.today, options)} · ${arrow} ${text}`;
}

/** Amber "Typo?" warning: at least 1.5× or at most 0.5× last time's weight. Never blocks saving. */
export function isSuspiciousWeight(lastKg: number, todayKg: number): boolean {
  if (lastKg <= 0) return false;
  return todayKg >= lastKg * 1.5 || todayKg <= lastKg * 0.5;
}
