import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { C, R, S, themedStyles } from '@/theme/tokens';
import { tap, Txt } from '../ui';

/** 16:9 frame with the light switch and a status line on top of the picture. */
export function CameraFrame({
  children,
  message,
  loading,
  light,
  onToggleLight,
  onExpand,
  fullscreen,
}: {
  children?: ReactNode;
  message?: string | null;
  loading?: boolean;
  light: boolean | null;
  onToggleLight?: () => void;
  onExpand?: () => void;
  fullscreen?: boolean;
}) {
  return (
    <View style={[styles.frame, fullscreen && styles.full]}>
      {children}
      {(loading || message) && (
        <View style={[styles.center, styles.over]} pointerEvents="none">
          {loading ? <ActivityIndicator color={C.muted} /> : null}
          {message ? (
            <Txt v="small" color={C.muted} style={styles.msg}>
              {message}
            </Txt>
          ) : null}
        </View>
      )}
      <View style={[styles.bar, styles.over]}>
        {onExpand ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={fullscreen ? 'Exit full screen' : 'Full screen'}
            onPress={onExpand}
            hitSlop={8}
            style={styles.round}
          >
            <MaterialCommunityIcons name={fullscreen ? 'fullscreen-exit' : 'fullscreen'} size={22} color={C.text} />
          </Pressable>
        ) : null}
        {light !== null && onToggleLight ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: light }}
            accessibilityLabel="Chamber light"
            onPress={() => {
              tap();
              onToggleLight();
            }}
            hitSlop={8}
            style={[styles.round, light && { backgroundColor: C.text }]}
          >
            <MaterialCommunityIcons
              name={light ? 'lightbulb-on' : 'lightbulb-outline'}
              size={20}
              color={light ? C.base : C.text}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  frame: {
    aspectRatio: 16 / 9,
    width: '100%',
    borderRadius: R.l,
    overflow: 'hidden',
    backgroundColor: '#131218',
  },
  full: { flex: 1, aspectRatio: undefined, borderRadius: 0 },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.s,
    padding: S.xl,
  },
  msg: { textAlign: 'center', maxWidth: 300 },
  over: { zIndex: 10, elevation: 10 },
  bar: {
    position: 'absolute',
    right: S.s,
    bottom: S.s,
    flexDirection: 'row',
    gap: S.s,
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(27,26,32,0.72)',
  },
}));
