import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { cmd } from '@/lib/bambu/commands';
import type { ConnSnapshot, PrinterLink } from '@/lib/bambu/connection';
import { Hold, hold } from '@/lib/bambu/holds';
import { restartDemo } from '@/lib/bambu/demo';
import { isActive } from '@/lib/bambu/state';
import { activeTray, clockIn, duration, jobColor, progressColor, STATE_LABEL } from '@/lib/format';
import { printErrorText } from '@/lib/bambu/messages';
import { C, S, inkOn, themedStyles } from '@/theme/tokens';
import { BuildColumn } from './BuildColumn';
import { Sheet } from './Sheet';
import { Btn, Panel, Txt } from './ui';

export function JobPanel({
  link,
  snap,
  onSent,
}: {
  link: PrinterLink;
  snap: ConnSnapshot;
  onSent: (ok: boolean) => void;
}) {
  const [confirmStop, setConfirmStop] = useState(false);
  const p = snap.printer;
  const color = jobColor(snap);
  if (!p) return null;

  const active = isActive(p.state);
  const tray = activeTray(p);
  const live = snap.status === 'online' && p.state === 'printing';
  const showTime = active && p.remainingMin > 0;

  let headline: string;
  if (p.state === 'finished') headline = 'Print finished';
  else if (p.state === 'failed') headline = 'Print stopped';
  else if (showTime) headline = `${duration(p.remainingMin)} left`;
  else headline = STATE_LABEL[p.state];

  const send = (c: ReturnType<typeof cmd.pause>, h?: Hold) => onSent(link.send(c, h));

  // Nothing running: a slim line instead of an empty progress column.
  if (p.state === 'idle') {
    return (
      <Panel style={styles.idle}>
        <View style={[styles.idleMark, { backgroundColor: color }]} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="title">Ready to print</Txt>
          <Txt v="small" color={C.muted}>
            Start prints from Bambu Studio or the printer’s screen.
          </Txt>
        </View>
      </Panel>
    );
  }

  return (
    <Panel style={styles.panel}>
      <View style={styles.row}>
        <BuildColumn progress={p.progress} color={progressColor(snap)} live={live} />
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
          {p.jobName ? (
            <Txt v="body" numberOfLines={2} style={{ marginTop: S.s }}>
              {p.jobName}
            </Txt>
          ) : null}
        </View>
      </View>

      {active ? (
        <View style={styles.stats}>
          <Stat value={`${Math.round(p.progress)}%`} label="done" />
          <Stat value={p.totalLayers ? `${p.layer}/${p.totalLayers}` : '–'} label="layers" />
          {p.stage && p.stage !== 'Printing' ? (
            <Stat value={p.stage} label="step" wide />
          ) : tray ? (
            <Stat value={tray.name} label="filament" wide />
          ) : null}
        </View>
      ) : p.state === 'failed' && p.progress > 0 ? (
        <Txt v="small" color={C.muted} style={{ marginTop: -S.s }}>
          Stopped at {Math.round(p.progress)}%{p.totalLayers ? `, layer ${p.layer} of ${p.totalLayers}` : ''}
        </Txt>
      ) : null}

      {p.printError ? (
        <View style={styles.err}>
          <MaterialCommunityIcons name="alert-octagon" size={18} color={C.danger} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="small" color={C.text}>
              {printErrorText(p.printError, link.config.model ?? snap.detectedModel) ?? 'The printer reported an error.'}
            </Txt>
            <Txt v="small" color={C.muted}>
              Error {p.printError}
            </Txt>
          </View>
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
      ) : link.config.demo ? (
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
              send(cmd.stop(), {
                ...hold.state('failed'),
                confirmed: (s) => !isActive(s.state),
              });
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

const styles = themedStyles(() => ({
  panel: { gap: S.l },
  idle: { flexDirection: 'row', alignItems: 'center', gap: S.l },
  idleMark: { width: 6, alignSelf: 'stretch', borderRadius: 3 },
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
}));
