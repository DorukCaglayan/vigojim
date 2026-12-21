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

  it('heavier with the same or more reps is always up, even inside the ±2% band', () => {
    // e1RM says +1.7% here, which alone would be "≈ same".
    expect(compareSets({ weightKg: 150, reps: 5 }, { weightKg: 152.5, reps: 5 })).toMatchObject({
      metric: 'e1rm',
      direction: 'up',
    });
    expect(compareSets({ weightKg: 150, reps: 5 }, { weightKg: 151, reps: 6 }).direction).toBe('up');
    expect(compareSets({ weightKg: 100, reps: 15 }, { weightKg: 101, reps: 15 })).toMatchObject({
      metric: 'volume',
      direction: 'up',
    });
  });

  it('lighter with the same or fewer reps is always down', () => {
    expect(compareSets({ weightKg: 152.5, reps: 5 }, { weightKg: 150, reps: 5 }).direction).toBe('down');
    expect(compareSets({ weightKg: 151, reps: 6 }, { weightKg: 150, reps: 5 }).direction).toBe('down');
  });

  it('a weight/reps trade-off uses the ±2% band (inclusive)', () => {
    // +1.3% e1RM: heavier but one rep fewer.
    expect(compareSets({ weightKg: 100, reps: 8 }, { weightKg: 104, reps: 7 }).direction).toBe('same');
    // +2.2% e1RM.
    expect(compareSets({ weightKg: 100, reps: 8 }, { weightKg: 105, reps: 7 }).direction).toBe('up');
    // −5.3% e1RM: lighter but two reps more.
    expect(compareSets({ weightKg: 100, reps: 8 }, { weightKg: 90, reps: 10 }).direction).toBe('down');
    // Volume 1000 → 1020 is exactly +2%.
    expect(compareSets({ weightKg: 40, reps: 25 }, { weightKg: 60, reps: 17 })).toMatchObject({
      metric: 'volume',
      direction: 'same',
    });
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

  it('bodyweight (0 kg) to weighted at the same reps is up with no percentage', () => {
    expect(compareSets({ weightKg: 0, reps: 10 }, { weightKg: 10, reps: 10 })).toMatchObject({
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

describe('bodyweight sets (0 kg)', () => {
  it('adding weight at the same reps is up', () => {
    expect(compareSets({ weightKg: 0, reps: 8 }, { weightKg: 2.5, reps: 8 }).direction).toBe('up');
  });

  it('a trade-off against a bodyweight set has no verdict instead of a fake percentage', () => {
    expect(compareSets({ weightKg: 0, reps: 12 }, { weightKg: 2.5, reps: 3 })).toMatchObject({
      metric: 'load',
      direction: 'same',
      change: null,
    });
    expect(compareSets({ weightKg: 5, reps: 8 }, { weightKg: 0, reps: 12 }).metric).toBe('load');
    expect(compareSets({ weightKg: 10, reps: 5 }, { weightKg: 0, reps: 20 }).metric).toBe('load');
  });

  it('dropping the weight and doing fewer reps is still down', () => {
    expect(compareSets({ weightKg: 5, reps: 8 }, { weightKg: 0, reps: 6 }).direction).toBe('down');
  });
});
