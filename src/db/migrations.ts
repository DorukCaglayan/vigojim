import { nameKey } from '../domain/text';
import { DEFAULT_WORKOUT_TYPES, PRESET_ALIASES, PRESET_EXERCISES } from './seed';
import type { Db } from './types';

/** Runs inside a transaction with foreign keys OFF (see `migrate`). Use only the `tx` it gets. */
export type Migration = (tx: Db) => Promise<void>;

/**
 * Append-only. Migration N brings the database to `PRAGMA user_version = N`.
 * Never edit a migration that has shipped: installed apps keep their data across
 * TestFlight updates, so changes must go into a new migration.
 *
 * Sessions, entries and sets use AUTOINCREMENT so a deleted id is never handed
 * out again: undo can put a row back under its old id, and a stale id held by
 * the UI can never point at a different workout.
 */
const MIGRATIONS: Migration[] = [
  async function v1(tx) {
    await tx.execAsync(`
      CREATE TABLE day_labels (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        name_key TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE workout_types (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        name_key TEXT NOT NULL UNIQUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE exercises (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        name_key TEXT NOT NULL UNIQUE,
        muscle_group TEXT NOT NULL,
        equipment TEXT NOT NULL
          CHECK (equipment IN ('barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other')),
        per_hand INTEGER NOT NULL DEFAULT 0,
        weight_step_kg REAL CHECK (weight_step_kg IS NULL OR weight_step_kg > 0),
        note TEXT,
        is_custom INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE exercise_aliases (
        id INTEGER PRIMARY KEY,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
        alias TEXT NOT NULL COLLATE NOCASE,
        UNIQUE (exercise_id, alias)
      );

      CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        day_label_id INTEGER NOT NULL REFERENCES day_labels(id) ON DELETE RESTRICT,
        workout_type_id INTEGER REFERENCES workout_types(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX sessions_scope ON sessions(day_label_id, workout_type_id, date);
      CREATE INDEX sessions_date ON sessions(date);

      CREATE TABLE entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
        position INTEGER NOT NULL,
        UNIQUE (session_id, exercise_id)
      );
      CREATE INDEX entries_exercise ON entries(exercise_id);

      CREATE TABLE sets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        weight_kg REAL NOT NULL CHECK (weight_kg >= 0),
        reps INTEGER NOT NULL CHECK (reps > 0),
        UNIQUE (entry_id, position)
      );

      -- "Load last Leg Day · Strength" checklist. Kept in the database so it
      -- survives the app being closed between exercises.
      CREATE TABLE planned_exercises (
        session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        skipped INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (session_id, exercise_id)
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    for (const [i, name] of DEFAULT_WORKOUT_TYPES.entries()) {
      await tx.runAsync('INSERT INTO workout_types (name, name_key, sort_order) VALUES (?, ?, ?)', [
        name,
        nameKey(name),
        i,
      ]);
    }
    for (const [name, muscleGroup, equipment, perHand] of PRESET_EXERCISES) {
      await tx.runAsync(
        'INSERT INTO exercises (name, name_key, muscle_group, equipment, per_hand) VALUES (?, ?, ?, ?, ?)',
        [name, nameKey(name), muscleGroup, equipment, (perHand ?? equipment === 'dumbbell') ? 1 : 0],
      );
    }
    for (const [name, alias] of PRESET_ALIASES) {
      await tx.runAsync(
        'INSERT INTO exercise_aliases (exercise_id, alias) SELECT id, ? FROM exercises WHERE name = ?',
        [alias, name],
      );
    }
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Brings the schema up to date. Foreign keys are switched OFF while migrating
 * (outside any transaction, where the pragma works), so a future migration
 * that rebuilds a table the SQLite way (create new, copy, DROP old, rename)
 * does not cascade-delete its child rows. Each migration commits only if
 * `PRAGMA foreign_key_check` finds nothing broken.
 */
export async function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
  const current = row?.user_version ?? 0;
  if (current > migrations.length) {
    throw new Error(`Database schema v${current} is newer than this app (v${migrations.length}). Update the app.`);
  }
  if (current === migrations.length) return;

  await db.execAsync('PRAGMA foreign_keys = OFF');
  try {
    for (let version = current; version < migrations.length; version++) {
      await db.withTransactionAsync(async (tx) => {
        await migrations[version](tx);
        const broken = await tx.getAllAsync<{ table: string }>('PRAGMA foreign_key_check', []);
        if (broken.length > 0) {
          throw new Error(`Migration v${version + 1} left broken references in ${broken[0].table}.`);
        }
        await tx.execAsync(`PRAGMA user_version = ${version + 1}`);
      });
    }
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON');
  }
}

/** Call once per connection, before anything else: foreign keys are off by default in SQLite. */
export async function initDatabase(db: Db): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL');
  await migrate(db);
  await db.execAsync('PRAGMA foreign_keys = ON');
}
