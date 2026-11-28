import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Linking from 'expo-linking';
import { Pressable, View } from 'react-native';

import type { ConnSnapshot } from '@/lib/bambu/connection';
import { connectionLine } from '@/lib/format';
import { C, R, S, themedStyles } from '@/theme/tokens';
import { Txt } from './ui';

/** Connection problems and the printer's HMS messages. */
export function Alerts({ snap }: { snap: ConnSnapshot }) {
  const line = connectionLine(snap);
  const hms = snap.printer?.hms ?? [];
  if (!line && !hms.length) return null;
  const bad = snap.status === 'offline' || snap.errorKind === 'nodata';
  return (
    <View style={{ gap: S.s }}>
      {line ? (
        <View style={[styles.box, bad && styles.bad]}>
          <MaterialCommunityIcons
            name={bad ? 'lan-disconnect' : 'lan-pending'}
            size={18}
            color={bad ? C.danger : C.muted}
          />
          <Txt v="small" style={{ flex: 1 }}>
            {line}
          </Txt>
        </View>
      ) : null}
      {hms.map((h) => (
        <Pressable
          key={h.code}
          accessibilityRole="link"
          onPress={() => Linking.openURL(`https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/${h.code}`)}
          style={[styles.box, styles.bad]}
        >
          <MaterialCommunityIcons name="alert" size={18} color={C.danger} />
          <Txt v="small" style={{ flex: 1 }}>
            Printer message {h.code}. Tap to look it up in the Bambu wiki.
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.s,
    padding: S.m,
    borderRadius: R.m,
    backgroundColor: C.surface,
  },
  bad: { borderLeftWidth: 3, borderLeftColor: C.danger },
}));
