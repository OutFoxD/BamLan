import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header } from '@/components/Header';
import { HelperPanel } from '@/components/HelperPanel';
import { Btn, Panel, tap, Txt } from '@/components/ui';
import { setAppearance } from '@/store/appearance';
import {
  checkForUpdate,
  installNow,
  openInstallPermission,
  selfUpdating,
  setAutoUpdate,
  useAppUpdate,
  useUpdateSettings,
} from '@/store/appUpdate';
import { NotifySettings, setNotifySettings, useNotifySettings } from '@/store/notifySettings';
import { refreshPrintWatch, sendTestNotification } from '@/store/printWatch';
import { appVersion, versionLabel } from '@/lib/appVersion';
import { formatBytes } from '@/lib/format';
import { noteLines } from '@/lib/update/releases';
import { C, Palette, R, S, THEMES, themedStyles, useTheme } from '@/theme/tokens';

import { background } from '../../modules/bamlan-background';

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
        {Platform.OS === 'web' ? <HelperPanel /> : null}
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

        <NotificationsPanel />

        {selfUpdating ? <UpdatesPanel /> : null}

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

        <Txt v="small" color={C.faint} style={{ textAlign: 'center' }} selectable>
          BamLan {versionLabel}
        </Txt>
      </ScrollView>
    </View>
  );
}

const EVENT_ROWS: { key: keyof NotifySettings['events']; label: string; note?: string }[] = [
  { key: 'finished', label: 'Print finished' },
  { key: 'failed', label: 'Print failed or stopped' },
  { key: 'paused', label: 'Print paused', note: 'Filament ran out, the cover came off and the like. Not when you pause it.' },
  { key: 'attention', label: 'Printer needs attention', note: 'A new message from the printer during a print.' },
  { key: 'lost', label: 'Lost the connection during a print', note: 'After 3 minutes without an answer.' },
  { key: 'firstLayer', label: 'First layer done', note: 'With a photo, to check that it sticks.' },
];

function NotificationsPanel() {
  const n = useNotifySettings();
  const [allowed, setAllowed] = useState(() => background.notificationsEnabled());
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  if (!background.available)
    return (
      <Panel style={{ gap: S.s }}>
        <Txt v="title">Notifications</Txt>
        <Txt v="small" color={C.muted}>
          Print notifications work in the Android app.
        </Txt>
      </Panel>
    );
  return (
    <Panel style={{ gap: S.l }}>
      <Txt v="title">Notifications</Txt>
      {!allowed ? (
        <View style={{ gap: S.s }}>
          <Txt v="small" color={C.muted}>
            Notifications are off for BamLan, so none of these arrive.
          </Txt>
          <Btn
            label="Allow notifications"
            kind="primary"
            onPress={async () => {
              const ok = await background.askForNotifications();
              setAllowed(ok);
              // Asked before and refused: only the system settings can turn them on now.
              if (!ok) void Linking.openSettings();
              refreshPrintWatch();
            }}
          />
        </View>
      ) : null}
      <ToggleRow
        label="Keep watching while BamLan is closed"
        note="Stays connected to a printer while it prints and shows the progress in a notification. Uses a little battery while a print runs."
        value={n.background}
        onChange={(v) => {
          setNotifySettings({ background: v });
          refreshPrintWatch();
        }}
      />
      <ToggleRow
        label="Camera photo"
        note="With finished, failed and first layer notifications."
        value={n.photo}
        onChange={(v) => setNotifySettings({ photo: v })}
      />
      <View style={styles.divider} />
      {EVENT_ROWS.map((r) => (
        <ToggleRow
          key={r.key}
          label={r.label}
          note={r.note}
          value={n.events[r.key]}
          onChange={(v) => setNotifySettings({ events: { [r.key]: v } })}
        />
      ))}
      <View style={styles.divider} />
      <View style={{ gap: S.s }}>
        <Btn
          label="Send a test notification"
          busy={testing}
          disabled={!allowed}
          onPress={async () => {
            setTesting(true);
            setTestResult(null);
            setTestResult(await sendTestNotification());
            setTesting(false);
          }}
        />
        <Txt v="small" color={C.muted}>
          {testResult ?? 'Uses a photo from the first connected printer. Taking it can take a few seconds.'}
        </Txt>
      </View>
    </Panel>
  );
}

function checkedText(at: number): string {
  const d = new Date(at);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `today at ${time}` : `${d.toLocaleDateString()} at ${time}`;
}

function UpdatesPanel() {
  const u = useAppUpdate();
  const s = useUpdateSettings();
  const update = 'update' in u ? u.update : undefined;
  const notes = update && (u.step === 'ready' || u.step === 'permission') ? noteLines(update.notes) : [];

  let status: string;
  switch (u.step) {
    case 'idle':
      status = s.lastCheck
        ? `BamLan ${appVersion}. Last checked ${checkedText(s.lastCheck)}.`
        : `BamLan ${appVersion}. Not checked yet.`;
      break;
    case 'checking':
      status = 'Checking GitHub for a newer version…';
      break;
    case 'current':
      status = `BamLan ${appVersion} is the newest version. Checked ${checkedText(u.checkedAt)}.`;
      break;
    case 'downloading':
      status = u.waiting
        ? `Downloading BamLan ${u.update.version}: ${u.waiting}`
        : `Downloading BamLan ${u.update.version}: ${formatBytes(u.bytes)} of ${formatBytes(u.total)}. It keeps going if you leave BamLan.`;
      break;
    case 'ready':
      status = `BamLan ${u.update.version} is downloaded and ready to install. You have ${appVersion}.`;
      break;
    case 'permission':
      status = `BamLan ${u.update.version} is downloaded. Android needs your OK before BamLan can install its own updates: turn on “Allow from this source”, then come back.`;
      break;
    case 'installing':
      status = `Installing BamLan ${u.update.version}. Confirm on Android’s screen; BamLan closes and updates.`;
      break;
    case 'error':
      status = u.message;
      break;
  }

  return (
    <Panel style={{ gap: S.l }}>
      <Txt v="title">App updates</Txt>
      <View style={{ gap: S.s }}>
        <Txt v="small" color={u.step === 'error' ? C.danger : C.muted}>
          {status}
        </Txt>
        {notes.length ? (
          <View style={{ gap: 2 }}>
            {notes.map((line, i) => (
              <Txt key={i} v="small" color={C.muted}>
                • {line}
              </Txt>
            ))}
          </View>
        ) : null}
      </View>
      {u.step === 'ready' ? <Btn label={`Install ${u.update.version}`} kind="primary" onPress={installNow} /> : null}
      {u.step === 'permission' ? (
        <Btn label="Allow installing updates" kind="primary" onPress={openInstallPermission} />
      ) : null}
      {u.step === 'idle' || u.step === 'current' || u.step === 'checking' || u.step === 'error' ? (
        <Btn
          label={u.step === 'error' ? 'Try again' : 'Check now'}
          busy={u.step === 'checking'}
          onPress={() => void checkForUpdate(true)}
        />
      ) : null}
      {update?.page ? (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(update.page!)}>
          <Txt v="small" color={C.text}>
            See what’s new in {update.version} on GitHub
          </Txt>
        </Pressable>
      ) : null}
      <View style={styles.divider} />
      <ToggleRow
        label="Update automatically"
        note="Checks GitHub when BamLan starts, downloads a newer version and installs it. Android asks you to confirm."
        value={s.auto}
        onChange={setAutoUpdate}
      />
    </Panel>
  );
}

function ToggleRow({
  label,
  note,
  value,
  onChange,
}: {
  label: string;
  note?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="label">{label}</Txt>
        {note ? (
          <Txt v="small" color={C.muted}>
            {note}
          </Txt>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={(v) => {
          tap();
          onChange(v);
        }}
        trackColor={{ false: C.raised, true: C.plate }}
        thumbColor={C.onDark}
        ios_backgroundColor={C.raised}
      />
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
  divider: { height: 1, backgroundColor: C.line },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    padding: S.l,
    borderRadius: R.l,
    backgroundColor: C.surface,
  },
}));
