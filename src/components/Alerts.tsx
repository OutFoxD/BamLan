import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Linking from 'expo-linking';
import { Pressable, View } from 'react-native';

import type { ConnSnapshot } from '@/lib/bambu/connection';
import { hmsLevel, hmsText, printErrorText } from '@/lib/bambu/messages';
import { printErrorPlace } from '@/lib/bambu/state';
import type { PrinterModel } from '@/lib/bambu/models';
import { C, R, S, themedStyles } from '@/theme/tokens';
import { Txt } from './ui';

/**
 * The printer's HMS messages, plus its error when that isn't about the job (a failed
 * filament load after a print). Connection problems: ConnectionBanner.
 */
export function Alerts({ snap, model }: { snap: ConnSnapshot; model?: PrinterModel | null }) {
  const p = snap.printer;
  const hms = p?.hms ?? [];
  const error = p && printErrorPlace(p, hmsLevel) === 'alerts' ? p.printError : null;
  if (!hms.length && !error) return null;
  return (
    <View style={{ gap: S.s }}>
      {error ? (
        <View style={[styles.box, styles.bad]}>
          <MaterialCommunityIcons name="alert-octagon" size={18} color={C.danger} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="small">{printErrorText(error, model ?? snap.detectedModel) ?? 'The printer reported an error.'}</Txt>
            <Txt v="small" color={C.muted}>
              Error {error}
            </Txt>
          </View>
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
