import { useSQLiteContext } from 'expo-sqlite';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { asDb } from '../db/expo';
import { cleanupStalePlans } from '../db/plans';
import type { Db } from '../db/types';

interface DataContextValue {
  db: Db;
  /** Bumped after every write, so every screen's `useData` reloads. */
  version: number;
  changed: () => void;
}

const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const connection = useSQLiteContext();
  const db = useMemo(() => asDb(connection), [connection]);
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    cleanupStalePlans(db, new Date())
      .then((removed) => removed.length > 0 && changed())
      .catch(() => undefined);
  }, [db, changed]);

  const value = useMemo(() => ({ db, version, changed }), [db, version, changed]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useDb(): { db: Db; changed: () => void } {
  const context = useContext(DataContext);
  if (!context) throw new Error('useDb must be used inside DataProvider.');
  return { db: context.db, changed: context.changed };
}

/**
 * Loads data and reloads it when `deps` change or anything is written.
 * Keeps showing the previous data while reloading, so screens never flash empty.
 */
export function useData<T>(
  load: (db: Db) => Promise<T>,
  deps: readonly (string | number | boolean | null | undefined)[],
): { data: T | undefined; error: Error | undefined; loading: boolean } {
  const context = useContext(DataContext);
  if (!context) throw new Error('useData must be used inside DataProvider.');
  const { db, version } = context;
  const key = JSON.stringify([version, ...deps]);
  const [state, setState] = useState<{ key: string | null; data?: T; error?: Error }>({ key: null });
  const run = useEffectEvent((connection: Db) => load(connection));

  useEffect(() => {
    let cancelled = false;
    run(db).then(
      (data) => !cancelled && setState({ key, data }),
      (error: Error) => !cancelled && setState((previous) => ({ ...previous, key, error })),
    );
    return () => {
      cancelled = true;
    };
  }, [db, key]);

  return { data: state.data, error: state.error, loading: state.key !== key };
}
