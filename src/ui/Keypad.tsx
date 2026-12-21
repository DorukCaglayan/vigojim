import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Key } from '../features/log/form';
import { Icon } from './controls';
import { Text } from './Text';
import { colors, radius, space, touch } from './theme';

/** Number pad for weights and reps. The iOS keyboard never opens in the Log sheet. */
export function Keypad({
  onKey,
  onNext,
  onHide,
  nextLabel,
  decimal,
}: {
  onKey: (key: Key) => void;
  onNext: () => void;
  onHide: () => void;
  /** "Next" moves to the next field; "Done" on the last one only hides the keypad. */
  nextLabel: 'Next' | 'Done';
  /** "." works for kg only. */
  decimal: boolean;
}) {
  const insets = useSafeAreaInsets();
  const digit = (key: Key) => (
    <KeyButton key={key} onPress={() => onKey(key)} accessibilityLabel={key}>
      <Text variant="titleLg" tabular>
        {key}
      </Text>
    </KeyButton>
  );
  return (
    <View style={[styles.pad, { paddingBottom: Math.max(insets.bottom, space.lg) }]}>
      <View style={styles.columns}>
        <View style={styles.digits}>
          <View style={styles.row}>{(['1', '2', '3'] as Key[]).map(digit)}</View>
          <View style={styles.row}>{(['4', '5', '6'] as Key[]).map(digit)}</View>
          <View style={styles.row}>{(['7', '8', '9'] as Key[]).map(digit)}</View>
          <View style={styles.row}>
            <KeyButton onPress={() => onKey('.')} disabled={!decimal} accessibilityLabel="Decimal point" muted>
              <Text variant="titleLg" color={decimal ? 'onSurface' : 'outline'}>
                .
              </Text>
            </KeyButton>
            {digit('0')}
            <KeyButton onPress={onHide} accessibilityLabel="Hide keypad" muted>
              <Text variant="labelMd" color="onSurfaceVariant">
                Hide ⌄
              </Text>
            </KeyButton>
          </View>
        </View>
        <View style={styles.side}>
          <KeyButton onPress={() => onKey('backspace')} accessibilityLabel="Backspace" muted>
            <Icon name="backspace" size={22} />
          </KeyButton>
          <Pressable
            accessibilityRole="button"
            onPress={onNext}
            style={({ pressed }) => [styles.key, styles.next, pressed && { opacity: 0.85 }]}
          >
            <Text variant="labelLg" color="onPrimary">
              {nextLabel}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function KeyButton({
  children,
  onPress,
  accessibilityLabel,
  disabled,
  muted,
}: {
  children: ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
  muted?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.key,
        { backgroundColor: muted ? colors.surfaceContainer : colors.surfaceHigh },
        pressed && { backgroundColor: colors.surfaceHighest },
      ]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: {
    backgroundColor: colors.surfaceLowest,
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
    paddingHorizontal: space.sm,
    paddingTop: space.sm,
  },
  columns: { flexDirection: 'row', gap: space.xs },
  digits: { flex: 3, gap: space.xs },
  side: { flex: 1, gap: space.xs },
  row: { flexDirection: 'row', gap: space.xs },
  key: {
    flex: 1,
    minHeight: touch.key,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  next: { backgroundColor: colors.primary, flex: 3 },
});
