import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../ui/Text';
import { colors, radius, space } from '../ui/theme';

interface SnackbarMessage {
  message: string;
  /** "Undo". Runs at most once. */
  action?: { label: string; run: () => void | Promise<void> };
  /** Default 8 s. */
  durationMs?: number;
}

const SnackbarContext = createContext<((message: SnackbarMessage) => void) | null>(null);

/** Height of the sticky action bar + tab bar the snackbar sits above. */
const BOTTOM_OFFSET = 150;

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<(SnackbarMessage & { id: number }) | null>(null);
  const counter = useRef(0);
  const insets = useSafeAreaInsets();

  const show = useCallback((message: SnackbarMessage) => {
    setCurrent({ ...message, id: ++counter.current });
  }, []);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setCurrent(null), current.durationMs ?? 8000);
    return () => clearTimeout(timer);
  }, [current]);

  const value = useMemo(() => show, [show]);

  return (
    <SnackbarContext.Provider value={value}>
      {children}
      {current ? (
        <View pointerEvents="box-none" style={[styles.host, { bottom: insets.bottom + BOTTOM_OFFSET }]}>
          <View style={styles.snackbar} accessibilityLiveRegion="polite">
            <Text variant="labelMd" style={styles.message} tabular>
              {current.message}
            </Text>
            {current.action ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  const action = current.action;
                  setCurrent(null);
                  void action?.run();
                }}
                style={styles.action}
              >
                <Text variant="labelMd" color="primary">
                  {current.action.label}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </SnackbarContext.Provider>
  );
}

export function useSnackbar(): (message: SnackbarMessage) => void {
  const show = useContext(SnackbarContext);
  if (!show) throw new Error('useSnackbar must be used inside SnackbarProvider.');
  return show;
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: space.page, right: space.page },
  snackbar: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceHighest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  message: { flex: 1, paddingVertical: space.md },
  action: { minHeight: 44, paddingHorizontal: space.md, justifyContent: 'center' },
});
