import type { SQLiteDatabase } from 'expo-sqlite';

import { initDatabase } from './migrations';
import { createSerializedDb } from './serialized';
import type { Db, RawConnection } from './types';

export const DATABASE_NAME = 'vigojim.db';

const wrappers = new WeakMap<SQLiteDatabase, Db>();

/**
 * The one serialized `Db` for an expo-sqlite connection. Always go through
 * this (e.g. `asDb(useSQLiteContext())`): two wrappers on the same connection
 * would have two queues and could interleave transactions again.
 */
export function asDb(connection: SQLiteDatabase): Db {
  let db = wrappers.get(connection);
  if (!db) {
    // Also a compile-time check that expo-sqlite still matches what the data layer needs.
    const raw: RawConnection = connection;
    db = createSerializedDb(raw);
    wrappers.set(connection, db);
  }
  return db;
}

/** Pass as `<SQLiteProvider databaseName={DATABASE_NAME} onInit={onInitDatabase}>`. */
export async function onInitDatabase(connection: SQLiteDatabase): Promise<void> {
  await initDatabase(asDb(connection));
}
