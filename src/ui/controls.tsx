import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { VerdictLabel } from '../domain/verdict';
import { Text } from './Text';
import { colors, radius, space, touch } from './theme';

export type IconName = ComponentProps<typeof MaterialIcons>['name'];

export function Icon({ name, size = 22, color = colors.onSurface }: { name: IconName; size?: number; color?: string }) {
  return <MaterialIcons name={name} size={size} color={color} />;
}

type ButtonKind = 'primary' | 'secondary' | 'text' | 'danger';

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        kind === 'primary' && styles.primary,
        kind === 'secondary' && styles.secondary,
        kind === 'text' && styles.textButton,
        kind === 'danger' && styles.textButton,
        disabled && styles.disabled,
        pressed && !disabled && { opacity: 0.85, transform: [{ scale: 0.99 }] },
        style,
      ]}
    >
      <Text
        variant={kind === 'text' || kind === 'danger' ? 'labelMd' : 'labelLg'}
        color={kind === 'primary' ? 'onPrimary' : kind === 'text' ? 'onSurfaceVariant' : kind === 'danger' ? 'danger' : 'onSurface'}
        center
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  size = touch.primary,
  style,
}: {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        { width: size, height: size },
        pressed && { backgroundColor: colors.surfaceHighest },
        style,
      ]}
    >
      <Icon name={icon} size={24} />
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  dotColor,
  variant = 'default',
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  dotColor?: string;
  /** `action`: "+ New". `suggestion`: dashed, not created yet. */
  variant?: 'default' | 'action' | 'suggestion';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipSelected,
        variant === 'suggestion' && !selected && styles.chipDashed,
        pressed && !selected && { backgroundColor: colors.surfaceHigh },
      ]}
    >
      {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }, selected && styles.dotOnPrimary]} /> : null}
      <Text variant="labelMd" color={selected ? 'onPrimary' : variant === 'default' ? 'onSurface' : 'onSurfaceVariant'}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (!onPress) return <View style={[styles.card, style]}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surfaceHigh }, style]}
    >
      {children}
    </Pressable>
  );
}

const VERDICT_COLORS = {
  up: { bg: colors.upContainer, fg: 'up' },
  down: { bg: colors.downContainer, fg: 'down' },
  same: { bg: colors.sameContainer, fg: 'same' },
} as const;

/** "↑ +5 kg" / "= same" / "↓ −1 rep" — arrow, sign and word, never color alone. `null` = Baseline. */
export function VerdictChip({ verdict }: { verdict: VerdictLabel | null }) {
  if (!verdict) {
    return (
      <View style={[styles.verdict, styles.baseline]}>
        <Text variant="labelSm" color="onSurfaceVariant">
          Baseline
        </Text>
      </View>
    );
  }
  const tone = VERDICT_COLORS[verdict.direction];
  return (
    <View style={[styles.verdict, { backgroundColor: tone.bg }]}>
      <Text variant="labelSm" color={tone.fg} tabular>
        {verdict.arrow} {verdict.text}
      </Text>
    </View>
  );
}

export function Dot({ color, size = 10 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Text variant="eyebrow" color="onSurfaceVariant" uppercase>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: touch.min,
    paddingHorizontal: space.xl,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { minHeight: touch.primary, backgroundColor: colors.primary },
  secondary: {
    minHeight: touch.primary,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  textButton: { paddingHorizontal: space.md },
  disabled: { opacity: 0.4 },
  iconButton: {
    borderRadius: radius.button,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    minHeight: touch.min,
    paddingHorizontal: space.lg,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipDashed: { borderStyle: 'dashed', borderColor: colors.outline, backgroundColor: 'transparent' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotOnPrimary: { borderWidth: 1.5, borderColor: colors.onPrimary },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: space.lg,
  },
  verdict: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.full, alignSelf: 'flex-start' },
  baseline: { borderWidth: 1, borderColor: colors.outline },
});
