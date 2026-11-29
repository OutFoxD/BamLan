import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';
import { FlatList, Platform, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header } from '@/components/Header';
import { Btn, Txt } from '@/components/ui';
import { clearLog, dumpLog, getLines, getVersion, subscribe } from '@/lib/debug';
import { printers, usePrinterConfigs } from '@/store/printers';
import { C, S, themedStyles, useTheme } from '@/theme/tokens';

function stamp(t: number) {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** What the sender should include with a log; never an access code or full serial. */
export function debugHeader(configs: ReturnType<typeof usePrinterConfigs>): string[] {
  const lines = [
    `BamLan ${Constants.expoConfig?.version ?? '?'} on ${Platform.OS} ${String(Platform.Version)}`,
    `Printers: ${
      configs.length
        ? configs.map((c) => `${c.model ?? 'auto'}${c.demo ? ' (demo)' : ''} camera=${c.cameraMode}`).join('; ')
        : 'none'
    }`,
  ];
  return lines;
}

export default function DebugScreen() {
  useTheme();
  const insets = useSafeAreaInsets();
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const configs = usePrinterConfigs();
  const lines = getLines();
  void printers;

  const share = () =>
    void Share.share({ title: 'BamLan debug log', message: dumpLog(debugHeader(configs)) }).catch(() => {});

  return (
    <View style={styles.screen}>
      <Header title="Debug log" subtitle={`${lines.length} lines, newest at the bottom`} back />
      <View style={styles.bar}>
        <Btn label="Share log" kind="primary" onPress={share} style={{ flex: 1 }} />
        <Btn label="Clear" onPress={clearLog} />
      </View>
      <FlatList
        data={lines as unknown as { t: number; tag: string; text: string }[]}
        keyExtractor={(_, i) => String(i)}
        contentContainerStyle={{ padding: S.l, paddingBottom: insets.bottom + S.xxl }}
        ListEmptyComponent={
          <Txt v="small" color={C.muted}>
            Nothing yet. Open a printer, the SD card or the Firmware screen, then come back here.
          </Txt>
        }
        renderItem={({ item }) => (
          <Txt v="small" style={styles.line} selectable>
            <Txt v="small" color={C.faint} style={styles.mono}>
              {stamp(item.t)} {item.tag}{' '}
            </Txt>
            <Txt v="small" color={/fail|error|refus|stall|timeout|lost/i.test(item.text) ? C.danger : C.text} style={styles.mono}>
              {item.text}
            </Txt>
          </Txt>
        )}
      />
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  bar: { flexDirection: 'row', gap: S.m, paddingHorizontal: S.l, paddingBottom: S.m },
  line: { marginBottom: 4 },
  mono: { fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }), fontSize: 11, lineHeight: 15 },
}));
