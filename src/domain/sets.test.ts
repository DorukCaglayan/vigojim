import { expandUniform, InvalidSetsError, normalizeSets, summarizeSets } from './sets';

describe('summarizeSets', () => {
  it('writes uniform sets as "sets × reps @ weight"', () => {
    expect(summarizeSets(expandUniform(3, 12, 100))).toBe('3 × 12 @ 100 kg');
  });

  it('marks per-hand weights', () => {
    expect(summarizeSets(expandUniform(3, 8, 20), { perHand: true })).toBe('3 × 8 @ 20 kg (per hand)');
  });

  it('lists mixed sets one by one', () => {
    expect(
      summarizeSets([
        { weightKg: 90, reps: 6 },
        { weightKg: 85, reps: 8 },
      ]),
    ).toBe('90×6, 85×8 kg');
  });

  it('is empty for no sets', () => {
    expect(summarizeSets([])).toBe('');
  });
});

describe('normalizeSets', () => {
  it('rounds weights to 0.01 kg', () => {
    expect(normalizeSets([{ weightKg: 92.499999, reps: 5 }])).toEqual([{ weightKg: 92.5, reps: 5 }]);
  });

  it.each([
    [[], 'at least one set'],
    [[{ weightKg: -1, reps: 5 }], 'Set 1: weight'],
    [[{ weightKg: Number.NaN, reps: 5 }], 'Set 1: weight'],
    [[{ weightKg: 1001, reps: 5 }], 'Set 1: weight'],
    [[{ weightKg: 100, reps: 5 }, { weightKg: 100, reps: 0 }], 'Set 2: reps'],
    [[{ weightKg: 100, reps: 7.5 }], 'Set 1: reps'],
  ])('rejects %p', (sets, message) => {
    expect(() => normalizeSets(sets)).toThrow(InvalidSetsError);
    expect(() => normalizeSets(sets)).toThrow(message);
  });
});
