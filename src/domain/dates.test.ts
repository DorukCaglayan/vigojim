import { isLocalDate, monthRange, toLocalDate } from './dates';

describe('toLocalDate', () => {
  it('uses the local calendar day, even late at night', () => {
    expect(toLocalDate(new Date(2026, 11, 21, 23, 59))).toBe('2026-12-21');
    expect(toLocalDate(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
  });
});

describe('isLocalDate', () => {
  it.each(['2026-12-21', '2028-02-29'])('accepts %p', (value) => {
    expect(isLocalDate(value)).toBe(true);
  });

  it.each(['2026-02-30', '2026-13-01', '2026-1-1', '21.12.2026', ''])('rejects %p', (value) => {
    expect(isLocalDate(value)).toBe(false);
  });
});

describe('monthRange', () => {
  it('covers the whole month', () => {
    expect(monthRange(2026, 12)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthRange(2026, 2)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRange(2028, 2)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
