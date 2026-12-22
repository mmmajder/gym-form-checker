import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing, toneColors, touchTarget, typography, type StatusTone } from '@/theme/tokens';

export function AppText({
  style,
  variant = 'body',
  muted,
  ...rest
}: TextProps & {
  variant?: 'display' | 'title' | 'heading' | 'body' | 'small' | 'caption';
  muted?: boolean;
}) {
  return (
    <Text
      {...rest}
      style={[
        {
          color: muted ? colors.textMuted : colors.text,
          fontSize: typography[variant],
          lineHeight: Math.round(typography[variant] * 1.35),
          fontWeight: variant === 'display' || variant === 'title' || variant === 'heading' ? '700' : '400',
        },
        style,
      ]}
    />
  );
}

export function MonoText({ style, ...rest }: TextProps) {
  return (
    <Text
      {...rest}
      style={[
        {
          color: colors.text,
          fontVariant: ['tabular-nums'],
          fontSize: typography.body,
        },
        style,
      ]}
    />
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  accessibilityLabel,
  style,
  small,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const palette = {
    primary: { bg: colors.accent, fg: colors.textInverse, border: colors.accent },
    secondary: { bg: colors.surfaceAlt, fg: colors.text, border: colors.borderStrong },
    danger: { bg: colors.danger, fg: '#FFFFFF', border: colors.danger },
    ghost: { bg: colors.transparent, fg: colors.accent, border: colors.border },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: Boolean(disabled || loading) }}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        {
          backgroundColor: pressed ? colors.borderStrong : palette.bg,
          borderColor: palette.border,
          opacity: disabled ? 0.45 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} />
      ) : (
        <Text
          style={{
            color: palette.fg,
            fontSize: small ? typography.small : typography.body,
            fontWeight: '700',
            textAlign: 'center',
          }}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Card({
  children,
  style,
  tone = 'default',
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: 'default' | 'accent' | 'warning' | 'danger';
}) {
  const borderColor =
    tone === 'accent'
      ? colors.accent
      : tone === 'warning'
        ? colors.warning
        : tone === 'danger'
          ? colors.danger
          : colors.border;
  return <View style={[styles.card, { borderColor }, style]}>{children}</View>;
}

export function StatusPill({
  label,
  tone = 'neutral',
  icon,
}: {
  label: string;
  tone?: StatusTone;
  icon?: string;
}) {
  const c = toneColors[tone];
  return (
    <View style={[styles.pill, { backgroundColor: c.bg, borderColor: c.fg }]} accessibilityLabel={`Status: ${label}`}>
      <Text style={{ color: c.fg, fontSize: typography.small, fontWeight: '700' }}>
        {icon ? `${icon}  ` : ''}
        {label}
      </Text>
    </View>
  );
}

export function Banner({
  title,
  message,
  tone = 'info',
}: {
  title: string;
  message: string;
  tone?: StatusTone;
}) {
  const c = toneColors[tone];
  return (
    <View
      style={[styles.banner, { backgroundColor: c.bg, borderColor: c.fg }]}
      accessibilityRole="alert"
      accessibilityLabel={`${title}. ${message}`}
    >
      <Text style={{ color: c.fg, fontWeight: '700', marginBottom: spacing.xs }}>{title}</Text>
      <Text style={{ color: colors.text, fontSize: typography.small }}>{message}</Text>
    </View>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={{ color: colors.textMuted, fontSize: typography.small, marginBottom: spacing.xs }}>{label}</Text>
      {children}
      {hint ? (
        <Text style={{ color: colors.textMuted, fontSize: typography.caption, marginTop: spacing.xs }}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm }}>
      <AppText variant="heading">{children}</AppText>
      {right}
    </View>
  );
}

export function Screen({
  children,
  scroll = true,
  padded = true,
  edges = ['top', 'left', 'right'],
}: {
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
  edges?: Array<'top' | 'bottom' | 'left' | 'right'>;
}) {
  const content = (
    <View style={[padded && { padding: spacing.lg, gap: spacing.md }, !scroll && { flex: 1 }]}>{children}</View>
  );
  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: spacing.xxl }}
          keyboardShouldPersistTaps="handled"
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: spacing.sm }} />;
}

export function KeyValue({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3, gap: spacing.md }}>
      <Text style={{ color: colors.textMuted, fontSize: typography.small, flexShrink: 1 }}>{label}</Text>
      <Text style={{ color: colors.text, fontSize: typography.small, fontWeight: '600', textAlign: 'right', flexShrink: 1 }}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  button: {
    minHeight: touchTarget,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSmall: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  banner: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
});
