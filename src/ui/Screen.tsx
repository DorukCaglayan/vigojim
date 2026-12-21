import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, space } from './theme';

/**
 * A tab screen: scrolling content with an optional sticky action bar that
 * sits right above the tab bar (the thumb zone).
 */
export function Screen({ children, bottomBar }: { children: ReactNode; bottomBar?: ReactNode }) {
  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {bottomBar ? <View style={styles.bottomBar}>{bottomBar}</View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: space.page, paddingBottom: space.xxxl, gap: space.xl },
  bottomBar: {
    paddingHorizontal: space.page,
    paddingVertical: space.md,
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
    backgroundColor: colors.background,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
});
