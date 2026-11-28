import * as Haptics from 'expo-haptics';
import { ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  PressableProps,
  StyleProp,
  Text,
  TextProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';

import { C, F, R, S, T, inkOn, themedStyles } from '@/theme/tokens';

type Variant = 'hero' | 'display' | 'title' | 'lead' | 'body' | 'label' | 'small' | 'num';

const variants: Record<Variant, TextStyle> = {
  hero: { fontFamily: F.condSemi, fontSize: T.hero, lineHeight: T.hero * 1.0, letterSpacing: -0.5 },
  display: { fontFamily: F.condSemi, fontSize: T.display, lineHeight: T.display * 1.05 },
  title: { fontFamily: F.condSemi, fontSize: T.title, lineHeight: T.title * 1.15 },
  lead: { fontFamily: F.bodyMedium, fontSize: T.lead, lineHeight: T.lead * 1.3 },
  body: { fontFamily: F.body, fontSize: T.body, lineHeight: T.body * 1.45 },
  label: { fontFamily: F.bodyMedium, fontSize: T.body, lineHeight: T.body * 1.3 },
  small: { fontFamily: F.body, fontSize: T.small, lineHeight: T.small * 1.4 },
  num: { fontFamily: F.cond, fontSize: T.lead, lineHeight: T.lead * 1.15 },
};

export function Txt({
  v = 'body',
  color = C.text,
  style,
  ...rest
}: TextProps & { v?: Variant; color?: string; style?: StyleProp<TextStyle> }) {
  return <Text {...rest} style={[variants[v], { color }, style]} />;
}

export function tap(kind: 'light' | 'medium' | 'warn' = 'light') {
  if (Platform.OS === 'web') return;
  if (kind === 'warn') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  else
    void Haptics.impactAsync(
      kind === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light,
    );
}

type BtnKind = 'primary' | 'plain' | 'danger' | 'ghost';

export function Btn({
  label,
  onPress,
  kind = 'plain',
  accent = C.plate,
  icon,
  disabled,
  busy,
  style,
  ...rest
}: Omit<PressableProps, 'style'> & {
  label: string;
  kind?: BtnKind;
  accent?: string;
  icon?: ReactNode;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const bg =
    kind === 'primary' ? accent : kind === 'danger' ? 'transparent' : kind === 'ghost' ? 'transparent' : C.raised;
  const fg = kind === 'primary' ? inkOn(accent) : kind === 'danger' ? C.danger : C.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || busy}
      onPress={(e) => {
        tap(kind === 'danger' ? 'warn' : 'light');
        onPress?.(e);
      }}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        kind === 'danger' && { borderWidth: 1.5, borderColor: C.danger },
        style,
      ]}
      {...rest}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon}
      <Txt v="label" color={fg}>
        {label}
      </Txt>
    </Pressable>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.panel, style]}>{children}</View>;
}

export function SectionHead({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionHead}>
      <Txt v="title">{title}</Txt>
      {right}
    </View>
  );
}

/** A thin progress bar; `value` from 0 to 1. */
export function Bar({ value, color = C.plate }: { value: number; color?: string }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100;
  return (
    <View
      style={styles.bar}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
    >
      <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: color }]} />
    </View>
  );
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

const styles = themedStyles(() => ({
  btn: {
    minHeight: 48,
    paddingHorizontal: S.l,
    borderRadius: R.m,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.s,
  },
  panel: {
    backgroundColor: C.surface,
    borderRadius: R.l,
    padding: S.l,
  },
  bar: { height: 6, borderRadius: 3, backgroundColor: C.raised, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: S.m,
  },
}));
