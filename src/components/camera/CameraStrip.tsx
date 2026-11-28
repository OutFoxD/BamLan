import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Pressable, View } from 'react-native';

import { C, R, S, themedStyles } from '@/theme/tokens';
import { tap, Txt } from '../ui';

/** Shown instead of the video when there is no picture; keeps the light switch. */
export function CameraStrip({
  message,
  light,
  onToggleLight,
}: {
  message: string;
  light: boolean | null;
  onToggleLight?: () => void;
}) {
  const canLight = light !== null && !!onToggleLight;
  return (
    <View style={styles.strip}>
      <MaterialCommunityIcons name="video-off-outline" size={20} color={C.faint} />
      <Txt v="small" color={C.muted} style={{ flex: 1 }} numberOfLines={2}>
        {message}
      </Txt>
      {canLight ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: !!light }}
          accessibilityLabel="Chamber light"
          onPress={() => {
            tap();
            onToggleLight!();
          }}
          style={({ pressed }) => [styles.lightBtn, light && styles.lightOn, pressed && { opacity: 0.7 }]}
        >
          <MaterialCommunityIcons
            name={light ? 'lightbulb-on' : 'lightbulb-outline'}
            size={18}
            color={light ? C.base : C.text}
          />
          <Txt v="small" color={light ? C.base : C.text}>
            Light
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    backgroundColor: C.surface,
    borderRadius: R.l,
    paddingLeft: S.l,
    paddingRight: S.s,
    minHeight: 60,
    paddingVertical: S.s,
  },
  lightBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: S.m,
    borderRadius: 22,
    backgroundColor: C.raised,
  },
  lightOn: { backgroundColor: C.text },
}));
