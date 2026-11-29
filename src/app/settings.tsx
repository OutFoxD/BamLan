import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header } from '@/components/Header';
import { Panel, tap, Txt } from '@/components/ui';
import { setAppearance } from '@/store/appearance';
import { C, Palette, R, S, THEMES, themedStyles, useTheme } from '@/theme/tokens';

export default function Settings() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [gridW, setGridW] = useState(0);
  const tileW = gridW ? (gridW - S.m) / 2 : undefined;
  const current = THEMES.find((x) => x.id === t.id) ?? THEMES[0];

  return (
    <View style={styles.screen}>
      <Header title="Settings" back />
      <ScrollView contentContainerStyle={{ padding: S.l, gap: S.m, paddingBottom: insets.bottom + S.xxl }}>
        <Panel style={{ gap: S.l }}>
          <Txt v="title">Colours</Txt>
          <View style={styles.grid} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
            {THEMES.map((th) => {
              const on = th.id === t.id;
              return (
                <Pressable
                  key={th.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${th.name} colours`}
                  onPress={() => {
                    tap();
                    setAppearance({ id: th.id });
                  }}
                  style={({ pressed }) => [styles.tile, { width: tileW }, pressed && { opacity: 0.8 }]}
                >
                  <Preview p={th.palette} selected={on} />
                  <View style={styles.tileName}>
                    <Txt v="label">{th.name}</Txt>
                    {on ? <MaterialCommunityIcons name="check-circle" size={18} color={C.text} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <Txt v="small" color={C.muted} style={{ marginTop: -S.s }}>
            {current.note}
          </Txt>
        </Panel>

        <Panel>
          <View style={styles.row}>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="label">Filament colour accents</Txt>
              <Txt v="small" color={C.muted}>
                Sliders, buttons and the progress column take the colour of the loaded spool. Off keeps the theme’s
                accent everywhere.
              </Txt>
            </View>
            <Switch
              accessibilityLabel="Filament colour accents"
              value={t.filamentAccent}
              onValueChange={(v) => {
                tap();
                setAppearance({ filamentAccent: v });
              }}
              trackColor={{ false: C.raised, true: C.plate }}
              thumbColor={C.onDark}
              ios_backgroundColor={C.raised}
            />
          </View>
        </Panel>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/debug')}
          style={({ pressed }) => [styles.link, pressed && { backgroundColor: C.raised }]}
        >
          <MaterialCommunityIcons name="bug-outline" size={22} color={C.muted} />
          <View style={{ flex: 1 }}>
            <Txt v="label">Debug log</Txt>
            <Txt v="small" color={C.muted}>
              What the app did and what the printer answered. Access codes and serials are hidden.
            </Txt>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={22} color={C.faint} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/about')}
          style={({ pressed }) => [styles.link, pressed && { backgroundColor: C.raised }]}
        >
          <MaterialCommunityIcons name="information-outline" size={22} color={C.muted} />
          <View style={{ flex: 1 }}>
            <Txt v="label">About BamLan</Txt>
            <Txt v="small" color={C.muted}>
              Credits, disclaimer, privacy and licences
            </Txt>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={22} color={C.faint} />
        </Pressable>
      </ScrollView>
    </View>
  );
}

/** A tiny printer screen drawn in the theme's own colours. */
function Preview({ p, selected }: { p: Palette; selected: boolean }) {
  return (
    <View style={[styles.preview, { backgroundColor: p.base, borderColor: selected ? C.text : C.line }]}>
      <View style={[styles.card, { backgroundColor: p.surface }]}>
        <View style={styles.cardTop}>
          <View style={styles.column}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={[styles.layer, { backgroundColor: i < 2 ? p.line : p.plate }]} />
            ))}
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={[styles.textBar, { backgroundColor: p.text, width: '80%' }]} />
            <View style={[styles.textBar, { backgroundColor: p.muted, width: '55%', height: 4 }]} />
          </View>
        </View>
        <View style={styles.cardBottom}>
          <View style={[styles.button, { backgroundColor: p.plate }]} />
          {[p.heat, p.done, p.paused, p.danger].map((c, i) => (
            <View key={i} style={[styles.dot, { backgroundColor: c }]} />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: S.m },
  tile: { width: '47%', gap: S.s },
  tileName: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  preview: { borderRadius: R.m, borderWidth: 2, padding: S.s, height: 96, justifyContent: 'center' },
  card: { borderRadius: 8, padding: S.s, gap: S.s },
  cardTop: { flexDirection: 'row', alignItems: 'flex-end', gap: S.s },
  column: { width: 14, gap: 2 },
  layer: { height: 4, borderRadius: 1 },
  textBar: { height: 6, borderRadius: 3 },
  cardBottom: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  button: { flex: 1, height: 10, borderRadius: 5 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: S.l },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    padding: S.l,
    borderRadius: R.l,
    backgroundColor: C.surface,
  },
}));
