export type SqlValue = string | number | null;

/** The raw operations of one SQLite connection (expo-sqlite's `SQLiteDatabase`, or sql.js in tests). */
export interface RawConnection {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: SqlValue[]): Promise<{ lastInsertRowId: number; changes: number }>;
  getFirstAsync<T>(source: string, params: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(source: string, params: SqlValue[]): Promise<T[]>;
}

/**
 * What the data layer uses: a connection whose calls run one at a time
 * (see `createSerializedDb`).
 */
export interface Db extends RawConnection {
  /**
   * Runs `task` atomically. Inside the task use only `tx`: the outer `db` waits
   * for the transaction to finish, so calling it from inside would deadlock.
   * Nesting is allowed (`tx.withTransactionAsync` uses a savepoint).
   */
  withTransactionAsync(task: (tx: Db) => Promise<void>): Promise<void>;
}
