import { useMemo, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header } from '@/components/Header';
import { Panel, Txt } from '@/components/ui';
import licenses from '@/generated/licenses.json';
import { C, R, S, themedStyles, useTheme } from '@/theme/tokens';
import { versionLabel } from '@/lib/appVersion';
import { selfUpdating } from '@/store/appUpdate';

type Pkg = { name: string; version: string; license: string; copyright: string };

export default function About() {
  useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState<string | null>(null);

  const groups = useMemo(() => {
    const m = new Map<string, Pkg[]>();
    for (const p of licenses.packages as Pkg[]) m.set(p.license, [...(m.get(p.license) ?? []), p]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, []);
  const texts = licenses.texts as Record<string, string>;

  return (
    <View style={styles.screen}>
      <Header title="About" back />
      <ScrollView contentContainerStyle={{ padding: S.l, gap: S.m, paddingBottom: insets.bottom + S.xxl }}>
        <View style={styles.hero}>
          <Image source={require('../../assets/icon.png')} style={styles.icon} accessibilityIgnoresInvertColors />
          <View>
            <Txt v="display">BamLan</Txt>
            <Txt v="small" color={C.muted}>
              Version {versionLabel}
            </Txt>
          </View>
        </View>

        <Panel style={styles.gap}>
          <Txt v="title">Credits</Txt>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Made by protofox.at. Opens the website"
            onPress={() => void Linking.openURL('https://protofox.at')}
            style={({ pressed }) => [styles.credit, pressed && { opacity: 0.6 }]}
          >
            <Txt v="small" color={C.muted}>
              Made by
            </Txt>
            <Txt v="label" color={C.plate}>
              protofox.at
            </Txt>
          </Pressable>
          <View style={styles.credit}>
            <Txt v="small" color={C.muted}>
              Designed and coded with
            </Txt>
            <Txt v="label">Claude by Anthropic</Txt>
          </View>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Printer message texts from ha-bambulab. Opens the project"
            onPress={() => void Linking.openURL('https://github.com/greghesp/ha-bambulab')}
            style={({ pressed }) => [styles.credit, pressed && { opacity: 0.6 }]}
          >
            <Txt v="small" color={C.muted}>
              Printer message texts by Bambu Lab, collected by
            </Txt>
            <Txt v="label" color={C.plate}>
              ha-bambulab (MIT)
            </Txt>
          </Pressable>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Slicing by Kiri:Moto from Grid.Space, MIT licence. Opens the project"
            onPress={() => void Linking.openURL('https://github.com/GridSpace/grid-apps')}
            style={({ pressed }) => [styles.credit, pressed && { opacity: 0.6 }]}
          >
            <Txt v="small" color={C.muted}>
              Slicing by
            </Txt>
            <Txt v="label" color={C.plate}>
              Kiri:Moto, Grid.Space (MIT)
            </Txt>
          </Pressable>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Source code on GitHub, PolyForm Noncommercial license. Opens the project"
            onPress={() => void Linking.openURL('https://github.com/OutFoxD/BamLan')}
            style={({ pressed }) => [styles.credit, pressed && { opacity: 0.6 }]}
          >
            <Txt v="small" color={C.muted}>
              Source code, free for noncommercial use
            </Txt>
            <Txt v="label" color={C.plate}>
              github.com/OutFoxD/BamLan
            </Txt>
          </Pressable>
        </Panel>

        <Panel style={styles.gap}>
          <Txt v="title">Independent app</Txt>
          <Txt v="body" color={C.muted}>
            BamLan is an independent app. It is not made, endorsed, sponsored or supported by Bambu Lab. Bambu Lab and
            the names of its printers are trademarks of their owner and appear here only to say which printers the app
            works with.
          </Txt>
        </Panel>

        <Panel style={styles.gap}>
          <Txt v="title">Use at your own risk</Txt>
          <Txt v="body" color={C.muted}>
            BamLan sends commands to your printer: it heats, moves, pauses and stops it. Only control a printer you can
            keep an eye on, and follow the printer maker’s safety instructions. The app is provided as is, without any
            warranty, and you use it at your own risk.
          </Txt>
        </Panel>

        <Panel style={styles.gap}>
          <Txt v="title">Privacy</Txt>
          <Txt v="body" color={C.muted}>
            BamLan has no servers, no accounts, no analytics and no ads, and it collects no data about you. It talks to
            the printers you add, directly over your local network. It only goes online when you open a printer’s
            Firmware screen: then it reads Bambu Lab’s wiki and download page for that model and, if you ask, downloads
            the firmware from Bambu Lab.{' '}
            {selfUpdating
              ? 'This version, from GitHub, also asks GitHub for a newer BamLan when it starts and downloads it (you can turn that off in Settings). '
              : ''}
            Printables opens in an in-app browser, as the website it is, and downloaded models stay on this phone. To slice,
            BamLan loads the Kiri:Moto slicer from grid.space; the model and the slicing stay on the phone.{' '}
            The printers’ addresses and serial numbers are stored on this phone; access codes are kept in the phone’s
            encrypted storage. Removing a printer or the app deletes them.
          </Txt>
        </Panel>

        <Panel style={styles.gap}>
          <Txt v="title">Open-source software</Txt>
          <Txt v="small" color={C.muted}>
            BamLan is built with these open-source components. Tap a license to read it.
          </Txt>
          {groups.map(([license, pkgs]) => (
            <View key={license} style={{ gap: S.xs }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open === license }}
                onPress={() => setOpen(open === license ? null : license)}
                style={styles.licenseHead}
              >
                <Txt v="label" style={{ flexShrink: 1 }}>
                  {license}
                </Txt>
                <Txt v="small" color={C.plate}>
                  {open === license ? 'Hide license' : 'Show license'}
                </Txt>
              </Pressable>
              {open === license && texts[license] ? (
                <View style={styles.licenseText}>
                  <Txt v="small" color={C.muted} selectable>
                    {texts[license]}
                  </Txt>
                </View>
              ) : null}
              {pkgs.map((p) => (
                <View key={p.name} style={styles.pkg}>
                  <Txt v="small">
                    {p.name}
                    {p.version ? ` ${p.version}` : ''}
                  </Txt>
                  {p.copyright ? (
                    <Txt v="small" color={C.faint}>
                      {p.copyright}
                    </Txt>
                  ) : null}
                </View>
              ))}
            </View>
          ))}
        </Panel>
      </ScrollView>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  hero: { flexDirection: 'row', alignItems: 'center', gap: S.l, paddingVertical: S.m },
  icon: { width: 72, height: 72, borderRadius: R.l },
  gap: { gap: S.s },
  licenseHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: S.m,
    paddingTop: S.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  licenseText: { backgroundColor: C.base, borderRadius: R.m, padding: S.m },
  pkg: { paddingVertical: 2 },
  // Label above its value: side by side, long values ran off the screen.
  credit: { gap: 2, paddingVertical: S.xs },
}));
