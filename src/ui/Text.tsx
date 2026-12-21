import { Text as RNText, type TextProps } from 'react-native';

import { colors, typography, type ColorName, type TypographyName } from './theme';

interface Props extends TextProps {
  variant?: TypographyName;
  color?: ColorName;
  /** Fixed-width digits so numbers never jitter. */
  tabular?: boolean;
  uppercase?: boolean;
  center?: boolean;
}

export function Text({ variant = 'bodyMd', color = 'onSurface', tabular, uppercase, center, style, ...props }: Props) {
  return (
    <RNText
      {...props}
      style={[
        typography[variant],
        { color: colors[color] },
        tabular && { fontVariant: ['tabular-nums'] },
        uppercase && { textTransform: 'uppercase' },
        center && { textAlign: 'center' },
        style,
      ]}
    />
  );
}
