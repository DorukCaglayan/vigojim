import type { SQLiteDatabase } from 'expo-sqlite';

import { initDatabase } from './migrations';
import type { Db } from './types';

export const DATABASE_NAME = 'vigojim.db';

/** Compile-time check that expo-sqlite still matches the `Db` interface the data layer uses. */
export function asDb(db: SQLiteDatabase): Db {
  return db;
}

/** Pass as `<SQLiteProvider databaseName={DATABASE_NAME} onInit={onInitDatabase}>`. */
export async function onInitDatabase(db: SQLiteDatabase): Promise<void> {
  await initDatabase(asDb(db));
}
