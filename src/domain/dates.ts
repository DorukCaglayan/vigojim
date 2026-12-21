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

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local midnight of a `YYYY-MM-DD` date. */
export function fromLocalDate(value: LocalDate): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** "Mon, Dec 21" */
export function formatDay(value: LocalDate): string {
  const date = fromLocalDate(value);
  return `${WEEKDAYS[date.getDay()].slice(0, 3)}, ${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** "Dec 14" */
export function formatShortDay(value: LocalDate): string {
  const date = fromLocalDate(value);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** "Monday" */
export function weekdayName(value: LocalDate): string {
  return WEEKDAYS[fromLocalDate(value).getDay()];
}

export function addDays(value: LocalDate, days: number): LocalDate {
  const date = fromLocalDate(value);
  date.setDate(date.getDate() + days);
  return toLocalDate(date);
}

/** "December 2026" */
export function formatMonth(year: number, month: number): string {
  return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month - 1]} ${year}`;
}

/** First and last day of a month, `month` is 1–12. */
export function monthRange(year: number, month: number): { from: LocalDate; to: LocalDate } {
  return {
    from: toLocalDate(new Date(year, month - 1, 1)),
    to: toLocalDate(new Date(year, month, 0)),
  };
}
