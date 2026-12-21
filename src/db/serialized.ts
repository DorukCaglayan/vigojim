import type { Db, RawConnection, SqlValue } from './types';

/** `withTransactionAsync` that hands back the task's result. */
export async function transact<T>(db: Db, work: (tx: Db) => Promise<T>): Promise<T> {
  let result: { value: T } | undefined;
  await db.withTransactionAsync(async (tx) => {
    result = { value: await work(tx) };
  });
  return result!.value;
}

/**
 * Puts every call on one connection into a single queue.
 *
 * expo-sqlite's own `withTransactionAsync` is not exclusive: if a second call
 * starts a transaction while one is open (a double-tapped Save), its BEGIN
 * fails and the ROLLBACK that follows aborts the FIRST transaction, whose
 * remaining statements then run outside any transaction. Here a transaction
 * holds the queue from BEGIN to COMMIT, and everything else waits its turn.
 *
 * Create exactly one wrapper per connection and share it.
 */
export function createSerializedDb(raw: RawConnection): Db {
  let queue: Promise<unknown> = Promise.resolve();
  let savepoints = 0;

  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work, work);
    queue = result.catch(() => undefined);
    return result;
  }

  // Handed to transaction tasks: talks to the connection directly, because the
  // task already owns the queue.
  const tx: Db = {
    execAsync: (source: string) => raw.execAsync(source),
    runAsync: (source: string, params: SqlValue[]) => raw.runAsync(source, params),
    getFirstAsync: <T>(source: string, params: SqlValue[]) => raw.getFirstAsync<T>(source, params),
    getAllAsync: <T>(source: string, params: SqlValue[]) => raw.getAllAsync<T>(source, params),
    async withTransactionAsync(task) {
      const name = `sp${++savepoints}`;
      await raw.execAsync(`SAVEPOINT ${name}`);
      try {
        await task(tx);
        await raw.execAsync(`RELEASE ${name}`);
      } catch (error) {
        await raw.execAsync(`ROLLBACK TO ${name}`);
        await raw.execAsync(`RELEASE ${name}`);
        throw error;
      }
    },
  };

  return {
    execAsync: (source: string) => exclusive(() => raw.execAsync(source)),
    runAsync: (source: string, params: SqlValue[]) => exclusive(() => raw.runAsync(source, params)),
    getFirstAsync: <T>(source: string, params: SqlValue[]) => exclusive(() => raw.getFirstAsync<T>(source, params)),
    getAllAsync: <T>(source: string, params: SqlValue[]) => exclusive(() => raw.getAllAsync<T>(source, params)),
    withTransactionAsync: (task) =>
      exclusive(async () => {
        await raw.execAsync('BEGIN');
        try {
          await task(tx);
          await raw.execAsync('COMMIT');
        } catch (error) {
          try {
            await raw.execAsync('ROLLBACK');
          } catch {
            // Already rolled back by SQLite (e.g. after some constraint errors).
          }
          throw error;
        }
      }),
  };
}
