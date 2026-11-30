import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Alerts } from '@/components/Alerts';
import { ConnectionBanner } from '@/components/ConnectionBanner';
import { NotifyPrompt } from '@/components/NotifyPrompt';
import { Ams } from '@/components/Ams';
import { CameraView } from '@/components/camera/CameraView';
import { Fans, Jog, SpeedPicker } from '@/components/Controls';
import { Header, IconButton } from '@/components/Header';
import { JobPanel } from '@/components/JobPanel';
import { Prepare } from '@/components/Prepare';
import { Section } from '@/components/Section';
import { Temps } from '@/components/Temps';
import { Toast, useToast } from '@/components/Toast';
import { Btn, Dot, Txt } from '@/components/ui';
import { cmd } from '@/lib/bambu/commands';
import { compareVersions, firmwareKeyFor } from '@/lib/bambu/firmware';
import { hold } from '@/lib/bambu/holds';
import { modelInfo } from '@/lib/bambu/models';
import { isActive } from '@/lib/bambu/state';
import { activeTray } from '@/lib/format';
import { useDiscovery } from '@/store/discovery';
import { cacheKey, useKnownLatest } from '@/store/firmware';
import { copySummary, useCopyJob } from '@/store/firmwareCopy';
import { setViewing } from '@/store/printWatch';
import { useLink, useSnapshot } from '@/store/printers';
import { C, R, S, accentFor, inkOn, themedStyles, useTheme } from '@/theme/tokens';

export default function PrinterScreen() {
  useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const link = useLink(id);
  const snap = useSnapshot(link);
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [focused, setFocused] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // While the printer is unreachable, listen for it: if it moved to a new IP, the saved address is fixed.
  useDiscovery(snap.status === 'offline' && snap.errorKind === 'unreachable');
  // From the last check on the Firmware screen: the printer screen itself never goes online.
  const fwKey = link
    ? firmwareKeyFor(link.config.model ?? snap.detectedModel ?? undefined, snap.printer?.productName)
    : null;
  const knownLatest = useKnownLatest(fwKey ? cacheKey(fwKey, link?.config.demo) : null);
  const copyJob = useCopyJob(id ?? '');
  const copyLine = copySummary(copyJob);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setViewing(id ?? null);
      return () => {
        setFocused(false);
        setViewing(null);
      };
    }, [id]),
  );

  if (!link) {
    return (
      <View style={styles.screen}>
        <Header title="Printer" back />
        <View style={{ padding: S.xl, gap: S.l }}>
          <Txt v="body" color={C.muted}>
            This printer was removed.
          </Txt>
          <Btn label="Back to printers" onPress={() => router.replace('/')} />
        </View>
      </View>
    );
  }

  const cfg = link.config;
  const p = snap.printer;
  const online = snap.status === 'online';
  // Controls use the filament colour, not the job-state colour (no red sliders after a stop).
  const accent = accentFor(activeTray(p)?.color);
  const model = modelInfo(cfg.model ?? snap.detectedModel ?? undefined);
  const busy = !!p && isActive(p.state);
  const fwUpdate = !!knownLatest && !!p?.firmware && compareVersions(knownLatest.version, p.firmware) > 0;
  const onSent = (ok: boolean) => {
    if (!ok) toast.show('Not connected. Command not sent.');
  };

  const statusColor = online ? (p ? C.done : C.muted) : snap.status === 'connecting' ? C.muted : C.danger;
  const statusText = online
    ? p
      ? 'Connected'
      : 'Waiting for data'
    : snap.status === 'connecting'
      ? p
        ? 'Reconnecting…'
        : 'Connecting…'
      : 'Not connected';

  return (
    <View style={styles.screen}>
      <Header
        title={cfg.name}
        back
        subtitle={
          <View style={styles.sub}>
            <Dot color={statusColor} size={7} />
            <Txt v="small" color={C.muted}>
              {model.id === 'OTHER' ? statusText : `${model.label}, ${statusText.toLowerCase()}`}
            </Txt>
          </View>
        }
        right={
          <IconButton
            icon="cog-outline"
            label="Printer settings"
            onPress={() => router.push({ pathname: '/edit', params: { id: cfg.id } })}
          />
        }
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + S.xxl }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={C.muted}
            colors={[C.plate]}
            progressBackgroundColor={C.surface}
            onRefresh={() => {
              setRefreshing(true);
              link.refresh();
              setTimeout(() => setRefreshing(false), 600);
            }}
          />
        }
      >
        <ConnectionBanner snap={snap} onRetry={() => link.reconnectNow()} />

        <CameraView
          config={cfg}
          detectedModel={snap.detectedModel}
          active={focused}
          connected={online}
          light={p?.light ?? null}
          onToggleLight={
            p?.light == null ? undefined : () => onSent(link.send(cmd.light(!p.light), hold.light(!p.light)))
          }
        />

        <Alerts snap={snap} model={cfg.model} />
        {!cfg.demo ? <NotifyPrompt printing={busy} /> : null}

        {p ? (
          // Not connected: the last known state, greyed out and not tappable.
          <View style={[styles.panels, !online && styles.stale]} pointerEvents={online ? 'auto' : 'none'}>
            <JobPanel link={link} snap={snap} onSent={onSent} />
            <Temps link={link} p={p} model={model} onSent={onSent} />
            {/* While a job runs: tune it. Otherwise: get ready for the next one. */}
            {busy ? (
              <SpeedPicker link={link} p={p} accent={accent} onSent={onSent} />
            ) : (
              <Prepare link={link} p={p} model={model} onSent={onSent} notify={toast.show} />
            )}
            <Ams link={link} p={p} model={model} busy={busy} onSent={onSent} notify={toast.show} />
            <Fans link={link} p={p} model={model} accent={accent} onSent={onSent} />
            {busy ? null : <Jog link={link} p={p} model={model} onSent={onSent} />}
            <Section
              id="details"
              title="Printer details"
              summary={copyLine ?? (fwUpdate ? 'Firmware update available' : p.firmware ? `Firmware ${p.firmware}` : cfg.host)}
              initiallyOpen={false}
            >
              <View style={{ gap: S.s }}>
                <Info label="Model" value={model.id === 'OTHER' ? p.productName || 'Unknown' : model.label} />
                <Info label="IP address" value={cfg.host} />
                <Info label="Serial" value={cfg.serial} />
                {p.nozzleDiameter ? (
                  <Info
                    label="Nozzle"
                    value={`${p.nozzleDiameter} mm${p.nozzleType ? `, ${p.nozzleType.replace(/_/g, ' ')}` : ''}`}
                  />
                ) : null}
                {p.wifi ? <Info label="Wi-Fi signal" value={p.wifi.replace('dBm', ' dBm')} /> : null}
              </View>
              <View>
                <NavRow
                  icon="chip"
                  label="Firmware"
                  value={copySummary(copyJob, true) ?? p.firmware ?? 'Unknown'}
                  badge={fwUpdate && !copyLine ? 'Update' : undefined}
                  onPress={() => router.push({ pathname: '/firmware', params: { id: cfg.id } })}
                />
                <NavRow
                  icon="sd"
                  label="SD card"
                  value={p.sdcard === false ? 'No card' : 'Files and timelapses'}
                  onPress={() => router.push({ pathname: '/files', params: { id: cfg.id } })}
                />
              </View>
            </Section>
          </View>
        ) : !online && snap.status !== 'connecting' ? (
          <Btn
            label="Check printer settings"
            onPress={() => router.push({ pathname: '/edit', params: { id: cfg.id } })}
          />
        ) : null}
      </ScrollView>
      <Toast msg={toast.msg} />
    </View>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Txt v="small" color={C.muted}>
        {label}
      </Txt>
      <Txt v="small" selectable>
        {value}
      </Txt>
    </View>
  );
}

function NavRow({
  icon,
  label,
  value,
  badge,
  onPress,
}: {
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  label: string;
  value: string;
  badge?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}${badge ? `, ${badge.toLowerCase()} available` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.nav, pressed && { backgroundColor: C.raised }]}
    >
      <MaterialCommunityIcons name={icon} size={22} color={C.muted} />
      <Txt v="label" style={{ flex: 1 }}>
        {label}
      </Txt>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: C.heat }]}>
          <Txt v="small" color={inkOn(C.heat)}>
            {badge}
          </Txt>
        </View>
      ) : null}
      <Txt v="small" color={C.muted} numberOfLines={1} style={{ flexShrink: 1 }}>
        {value}
      </Txt>
      <MaterialCommunityIcons name="chevron-right" size={22} color={C.faint} />
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  content: { paddingHorizontal: S.l, gap: S.m },
  panels: { gap: S.m },
  stale: { opacity: 0.4 },
  info: { flexDirection: 'row', justifyContent: 'space-between', gap: S.l },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    minHeight: 48,
    marginHorizontal: -S.s,
    paddingHorizontal: S.s,
    borderRadius: R.m,
  },
  badge: { paddingHorizontal: S.s, paddingVertical: 1, borderRadius: R.s },
}));
