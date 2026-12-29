import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BuildColumn } from '@/components/BuildColumn';
import { FoundPrinters } from '@/components/FoundPrinters';
import { Header, IconButton } from '@/components/Header';
import { HelperPanel, useHelper } from '@/components/HelperPanel';
import { Btn, Dot, Txt } from '@/components/ui';
import type { PrinterConfig } from '@/lib/bambu/connection';
import { isActive } from '@/lib/bambu/state';
import { duration, jobColor, progressColor, STATE_LABEL } from '@/lib/format';
import type { FoundPrinter } from '@/lib/discovery/ssdp';
import { useDiscovery } from '@/store/discovery';
import { copySummary, useCopyJob } from '@/store/firmwareCopy';
import { printers, useLink, usePrinterConfigs, useSnapshot } from '@/store/printers';
import { C, R, S, themedStyles, useTheme } from '@/theme/tokens';

function addFound(p: FoundPrinter) {
  router.push({
    pathname: '/edit',
    params: { serial: p.serial, ip: p.ip, name: p.name, model: p.model },
  });
}

export default function Home() {
  useTheme();
  const list = usePrinterConfigs();
  const insets = useSafeAreaInsets();
  // In a browser, printers are found and reached through the BamLan helper.
  const web = Platform.OS === 'web';
  const helper = useHelper();
  const disco = useDiscovery(!web || helper.status === 'found');
  const savedSerials = list.map((c) => c.serial);

  return (
    <View style={styles.screen}>
      <Header
        title="Printers"
        right={
          <View style={{ flexDirection: 'row' }}>
            {web ? null : (
              <IconButton icon="cube-outline" label="Models and Printables" onPress={() => router.push('/models')} />
            )}
            <IconButton icon="cog-outline" label="Settings" onPress={() => router.push('/settings')} />
            {list.length ? <IconButton icon="plus" label="Add printer" onPress={() => router.push('/edit')} /> : null}
          </View>
        }
      />
      <ScrollView
        contentContainerStyle={{
          padding: S.l,
          paddingBottom: insets.bottom + S.xxl,
          gap: S.m,
        }}
      >
        {web && list.length && list.some((c) => !c.demo) ? <HelperPanel compact /> : null}
        {list.length ? (
          <>
            {list.map((c) => (
              <PrinterRow key={c.id} config={c} />
            ))}
            <View style={{ marginTop: S.l }}>
              <FoundPrinters
                disco={disco}
                savedSerials={savedSerials}
                onPick={addFound}
                title="More printers on your network"
              />
            </View>
          </>
        ) : (
          <Empty
            found={<FoundPrinters disco={disco} savedSerials={savedSerials} onPick={addFound} />}
            anyFound={disco.found.length > 0}
          />
        )}
      </ScrollView>
    </View>
  );
}

function PrinterRow({ config }: { config: PrinterConfig }) {
  const link = useLink(config.id);
  const snap = useSnapshot(link);
  const copyLine = copySummary(useCopyJob(config.id));
  const p = snap.printer;
  const color = jobColor(snap);
  const online = snap.status === 'online' && !!p;

  let line: string;
  if (!online) line = snap.status === 'connecting' ? 'Connecting…' : (snap.error ?? 'Offline');
  else if (p.activity) line = p.activity.step ? `${p.activity.title}: ${p.activity.step.toLowerCase()}` : p.activity.title;
  else if (isActive(p.state) && p.remainingMin > 0) line = `${STATE_LABEL[p.state]}, ${duration(p.remainingMin)} left`;
  else if (p.bed.target > 0 && Math.abs(p.bed.temp - p.bed.target) > 2)
    line = `${STATE_LABEL[p.state]}, bed heating to ${p.bed.target}°`;
  else if (p.nozzle.target > 0 && Math.abs(p.nozzle.temp - p.nozzle.target) > 2)
    line = `${STATE_LABEL[p.state]}, nozzle heating to ${p.nozzle.target}°`;
  else line = STATE_LABEL[p.state];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${config.name}. ${line}${copyLine ? `. ${copyLine}` : ''}`}
      onPress={() => router.push({ pathname: '/printer/[id]', params: { id: config.id } })}
      onLongPress={() => router.push({ pathname: '/edit', params: { id: config.id } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.raised }]}
    >
      <BuildColumn
        progress={online && p.state !== 'idle' ? p.progress : 0}
        color={progressColor(snap)}
        layers={12}
        width={30}
        height={60}
        live={online && p.state === 'printing'}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="title" numberOfLines={1}>
          {config.name}
        </Txt>
        {online && p.jobName && p.state !== 'idle' ? (
          <Txt v="small" color={C.muted} numberOfLines={1}>
            {p.jobName}
          </Txt>
        ) : null}
        <View style={styles.status}>
          <Dot color={online ? color : snap.status === 'connecting' ? C.muted : C.danger} />
          <Txt v="small" numberOfLines={2} style={{ flex: 1 }}>
            {line}
          </Txt>
        </View>
        {copyLine ? (
          <View style={styles.status}>
            <MaterialCommunityIcons name="sd" size={14} color={C.muted} />
            <Txt v="small" color={C.muted} numberOfLines={1} style={{ flex: 1 }}>
              {copyLine}
            </Txt>
          </View>
        ) : null}
      </View>
      {online && isActive(p.state) ? (
        <Txt v="display" color={color}>
          {Math.round(p.progress)}%
        </Txt>
      ) : (
        <MaterialCommunityIcons name="chevron-right" size={24} color={C.faint} />
      )}
    </Pressable>
  );
}

function Empty({ found, anyFound }: { found: ReactNode; anyFound: boolean }) {
  return (
    <View style={styles.empty}>
      <Txt v="display">Add your printer</Txt>
      <Txt v="body" color={C.muted}>
        BamLan talks to your printer directly over your Wi-Fi. No cloud, no account.
      </Txt>
      {Platform.OS === 'web' ? <HelperPanel /> : null}
      {found}
      <Txt v="body" color={C.muted} style={{ marginTop: S.s }}>
        To add one by hand, you need three things from the printer’s screen:
      </Txt>
      <View style={{ gap: S.s }}>
        {[
          ['IP address', 'Network settings'],
          ['Access code', 'Under the LAN Only switch'],
          ['Serial number', 'Device info'],
        ].map(([what, where]) => (
          <View key={what} style={styles.need}>
            <Txt v="label">{what}</Txt>
            <Txt v="small" color={C.muted}>
              {where}
            </Txt>
          </View>
        ))}
      </View>
      <Txt v="small" color={C.muted}>
        On recent firmware, turn on LAN Only mode and Developer Mode so the printer accepts commands from apps like this
        one.
      </Txt>
      <View style={{ gap: S.m, marginTop: S.s }}>
        <Btn kind={anyFound ? 'plain' : 'primary'} label="Add printer by hand" onPress={() => router.push('/edit')} />
        <Btn
          kind="ghost"
          label="Try the demo printer"
          onPress={async () => {
            const id = await printers.addDemo();
            router.push({ pathname: '/printer/[id]', params: { id } });
          }}
        />
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.l,
    padding: S.l,
    borderRadius: R.l,
    backgroundColor: C.surface,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.s,
    marginTop: 2,
  },
  empty: { gap: S.l, paddingTop: S.xl },
  need: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingVertical: S.s,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
    gap: S.m,
  },
}));
