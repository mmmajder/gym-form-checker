/**
 * Design tokens: dark graphite + electric lime.
 * Color is never the only signal: status components always include a label/icon.
 */
export const colors = {
  bg: '#0B0F14',
  bgElevated: '#10161D',
  surface: '#141B23',
  surfaceAlt: '#1B2430',
  border: '#2A3644',
  borderStrong: '#3B4A5C',
  text: '#F2F5F7',
  textMuted: '#9AA8B6',
  textInverse: '#0B0F14',
  accent: '#C6FF3D',
  accentPressed: '#A9E02B',
  accentSoft: '#26331A',
  warning: '#FFB020',
  warningSoft: '#3A2B0C',
  danger: '#FF5A5F',
  dangerSoft: '#3A1518',
  info: '#7DB9FF',
  infoSoft: '#14263B',
  overlay: 'rgba(11, 15, 20, 0.78)',
  transparent: 'transparent',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 18,
  pill: 999,
} as const;

export const typography = {
  display: 56,
  title: 26,
  heading: 20,
  body: 16,
  small: 13,
  caption: 11,
} as const;

export const touchTarget = 48;

export type StatusTone = 'good' | 'warning' | 'danger' | 'info' | 'neutral';

export const toneColors: Record<StatusTone, { fg: string; bg: string }> = {
  good: { fg: colors.accent, bg: colors.accentSoft },
  warning: { fg: colors.warning, bg: colors.warningSoft },
  danger: { fg: colors.danger, bg: colors.dangerSoft },
  info: { fg: colors.info, bg: colors.infoSoft },
  neutral: { fg: colors.textMuted, bg: colors.surfaceAlt },
};
