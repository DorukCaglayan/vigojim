import type { LocalDate } from './types';

/**
 * Local calendar date of `date`. Never use `toISOString()` for this: it is UTC,
 * so a late-night workout in Türkiye (UTC+3) would land on the next day.
 */
export function toLocalDate(date: Date): LocalDate {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isLocalDate(value: string): value is LocalDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** First and last day of a month, `month` is 1–12. */
export function monthRange(year: number, month: number): { from: LocalDate; to: LocalDate } {
  return {
    from: toLocalDate(new Date(year, month - 1, 1)),
    to: toLocalDate(new Date(year, month, 0)),
  };
}
