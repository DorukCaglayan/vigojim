export type SqlValue = string | number | null;

/**
 * The subset of expo-sqlite's `SQLiteDatabase` the data layer uses.
 * Keeping it this small lets tests run the same SQL on sql.js in Node.
 */
export interface Db {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: SqlValue[]): Promise<{ lastInsertRowId: number; changes: number }>;
  getFirstAsync<T>(source: string, params: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(source: string, params: SqlValue[]): Promise<T[]>;
  /** Must not be nested: SQLite has no nested BEGIN. */
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}
