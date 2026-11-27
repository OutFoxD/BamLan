import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { cmd } from '@/lib/bambu/commands';
import type { ConnSnapshot, PrinterLink } from '@/lib/bambu/connection';
import { Hold, hold } from '@/lib/bambu/holds';
import { restartDemo } from '@/lib/bambu/demo';
import { isActive } from '@/lib/bambu/state';
import { activeTray, clockIn, duration, jobColor, STATE_LABEL } from '@/lib/format';
import { C, inkOn, S } from '@/theme/tokens';
import { BuildColumn } from './BuildColumn';
import { Sheet } from './Sheet';
import { Btn, Panel, Txt } from './ui';

export function JobPanel({ link, snap, onSent }: { link: PrinterLink; snap: ConnSnapshot; onSent: (ok: boolean) => void }) {
  const [confirmStop, setConfirmStop] = useState(false);
  const p = snap.printer;
  const color = jobColor(snap);
  if (!p) return null;

  const active = isActive(p.state);
  const tray = activeTray(p);
  const live = snap.status === 'online' && p.state === 'printing';
  const showTime = active && p.remainingMin > 0;

  let headline: string;
  if (p.state === 'idle') headline = 'Ready to print';
  else if (p.state === 'finished') headline = 'Print finished';
  else if (p.state === 'failed') headline = 'Print stopped';
  else if (showTime) headline = `${duration(p.remainingMin)} left`;
  else headline = STATE_LABEL[p.state];

  const send = (c: ReturnType<typeof cmd.pause>, h?: Hold) => onSent(link.send(c, h));

  return (
    <Panel style={styles.panel}>
      <View style={styles.row}>
        <BuildColumn progress={p.state === 'idle' ? 0 : p.progress} color={color} live={live} />
        <View style={styles.info}>
          <View style={[styles.state, { backgroundColor: color }]}>
            <Txt v="small" color={inkOn(color)} style={styles.stateText}>
              {STATE_LABEL[p.state]}
            </Txt>
          </View>
          <Txt v="display" numberOfLines={2} adjustsFontSizeToFit>
            {headline}
          </Txt>
          {showTime ? (
            <Txt v="label" color={C.muted}>
              Done at {clockIn(p.remainingMin)}
            </Txt>
          ) : null}
          {p.jobName && p.state !== 'idle' ? (
            <Txt v="body" numberOfLines={2} style={{ marginTop: S.s }}>
              {p.jobName}
            </Txt>
          ) : null}
        </View>
      </View>

      {p.state !== 'idle' ? (
        <View style={styles.stats}>
          <Stat value={`${Math.round(p.progress)}%`} label="done" />
          <Stat value={p.totalLayers ? `${p.layer}/${p.totalLayers}` : '–'} label="layers" />
          {p.stage && p.stage !== 'Printing' ? (
            <Stat value={p.stage} label="step" wide />
          ) : tray ? (
            <Stat value={tray.name} label="filament" wide />
          ) : null}
        </View>
      ) : null}

      {p.printError ? (
        <View style={styles.err}>
          <MaterialCommunityIcons name="alert-octagon" size={18} color={C.danger} />
          <Txt v="small" color={C.text} style={{ flex: 1 }}>
            Printer reported error {p.printError}
          </Txt>
        </View>
      ) : null}

      {active ? (
        <View style={styles.actions}>
          {p.state === 'paused' ? (
            <Btn
              kind="primary"
              accent={C.paused}
              label="Resume"
              icon={<MaterialCommunityIcons name="play" size={20} color={inkOn(C.paused)} />}
              onPress={() => send(cmd.resume(), hold.state('printing'))}
              style={{ flex: 1 }}
            />
          ) : (
            <Btn
              label="Pause"
              icon={<MaterialCommunityIcons name="pause" size={20} color={C.text} />}
              onPress={() => send(cmd.pause(), hold.state('paused'))}
              style={{ flex: 1 }}
            />
          )}
          <Btn kind="danger" label="Stop" onPress={() => setConfirmStop(true)} style={{ flex: 1 }} />
        </View>
      ) : link.config.demo && p.state !== 'idle' ? (
        <View style={styles.actions}>
          <Btn label="Run the demo print again" onPress={() => restartDemo(link)} style={{ flex: 1 }} />
        </View>
      ) : null}

      <Sheet visible={confirmStop} onClose={() => setConfirmStop(false)} title="Stop this print?">
        <Txt v="body" color={C.muted} style={{ marginBottom: S.xl }}>
          {p.jobName || 'The current job'} will be cancelled. A stopped print can’t be resumed.
        </Txt>
        <View style={styles.actions}>
          <Btn label="Keep printing" onPress={() => setConfirmStop(false)} style={{ flex: 1 }} />
          <Btn
            kind="primary"
            accent={C.danger}
            label="Stop print"
            onPress={() => {
              setConfirmStop(false);
              send(cmd.stop(), { ...hold.state('failed'), confirmed: (s) => !isActive(s.state) });
            }}
            style={{ flex: 1 }}
          />
        </View>
      </Sheet>
    </Panel>
  );
}

function Stat({ value, label, wide }: { value: string; label: string; wide?: boolean }) {
  return (
    <View style={[styles.stat, wide && { flex: 2 }]}>
      <Txt v="num" numberOfLines={1}>
        {value}
      </Txt>
      <Txt v="small" color={C.muted}>
        {label}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: S.l },
  row: { flexDirection: 'row', gap: S.xl, alignItems: 'flex-end' },
  info: { flex: 1, gap: S.xs },
  state: {
    alignSelf: 'flex-start',
    paddingHorizontal: S.s,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: S.xs,
  },
  stateText: { fontFamily: 'Barlow_600SemiBold' },
  stats: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
    paddingTop: S.m,
    gap: S.m,
  },
  stat: { flex: 1 },
  err: { flexDirection: 'row', gap: S.s, alignItems: 'center' },
  actions: { flexDirection: 'row', gap: S.m },
});
