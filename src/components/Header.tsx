import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, S, themedStyles } from '@/theme/tokens';
import { Txt } from './ui';

export function Header({
  title,
  subtitle,
  back,
  right,
  close,
}: {
  title: string;
  subtitle?: ReactNode;
  back?: boolean;
  close?: boolean;
  right?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, { paddingTop: insets.top + S.s }]}>
      {back || close ? (
        <IconButton
          icon={close ? 'close' : 'chevron-left'}
          label={close ? 'Close' : 'Back'}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      ) : null}
      <View style={{ flex: 1 }}>
        <Txt v="title" numberOfLines={1}>
          {title}
        </Txt>
        {subtitle}
      </View>
      {right}
    </View>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.icon, pressed && { backgroundColor: C.raised }]}
    >
      <MaterialCommunityIcons name={icon} size={26} color={C.text} />
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.s,
    paddingHorizontal: S.l,
    paddingBottom: S.m,
    backgroundColor: C.base,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
