import type { TextStyle } from 'react-native';

/** From the Stitch design system (vigojim_design_system.md). Dark only. */
export const colors = {
  primary: '#FF4F9A',
  onPrimary: '#0B0C0F',
  primaryContainer: '#3B1326',
  onPrimaryContainer: '#FF8EC0',
  background: '#0B0C0F',
  surface: '#0B0C0F',
  surfaceLowest: '#07080A',
  surfaceLow: '#121419',
  surfaceContainer: '#181A20',
  surfaceHigh: '#22252E',
  surfaceHighest: '#2C303B',
  onSurface: '#F4F5F7',
  onSurfaceVariant: '#9CA3AF',
  prefilled: '#8E939E',
  outline: '#4B5563',
  outlineVariant: '#272A33',
  scrim: '#000000',
  up: '#4ADE80',
  upContainer: '#0F291A',
  down: '#FBBF24',
  downContainer: '#2B210B',
  same: '#C9CDD4',
  sameContainer: '#22252E',
  danger: '#F87171',
} as const;

export type ColorName = keyof typeof colors;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  page: 16,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  button: 14,
  lg: 16,
  xl: 24,
  full: 9999,
} as const;

/** Loaded in the root layout; one family per weight. */
export const fonts = {
  regular: 'Inter_400Regular',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

function type(fontFamily: string, fontSize: number, lineHeight: number, letterSpacing = 0): TextStyle {
  return { fontFamily, fontSize, lineHeight, letterSpacing };
}

export const typography = {
  display: type(fonts.bold, 30, 36, -0.4),
  numeral: type(fonts.bold, 32, 36, -0.4),
  headlineLg: type(fonts.bold, 28, 34, -0.3),
  headlineMd: type(fonts.bold, 22, 28, -0.2),
  titleLg: type(fonts.semibold, 18, 24, -0.1),
  titleMd: type(fonts.semibold, 16, 22),
  bodyLg: type(fonts.regular, 15, 21),
  bodyMd: type(fonts.regular, 14, 20),
  labelLg: type(fonts.semibold, 15, 20),
  labelMd: type(fonts.semibold, 13, 18, 0.1),
  labelSm: type(fonts.semibold, 12, 14, 0.4),
  /** Uppercase section eyebrows: "LOGGED", "TODAY'S LIST · from Mon, Dec 14". */
  eyebrow: type(fonts.semibold, 11, 14, 0.8),
} as const;

export type TypographyName = keyof typeof typography;

/** Minimum tap target, primary action height and keypad key height (pt). */
export const touch = { min: 44, primary: 56, key: 52 } as const;
