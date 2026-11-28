import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, R, S, themedStyles } from '@/theme/tokens';
import { Txt } from './ui';

/** Small bottom notice, e.g. when a command can't be sent. */
export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((m: string) => {
    clearTimeout(timer.current);
    setMsg(m);
    timer.current = setTimeout(() => setMsg(null), 2800);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { msg, show };
}

export function Toast({ msg }: { msg: string | null }) {
  const insets = useSafeAreaInsets();
  const [a] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(a, { toValue: msg ? 1 : 0, duration: 180, useNativeDriver: true }).start();
  }, [msg, a]);
  if (!msg) return null;
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      style={[
        styles.toast,
        {
          bottom: insets.bottom + S.xl,
          opacity: a,
          transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
        },
      ]}
    >
      <Txt v="label" color={C.base}>
        {msg}
      </Txt>
    </Animated.View>
  );
}

const styles = themedStyles(() => ({
  toast: {
    position: 'absolute',
    left: S.xl,
    right: S.xl,
    paddingVertical: S.m,
    paddingHorizontal: S.l,
    borderRadius: R.m,
    backgroundColor: C.text,
    alignItems: 'center',
  },
}));
