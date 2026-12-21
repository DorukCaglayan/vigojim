import { DEFAULT_WEIGHT_STEP_KG } from '../domain/numbers';
import type { Equipment } from '../domain/types';
import type { Db } from './types';

/** Values are stored as JSON text under these keys. */
export const SETTING_KEYS = {
  lastBackupAt: 'last_backup_at',
  backupNudgeSnoozedAt: 'backup_nudge_snoozed_at',
  stepSizes: 'step_sizes',
  showVolumeLine: 'show_volume_line',
  theme: 'theme',
} as const;

export type Theme = 'dark' | 'light' | 'system';

export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)],
  );
}

/** Step size per equipment for the ± buttons: Settings overrides on top of the defaults. */
export async function getStepSizes(db: Db): Promise<Record<Equipment, number>> {
  const saved = await getSetting<Partial<Record<Equipment, number>>>(db, SETTING_KEYS.stepSizes, {});
  return { ...DEFAULT_WEIGHT_STEP_KG, ...saved };
}

export async function setStepSize(db: Db, equipment: Equipment, stepKg: number): Promise<void> {
  if (!(stepKg > 0)) throw new Error('Step size must be above 0 kg.');
  await db.withTransactionAsync(async (tx) => {
    const saved = await getSetting<Partial<Record<Equipment, number>>>(tx, SETTING_KEYS.stepSizes, {});
    await setSetting(tx, SETTING_KEYS.stepSizes, { ...saved, [equipment]: stepKg });
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Amber dot on the gear and in Settings. */
export const BACKUP_WARN_AFTER_DAYS = 14;
/** Nudge card on Today. */
export const BACKUP_NUDGE_AFTER_DAYS = 30;
export const BACKUP_NUDGE_MIN_WORKOUTS = 5;
/** "Later" on the nudge hides it for this long. */
export const BACKUP_NUDGE_SNOOZE_DAYS = 7;

export interface BackupStatus {
  lastBackupAt: string | null;
  workoutCount: number;
  /** Never backed up (with something to back up), or the last backup is over 14 days old. */
  needsAttention: boolean;
  showNudge: boolean;
}

export async function getBackupStatus(db: Db, now: Date): Promise<BackupStatus> {
  const lastBackupAt = await getSetting<string | null>(db, SETTING_KEYS.lastBackupAt, null);
  const snoozedAt = await getSetting<string | null>(db, SETTING_KEYS.backupNudgeSnoozedAt, null);
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM sessions s WHERE EXISTS (SELECT 1 FROM entries e WHERE e.session_id = s.id)',
    [],
  );
  const workoutCount = row?.n ?? 0;

  const daysSince = (iso: string | null) => (iso ? (now.getTime() - Date.parse(iso)) / DAY_MS : Infinity);
  const backupAge = daysSince(lastBackupAt);
  return {
    lastBackupAt,
    workoutCount,
    needsAttention: workoutCount > 0 && backupAge > BACKUP_WARN_AFTER_DAYS,
    showNudge:
      workoutCount >= BACKUP_NUDGE_MIN_WORKOUTS &&
      backupAge > BACKUP_NUDGE_AFTER_DAYS &&
      daysSince(snoozedAt) > BACKUP_NUDGE_SNOOZE_DAYS,
  };
}

/** Call only after the share sheet reports the file was actually saved. */
export async function markBackedUp(db: Db, at: Date): Promise<void> {
  await setSetting(db, SETTING_KEYS.lastBackupAt, at.toISOString());
}

export async function snoozeBackupNudge(db: Db, at: Date): Promise<void> {
  await setSetting(db, SETTING_KEYS.backupNudgeSnoozedAt, at.toISOString());
}
