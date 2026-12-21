/// <reference types="node" />
import { readFileSync } from 'node:fs';
import initSqlJs, { type SqlJsStatic } from 'sql.js';

import { createDayLabel } from '../db/catalog';
import { initDatabase } from '../db/migrations';
import { createSerializedDb } from '../db/serialized';
import type { Db, RawConnection, SqlValue } from '../db/types';

let sqlJs: Promise<SqlJsStatic> | null = null;

function loadSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJs) {
    const wasm = readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
    sqlJs = initSqlJs({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) });
  }
  return sqlJs;
}

/** A macrotask between calls, like expo-sqlite's native round trip, so interleavings can actually happen. */
const hop = () =>
  new Promise<void>((resolve) => (typeof setImmediate === 'function' ? setImmediate(resolve) : resolve()));

/** In-memory SQLite (sql.js) with expo-sqlite's raw connection surface. */
export async function createRawConnection(): Promise<RawConnection> {
  const SQL = await loadSqlJs();
  const database = new SQL.Database();

  const all = <T>(source: string, params: SqlValue[]): T[] => {
    const statement = database.prepare(source);
    try {
      statement.bind(params);
      const rows: T[] = [];
      while (statement.step()) rows.push(statement.getAsObject() as T);
      return rows;
    } finally {
      statement.free();
    }
  };

  return {
    async execAsync(source) {
      await hop();
      database.exec(source);
    },
    async runAsync(source, params) {
      await hop();
      database.run(source, params);
      const changes = database.getRowsModified();
      const [{ id }] = all<{ id: number }>('SELECT last_insert_rowid() AS id', []);
      return { lastInsertRowId: id, changes };
    },
    async getFirstAsync<T>(source: string, params: SqlValue[]) {
      await hop();
      return all<T>(source, params)[0] ?? null;
    },
    async getAllAsync<T>(source: string, params: SqlValue[]) {
      await hop();
      return all<T>(source, params);
    },
  };
}

/** Serialized like the app's `asDb`, but not migrated. */
export async function createRawTestDb(): Promise<Db> {
  return createSerializedDb(await createRawConnection());
}

/** Migrated and seeded, foreign keys on — same as the app at startup. */
export async function createTestDb(): Promise<Db> {
  const db = await createRawTestDb();
  await initDatabase(db);
  return db;
}

/** The labels the tests use; a fresh app has none until the first save. */
export async function createTestLabels(db: Db): Promise<Record<'legDay' | 'chestDay' | 'backDay', number>> {
  const ids = [];
  for (const name of ['Leg Day', 'Chest + Forearms', 'Back + Biceps']) {
    ids.push((await createDayLabel(db, name)).id);
  }
  return { legDay: ids[0], chestDay: ids[1], backDay: ids[2] };
}
