import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { cmd } from '@/lib/bambu/commands';
import type { ConnSnapshot, PrinterLink } from '@/lib/bambu/connection';
import { Hold, hold } from '@/lib/bambu/holds';
import { restartDemo } from '@/lib/bambu/demo';
import { isActive, isAmsHt, PrinterStatus, printErrorPlace, trayAt, trayPlace } from '@/lib/bambu/state';
import { activeTray, clockIn, duration, filamentColor, jobColor, progressColor, STATE_LABEL } from '@/lib/format';
import { hmsLevel, printErrorText } from '@/lib/bambu/messages';
import { C, S, inkOn, needsEdge, themedStyles } from '@/theme/tokens';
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

  // Busy outside a print (loading filament after one, say): show that, not the last job.
  if (p.activity) return <ActivityPanel p={p} link={link} onSent={onSent} />;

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

      {p.printError && printErrorPlace(p, hmsLevel) === 'job' ? (
        <View style={styles.err}>
          <MaterialCommunityIcons name="alert-octagon" size={18} color={C.danger} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="small" color={C.text}>
              {printErrorText(p.printError, link.config.model ?? snap.detectedModel) ??
                'The printer reported an error.'}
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

/**
 * What the printer does outside a print, with the spool it loads. A load that hit a
 * problem waits for an answer, like the printer's own screen: Retry, continue (the
 * filament is through), or Stop.
 */
function ActivityPanel({ p, link, onSent }: { p: PrinterStatus; link: PrinterLink; onSent: (ok: boolean) => void }) {
  const a = p.activity!;
  const filament = a.kind === 'load' || a.kind === 'unload';
  const stuck = filament && (!!p.printError || p.hms.some((h) => hmsLevel(h.code) !== 4));
  const answer = (param: 'resume' | 'done' | 'abort') => {
    const ok = link.send(cmd.amsControl(param));
    // Stopping also clears the error, so the printer doesn't keep waiting on its dialog.
    if (ok && param === 'abort' && p.printError) for (const c of cmd.clearPrintError(p.printError)) link.send(c);
    onSent(ok);
  };
  const tray = trayAt(p, a.target);
  const color = tray && !tray.empty ? tray.color : (filamentColor(p) ?? C.plate);
  const where = !tray
    ? null
    : tray.amsId === 255
      ? 'external spool'
      : p.ams.length > 1 || isAmsHt(tray.amsId)
        ? trayPlace(tray, p.ams)
        : `slot ${tray.slot + 1}`;
  const last = p.jobName && (p.state === 'finished' || p.state === 'failed') ? p.jobName : null;
  return (
    <Panel style={{ gap: S.l }}>
      <View style={styles.idle}>
        <Pulse color={color} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="title">{a.title}</Txt>
          {stuck ? (
            <Txt v="small" color={C.danger}>
              Stopped{a.step ? ` at “${a.step.toLowerCase()}”` : ''}. The printer waits for you.
            </Txt>
          ) : a.step ? (
            <Txt v="small" color={C.text}>
              {a.step}
            </Txt>
          ) : null}
          {tray && where ? (
            <Txt v="small" color={C.muted}>
              {tray.name || tray.type || 'Filament'} from {where}
            </Txt>
          ) : null}
          {last ? (
            <Txt v="small" color={C.faint} numberOfLines={1}>
              Last print: {last}, {p.state === 'finished' ? 'finished' : 'stopped'}
            </Txt>
          ) : null}
        </View>
      </View>
      {stuck ? (
        <View style={{ gap: S.s }}>
          <View style={styles.actions}>
            <Btn kind="primary" label="Retry" onPress={() => answer('resume')} style={{ flex: 1 }} />
            <Btn kind="danger" label="Stop loading" onPress={() => answer('abort')} style={{ flex: 1 }} />
          </View>
          {a.kind === 'load' ? (
            <Btn label="It comes out of the nozzle: continue" onPress={() => answer('done')} />
          ) : null}
        </View>
      ) : filament ? (
        <View style={styles.actions}>
          <Btn
            label={a.kind === 'unload' ? 'Stop unloading' : 'Stop loading'}
            onPress={() => answer('abort')}
            style={{ flex: 1 }}
          />
        </View>
      ) : null}
    </Panel>
  );
}

/** A spool-coloured dot that breathes while the printer works. */
function Pulse({ color }: { color: string }) {
  const [v] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <Animated.View
      style={[
        styles.pulse,
        { backgroundColor: color, opacity: v },
        needsEdge(color) && { borderWidth: 1, borderColor: C.faint },
      ]}
    />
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
  pulse: { width: 28, height: 28, borderRadius: 14 },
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
