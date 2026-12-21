import { compareEntries, compareSets, epley1RM, topSet, totalVolume } from './compare';
import { expandUniform } from './sets';

describe('epley1RM', () => {
  it('matches the worked example from the research', () => {
    expect(epley1RM({ weightKg: 90, reps: 6 })).toBeCloseTo(108, 6);
    expect(epley1RM({ weightKg: 85, reps: 8 })).toBeCloseTo(107.667, 3);
  });
});

describe('compareSets', () => {
  it('90×6 → 85×8 is "about the same" (5 kg traded for 2 reps)', () => {
    const result = compareSets({ weightKg: 90, reps: 6 }, { weightKg: 85, reps: 8 });
    expect(result.metric).toBe('e1rm');
    expect(result.direction).toBe('same');
    expect(result.change).toBeCloseTo(-0.0031, 4);
  });

  it('same weight compares reps', () => {
    expect(compareSets({ weightKg: 90, reps: 6 }, { weightKg: 90, reps: 8 })).toMatchObject({
      metric: 'reps',
      direction: 'up',
      change: 2,
    });
    expect(compareSets({ weightKg: 90, reps: 8 }, { weightKg: 90, reps: 7 })).toMatchObject({
      metric: 'reps',
      direction: 'down',
      change: -1,
    });
    expect(compareSets({ weightKg: 90, reps: 8 }, { weightKg: 90, reps: 8 })).toMatchObject({
      metric: 'reps',
      direction: 'same',
      change: 0,
    });
  });

  it('same weight compares reps even above 12 reps', () => {
    expect(compareSets({ weightKg: 60, reps: 15 }, { weightKg: 60, reps: 16 })).toMatchObject({
      metric: 'reps',
      direction: 'up',
    });
  });

  it('heavier for the same reps is up, lighter is down', () => {
    expect(compareSets({ weightKg: 90, reps: 6 }, { weightKg: 92.5, reps: 6 }).direction).toBe('up');
    expect(compareSets({ weightKg: 90, reps: 6 }, { weightKg: 80, reps: 6 }).direction).toBe('down');
  });

  it('treats exactly ±2% as same and just over as a change', () => {
    // 1 rep: e1RM is proportional to weight, so 100 → 102 is exactly +2%.
    expect(compareSets({ weightKg: 100, reps: 1 }, { weightKg: 102, reps: 1 }).direction).toBe('same');
    expect(compareSets({ weightKg: 100, reps: 1 }, { weightKg: 98, reps: 1 }).direction).toBe('same');
    expect(compareSets({ weightKg: 100, reps: 1 }, { weightKg: 102.5, reps: 1 }).direction).toBe('up');
    expect(compareSets({ weightKg: 100, reps: 1 }, { weightKg: 97.5, reps: 1 }).direction).toBe('down');
  });

  it('switches to set volume when either set is above 12 reps', () => {
    const result = compareSets({ weightKg: 50, reps: 15 }, { weightKg: 55, reps: 14 });
    expect(result.metric).toBe('volume');
    expect(result.lastValue).toBe(750);
    expect(result.todayValue).toBe(770);
    expect(result.direction).toBe('up');

    expect(compareSets({ weightKg: 60, reps: 15 }, { weightKg: 65, reps: 12 })).toMatchObject({
      metric: 'volume',
      direction: 'down',
    });
  });

  it('uses e1RM at exactly 12 reps', () => {
    expect(compareSets({ weightKg: 95, reps: 12 }, { weightKg: 100, reps: 12 }).direction).toBe('up');
    expect(compareSets({ weightKg: 95, reps: 12 }, { weightKg: 100, reps: 11 }).metric).toBe('e1rm');
  });

  it('bodyweight (0 kg) to weighted is up with no percentage', () => {
    expect(compareSets({ weightKg: 0, reps: 10 }, { weightKg: 10, reps: 8 })).toMatchObject({
      direction: 'up',
      change: null,
    });
  });
});

describe('topSet', () => {
  it('picks the heaviest set', () => {
    expect(topSet([{ weightKg: 85, reps: 8 }, { weightKg: 90, reps: 6 }])).toEqual({ weightKg: 90, reps: 6 });
  });

  it('breaks weight ties by reps', () => {
    expect(
      topSet([
        { weightKg: 100, reps: 10 },
        { weightKg: 100, reps: 12 },
        { weightKg: 100, reps: 8 },
      ]),
    ).toEqual({ weightKg: 100, reps: 12 });
  });

  it('returns null for no sets', () => {
    expect(topSet([])).toBeNull();
  });
});

describe('compareEntries', () => {
  it('compares top sets and reports total volume separately', () => {
    const last = expandUniform(3, 12, 100);
    const today = [
      { weightKg: 100, reps: 12 },
      { weightKg: 100, reps: 12 },
      { weightKg: 100, reps: 10 },
    ];
    const result = compareEntries(last, today);
    expect(result?.top).toMatchObject({ metric: 'reps', direction: 'same' });
    expect(result?.volume).toMatchObject({ last: 3600, today: 3400, direction: 'down' });
  });

  it('Leg Press 95 → 100 kg for 3×12 is up', () => {
    const result = compareEntries(expandUniform(3, 12, 95), expandUniform(3, 12, 100));
    expect(result?.top.direction).toBe('up');
    expect(result?.volume.direction).toBe('up');
  });

  it('returns null when either side is empty', () => {
    expect(compareEntries([], expandUniform(3, 12, 100))).toBeNull();
    expect(compareEntries(expandUniform(3, 12, 100), [])).toBeNull();
  });

  it('totalVolume sums kg × reps', () => {
    expect(totalVolume([{ weightKg: 90, reps: 6 }, { weightKg: 85, reps: 8 }])).toBe(1220);
  });
});
