import { toLocalDate } from '../domain/dates';
import { nameKey } from '../domain/text';
import { SCHEMA_VERSION } from './migrations';
import type { Db, SqlValue } from './types';

export const BACKUP_FORMAT = 'vigojim-backup';
export const BACKUP_FORMAT_VERSION = 1;

/**
 * Tables in foreign-key order (parents first) with the exact columns that are
 * backed up. Restore only ever uses these names, never keys from the file.
 */
const TABLES = {
  day_labels: ['id', 'name', 'color', 'sort_order', 'archived'],
  workout_types: ['id', 'name', 'sort_order', 'archived'],
  exercises: ['id', 'name', 'muscle_group', 'equipment', 'per_hand', 'weight_step_kg', 'note', 'is_custom', 'archived'],
  exercise_aliases: ['id', 'exercise_id', 'alias'],
  sessions: ['id', 'date', 'day_label_id', 'workout_type_id', 'created_at', 'updated_at'],
  entries: ['id', 'session_id', 'exercise_id', 'position'],
  sets: ['id', 'entry_id', 'position', 'weight_kg', 'reps'],
  planned_exercises: ['session_id', 'exercise_id', 'position', 'skipped', 'created_at'],
  settings: ['key', 'value'],
} as const;

type TableName = keyof typeof TABLES;
const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export type BackupRow = Record<string, SqlValue>;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  schemaVersion: number;
  exportedAt: string;
  tables: Record<TableName, BackupRow[]>;
}

export class BackupFormatError extends Error {
  constructor(message = "This file isn't a vigojim backup.") {
    super(message);
    this.name = 'BackupFormatError';
  }
}

export function backupFileName(date: Date, kind: 'backup' | 'before-restore' = 'backup'): string {
  return `vigojim-${kind}-${toLocalDate(date)}.json`;
}

/** `name_key` is derived from `name`, so it is not stored in the file but rebuilt on restore. */
const DERIVED_NAME_KEY: ReadonlySet<TableName> = new Set(['day_labels', 'workout_types', 'exercises']);

/** Reads every table in one transaction, so the file is a consistent snapshot. */
export async function createBackup(db: Db, now: Date): Promise<Backup> {
  const tables = {} as Record<TableName, BackupRow[]>;
  await db.withTransactionAsync(async (tx) => {
    for (const table of TABLE_NAMES) {
      tables[table] = await tx.getAllAsync<BackupRow>(`SELECT ${TABLES[table].join(', ')} FROM ${table}`, []);
    }
  });
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    tables,
  };
}

export function serializeBackup(backup: Backup): string {
  return JSON.stringify(backup);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates the file's shape. Throws `BackupFormatError` with a user-facing message. */
export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupFormatError();
  }
  if (!isRecord(data) || data.format !== BACKUP_FORMAT || !isRecord(data.tables)) throw new BackupFormatError();
  if (data.formatVersion !== BACKUP_FORMAT_VERSION || typeof data.schemaVersion !== 'number') {
    throw new BackupFormatError('This backup was made by a different version of vigojim.');
  }
  if (data.schemaVersion > SCHEMA_VERSION) {
    throw new BackupFormatError('This backup is from a newer version of vigojim. Update the app first.');
  }
  // Older schemas will need an upgrade step here once a second migration exists.
  if (data.schemaVersion < SCHEMA_VERSION) {
    throw new BackupFormatError('This backup is from an older version of vigojim and cannot be restored yet.');
  }
  if (typeof data.exportedAt !== 'string') throw new BackupFormatError();

  const tables = {} as Record<TableName, BackupRow[]>;
  for (const table of TABLE_NAMES) {
    const rows = data.tables[table];
    if (!Array.isArray(rows)) throw new BackupFormatError();
    tables[table] = rows.map((row) => {
      if (!isRecord(row)) throw new BackupFormatError();
      const clean: BackupRow = {};
      for (const column of TABLES[table]) {
        const value = row[column] ?? null;
        if (value !== null && typeof value !== 'string' && typeof value !== 'number') throw new BackupFormatError();
        clean[column] = value;
      }
      return clean;
    });
  }
  return {
    format: BACKUP_FORMAT,
    formatVersion: data.formatVersion,
    schemaVersion: data.schemaVersion,
    exportedAt: data.exportedAt,
    tables,
  };
}

/** "Backup from Mon, Dec 21 · 62 workouts · 418 sets" */
export function summarizeBackup(backup: Backup): { exportedAt: string; workouts: number; sets: number } {
  const withEntries = new Set(backup.tables.entries.map((entry) => entry.session_id));
  return {
    exportedAt: backup.exportedAt,
    workouts: backup.tables.sessions.filter((session) => withEntries.has(session.id)).length,
    sets: backup.tables.sets.length,
  };
}

/**
 * Replaces ALL data with the backup's, in one transaction: if any row is
 * invalid (constraints, foreign keys), nothing changes. Make a backup of the
 * current data first ("vigojim-before-restore-…").
 */
export async function restoreBackup(db: Db, backup: Backup): Promise<void> {
  await db.withTransactionAsync(async (tx) => {
    for (const table of [...TABLE_NAMES].reverse()) {
      await tx.runAsync(`DELETE FROM ${table}`, []);
    }
    for (const table of TABLE_NAMES) {
      const derived = DERIVED_NAME_KEY.has(table);
      const columns: string[] = [...TABLES[table], ...(derived ? ['name_key'] : [])];
      const values = (row: BackupRow): SqlValue[] => [
        ...TABLES[table].map((column) => row[column] ?? null),
        ...(derived ? [nameKey(String(row.name ?? ''))] : []),
      ];
      // Many rows per INSERT: a multi-year restore is a few hundred statements, not tens of thousands.
      const perStatement = Math.floor(MAX_PARAMS / columns.length);
      const rows = backup.tables[table];
      for (let i = 0; i < rows.length; i += perStatement) {
        const chunk = rows.slice(i, i + perStatement);
        const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
        await tx.runAsync(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders}`, chunk.flatMap(values));
      }
    }
  });
}

/** SQLite's historical bound-parameter limit; newer builds allow more. */
const MAX_PARAMS = 999;
