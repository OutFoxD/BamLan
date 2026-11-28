import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { ActivityIndicator, Pressable, View } from 'react-native';

import type { DiscoverySnapshot } from '@/lib/discovery/discovery';
import type { FoundPrinter } from '@/lib/discovery/ssdp';
import { C, R, S, themedStyles } from '@/theme/tokens';
import { tap, Txt } from './ui';

/** Printers announcing themselves on the Wi-Fi that aren't saved yet. */
export function FoundPrinters({
  disco,
  savedSerials,
  onPick,
  title = 'On your network',
}: {
  disco: DiscoverySnapshot;
  savedSerials: string[];
  onPick: (p: FoundPrinter) => void;
  title?: string;
}) {
  const saved = new Set(savedSerials.map((s) => s.trim().toUpperCase()));
  const fresh = disco.found.filter((f) => !saved.has(f.serial));

  if (!fresh.length) {
    if (disco.error) {
      return (
        <Txt v="small" color={C.muted}>
          {disco.error}.
        </Txt>
      );
    }
    if (!disco.running) return null;
    return (
      <View style={styles.searching}>
        <ActivityIndicator size="small" color={C.muted} />
        <Txt v="small" color={C.muted}>
          Looking for printers on your Wi-Fi…
        </Txt>
      </View>
    );
  }

  return (
    <View style={{ gap: S.s }}>
      <Txt v="label" color={C.muted}>
        {title}
      </Txt>
      {fresh.map((p) => (
        <Pressable
          key={p.serial}
          accessibilityRole="button"
          accessibilityLabel={`Add ${p.name}, ${p.modelName} at ${p.ip}`}
          onPress={() => {
            tap();
            onPick(p);
          }}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.raised }]}
        >
          <MaterialCommunityIcons name="printer-3d" size={26} color={C.plate} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="label" numberOfLines={1}>
              {p.name}
            </Txt>
            <Txt v="small" color={C.muted} numberOfLines={1}>
              {p.modelName} at {p.ip}
            </Txt>
            {p.connect && p.connect !== 'lan' ? (
              <Txt v="small" color={C.plate}>
                LAN Only mode is off on this printer
              </Txt>
            ) : null}
          </View>
          <Txt v="label" color={C.plate}>
            Add
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  searching: { flexDirection: 'row', alignItems: 'center', gap: S.s, paddingVertical: S.s },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    padding: S.l,
    borderRadius: R.l,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.line,
    borderStyle: 'dashed',
  },
}));
