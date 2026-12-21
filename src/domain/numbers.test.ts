import { formatKg, parseDecimal, parseReps, stepWeight, weightStepFor } from './numbers';

describe('parseDecimal', () => {
  it.each([
    ['92.5', 92.5],
    ['92,5', 92.5],
    [' 100 ', 100],
    ['0', 0],
    ['.5', 0.5],
    ['92.', 92],
    ['92,', 92],
  ])('parses %p', (input, expected) => {
    expect(parseDecimal(input)).toBe(expected);
  });

  it.each(['', 'abc', '-5', '1.2.3', '1,2,3', '1e3', '9 2'])('rejects %p', (input) => {
    expect(parseDecimal(input)).toBeNull();
  });
});

describe('parseReps', () => {
  it('accepts whole numbers from 1 to 100', () => {
    expect(parseReps('12')).toBe(12);
    expect(parseReps(' 1 ')).toBe(1);
    expect(parseReps('100')).toBe(100);
  });

  it.each(['0', '101', '7.5', '-3', '', 'x'])('rejects %p', (input) => {
    expect(parseReps(input)).toBeNull();
  });
});

describe('stepWeight', () => {
  it('does not drift with floating point', () => {
    expect(stepWeight(0.1, 0.2, 1)).toBe(0.3);
    expect(stepWeight(92.5, 2.5, 1)).toBe(95);
  });

  it('never goes below zero', () => {
    expect(stepWeight(1, 2.5, -1)).toBe(0);
  });
});

describe('weightStepFor', () => {
  it('uses the equipment default unless the exercise overrides it', () => {
    expect(weightStepFor({ equipment: 'barbell', weightStepKg: null })).toBe(2.5);
    expect(weightStepFor({ equipment: 'dumbbell', weightStepKg: null })).toBe(2);
    expect(weightStepFor({ equipment: 'machine', weightStepKg: null })).toBe(5);
    expect(weightStepFor({ equipment: 'machine', weightStepKg: 7 })).toBe(7);
  });
});

describe('formatKg', () => {
  it('drops trailing zeros', () => {
    expect(formatKg(100)).toBe('100');
    expect(formatKg(92.5)).toBe('92.5');
    expect(formatKg(1.25)).toBe('1.25');
  });
});
