import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Linking from 'expo-linking';
import { Pressable, View } from 'react-native';

import type { ConnSnapshot } from '@/lib/bambu/connection';
import { hmsLevel, hmsText } from '@/lib/bambu/messages';
import type { PrinterModel } from '@/lib/bambu/models';
import { connectionLine } from '@/lib/format';
import { C, R, S, themedStyles } from '@/theme/tokens';
import { Txt } from './ui';

/** Connection problems and the printer's HMS messages. */
export function Alerts({ snap, model }: { snap: ConnSnapshot; model?: PrinterModel | null }) {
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
      {hms.map((h) => {
        const info = hmsLevel(h.code) === 4;
        return (
          <Pressable
            key={h.code}
            accessibilityRole="link"
            onPress={() => Linking.openURL(`https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/${h.code}`)}
            style={[styles.box, !info && styles.bad]}
          >
            <MaterialCommunityIcons
              name={info ? 'information-outline' : 'alert'}
              size={18}
              color={info ? C.muted : C.danger}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="small">{hmsText(h.code, model ?? snap.detectedModel) ?? 'The printer has a message.'}</Txt>
              <Txt v="small" color={C.muted}>
                {h.code}, tap for the Bambu wiki
              </Txt>
            </View>
          </Pressable>
        );
      })}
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
