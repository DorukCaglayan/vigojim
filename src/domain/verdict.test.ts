import { compareSets } from './compare';
import { comparisonLine, formatSet, isSuspiciousWeight, verdictLabel } from './verdict';

const label = (last: [number, number], today: [number, number]) =>
  verdictLabel(compareSets({ weightKg: last[0], reps: last[1] }, { weightKg: today[0], reps: today[1] }));

describe('verdictLabel', () => {
  it('same weight: rep difference, singular for one rep', () => {
    expect(label([45, 10], [45, 12])).toEqual({ direction: 'up', arrow: '↑', text: '+2 reps' });
    expect(label([45, 10], [45, 9])).toEqual({ direction: 'down', arrow: '↓', text: '−1 rep' });
    expect(label([45, 10], [45, 10])).toEqual({ direction: 'same', arrow: '=', text: 'same' });
  });

  it('different weight, same reps: weight difference', () => {
    expect(label([95, 12], [100, 12])).toEqual({ direction: 'up', arrow: '↑', text: '+5 kg' });
    expect(label([14, 10], [16, 10]).text).toBe('+2 kg');
    expect(label([90, 6], [87.5, 6]).text).toBe('−2.5 kg');
  });

  it('a small jump at the same reps is "+2.5 kg", not "≈ same"', () => {
    expect(label([150, 5], [152.5, 5])).toEqual({ direction: 'up', arrow: '↑', text: '+2.5 kg' });
    expect(label([152.5, 5], [150, 5])).toEqual({ direction: 'down', arrow: '↓', text: '−2.5 kg' });
    expect(label([100, 15], [101, 15])).toEqual({ direction: 'up', arrow: '↑', text: '+1 kg' });
  });

  it('different weight and reps: percent of estimated 1RM', () => {
    expect(label([80, 8], [85, 7])).toEqual({ direction: 'up', arrow: '↑', text: '+3% est. 1RM' });
  });

  it('inside the ±2% band: ≈ same', () => {
    expect(label([90, 6], [85, 8])).toEqual({ direction: 'same', arrow: '≈', text: 'same' });
  });

  it('above 12 reps: percent of volume', () => {
    expect(label([25, 15], [27.5, 13])).toEqual({ direction: 'down', arrow: '↓', text: '−5% volume' });
  });

  it('from bodyweight to added weight', () => {
    expect(label([0, 8], [10, 8]).text).toBe('+10 kg');
  });
});

describe('comparisonLine', () => {
  it('always shows the raw numbers', () => {
    const c = compareSets({ weightKg: 90, reps: 6 }, { weightKg: 85, reps: 8 });
    expect(comparisonLine(c)).toBe('Last 90×6 → Today 85×8 · ≈ same');
  });

  it('writes BW for bodyweight exercises without added weight', () => {
    const c = compareSets({ weightKg: 0, reps: 8 }, { weightKg: 0, reps: 8 });
    expect(comparisonLine(c, { bodyweight: true })).toBe('Last BW×8 → Today BW×8 · = same');
    expect(formatSet({ weightKg: 2.5, reps: 8 }, { bodyweight: true })).toBe('2.5×8');
  });
});

describe('isSuspiciousWeight', () => {
  it('flags at 1.5× and 0.5× of last time', () => {
    expect(isSuspiciousWeight(95, 950)).toBe(true);
    expect(isSuspiciousWeight(100, 150)).toBe(true);
    expect(isSuspiciousWeight(100, 145)).toBe(false);
    expect(isSuspiciousWeight(100, 50)).toBe(true);
    expect(isSuspiciousWeight(100, 60)).toBe(false);
  });

  it('never flags without a previous weight', () => {
    expect(isSuspiciousWeight(0, 20)).toBe(false);
  });
});

describe('verdict details', () => {
  it('a bodyweight trade-off reads "different load"', () => {
    expect(label([0, 12], [2.5, 3])).toEqual({ direction: 'same', arrow: '≈', text: 'different load' });
  });

  it('keeps a decimal when the percentage would round into the ±2% band', () => {
    expect(label([100, 6], [105, 5])).toEqual({ direction: 'up', arrow: '↑', text: '+2.1% est. 1RM' });
  });

  it('rounds gains and losses of the same size the same way', () => {
    // Volume 400 → 410 is +2.5%, 410 → 400 is −2.4%; 1000 → 975 is −2.5%.
    expect(label([20, 20], [41, 10]).text).toBe('+3% volume');
    expect(label([40, 25], [65, 15]).text).toBe('−3% volume');
  });
});
