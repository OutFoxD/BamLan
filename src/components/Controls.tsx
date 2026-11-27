import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { cmd, extrudeGcode, fanGcode, FanId, HOME_GCODE, jogGcode, SPEED_LEVELS, SpeedLevel } from '@/lib/bambu/commands';
import type { PrinterLink } from '@/lib/bambu/connection';
import { hold } from '@/lib/bambu/holds';
import type { PrinterStatus } from '@/lib/bambu/state';
import { C, R, S } from '@/theme/tokens';
import { Btn, Panel, SectionHead, tap, Txt } from './ui';

// ------------------------------------------------------------------ speed

export function SpeedPicker({
  link,
  p,
  accent,
  onSent,
}: {
  link: PrinterLink;
  p: PrinterStatus;
  accent: string;
  onSent: (ok: boolean) => void;
}) {
  // Printers ignore speed changes unless a job is running.
  const enabled = p.state === 'printing' || p.state === 'paused' || p.state === 'preparing';
  return (
    <Panel>
      <SectionHead
        title="Speed"
        right={
          <Txt v="label" color={C.muted}>
            {p.speedPercent}%
          </Txt>
        }
      />
      <View style={styles.seg}>
        {SPEED_LEVELS.map((s) => {
          const on = p.speedLevel === s.level;
          return (
            <Pressable
              key={s.level}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled: !enabled }}
              accessibilityLabel={`${s.label}, ${s.percent} percent`}
              disabled={!enabled}
              onPress={() => {
                tap();
                onSent(link.send(cmd.speed(s.level as SpeedLevel), hold.speed(s.level as SpeedLevel)));
              }}
              style={[styles.segItem, on && { backgroundColor: enabled ? accent : C.line }]}
            >
              <Txt v="label" color={on && enabled ? C.base : enabled ? C.text : C.faint} numberOfLines={1} adjustsFontSizeToFit>
                {s.label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      {!enabled ? (
        <Txt v="small" color={C.muted} style={{ marginTop: S.s }}>
          Speed can be changed while a print is running.
        </Txt>
      ) : null}
    </Panel>
  );
}

// ------------------------------------------------------------------ fans

const FAN_ROWS: { id: FanId; label: string; key: 'part' | 'aux' | 'chamber' }[] = [
  { id: 'part', label: 'Part cooling', key: 'part' },
  { id: 'aux', label: 'Auxiliary', key: 'aux' },
  { id: 'chamber', label: 'Chamber', key: 'chamber' },
];

export function Fans({
  link,
  p,
  accent,
  onSent,
}: {
  link: PrinterLink;
  p: PrinterStatus;
  accent: string;
  onSent: (ok: boolean) => void;
}) {
  return (
    <Panel style={{ gap: S.l }}>
      <SectionHead title="Fans" />
      {FAN_ROWS.map((f) => (
        <FanBar
          key={f.id}
          label={f.label}
          value={p.fans[f.key]}
          accent={accent}
          onChange={(pct) =>
            onSent(link.send(cmd.gcode(fanGcode(f.id, pct)), hold.fan(f.id, pct)))
          }
        />
      ))}
    </Panel>
  );
}

function FanBar({
  label,
  value,
  accent,
  onChange,
}: {
  label: string;
  value: number;
  accent: string;
  onChange: (pct: number) => void;
}) {
  const steps = 10;
  const lit = Math.round(value / 10);
  return (
    <View>
      <View style={styles.fanHead}>
        <Txt v="label">{label}</Txt>
        <Txt v="num" color={value ? C.text : C.faint}>
          {value ? `${value}%` : 'Off'}
        </Txt>
      </View>
      <View style={styles.fanBar} accessibilityRole="adjustable" accessibilityLabel={`${label} fan`} accessibilityValue={{ now: value, min: 0, max: 100 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Turn ${label.toLowerCase()} fan off`}
          hitSlop={{ top: 10, bottom: 10 }}
          onPress={() => {
            tap();
            onChange(0);
          }}
          style={[styles.fanOff, lit === 0 && { backgroundColor: C.text }]}
        >
          <Txt v="small" color={lit === 0 ? C.base : C.muted}>
            Off
          </Txt>
        </Pressable>
        {Array.from({ length: steps }, (_, i) => {
          const pct = (i + 1) * 10;
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`${label} fan ${pct} percent`}
              hitSlop={{ top: 10, bottom: 10 }}
              onPress={() => {
                tap();
                onChange(pct);
              }}
              style={[styles.fanSeg, { backgroundColor: i < lit ? accent : C.raised }]}
            />
          );
        })}
      </View>
    </View>
  );
}

// ------------------------------------------------------------------ jog

const STEPS = [1, 10];

export function Jog({ link, p, onSent }: { link: PrinterLink; p: PrinterStatus; onSent: (ok: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(10);
  const busy = p.state === 'printing' || p.state === 'preparing' || p.state === 'paused';
  const g = (code: string) => onSent(link.send(cmd.gcode(code)));
  const hot = p.nozzle.temp >= 170;

  return (
    <Panel>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.jogHead}
      >
        <Txt v="title">Move</Txt>
        <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={24} color={C.muted} />
      </Pressable>
      {open ? (
        busy ? (
          <Txt v="body" color={C.muted} style={{ marginTop: S.m }}>
            Moving the toolhead is disabled while a print is running.
          </Txt>
        ) : (
          <View style={{ gap: S.l, marginTop: S.l }}>
            <View style={styles.seg}>
              {STEPS.map((s) => (
                <Pressable
                  key={s}
                  onPress={() => setStep(s)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: step === s }}
                  style={[styles.segItem, step === s && { backgroundColor: C.text }]}
                >
                  <Txt v="label" color={step === s ? C.base : C.text}>
                    {s} mm
                  </Txt>
                </Pressable>
              ))}
            </View>
            <View style={styles.jogRow}>
              <View style={styles.pad}>
                <Cell />
                <Arrow icon="arrow-up" label="Y plus" onPress={() => g(jogGcode('Y', step))} />
                <Cell />
                <Arrow icon="arrow-left" label="X minus" onPress={() => g(jogGcode('X', -step))} />
                <Arrow icon="home" label="Home all axes" onPress={() => g(HOME_GCODE)} />
                <Arrow icon="arrow-right" label="X plus" onPress={() => g(jogGcode('X', step))} />
                <Cell />
                <Arrow icon="arrow-down" label="Y minus" onPress={() => g(jogGcode('Y', -step))} />
                <Cell />
              </View>
              <View style={styles.zCol}>
                <Txt v="small" color={C.muted} style={{ textAlign: 'center' }}>
                  Bed
                </Txt>
                <Arrow icon="arrow-up-bold" label="Bed up" onPress={() => g(jogGcode('Z', -step))} />
                <Arrow icon="arrow-down-bold" label="Bed down" onPress={() => g(jogGcode('Z', step))} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: S.m }}>
              <Btn label="Extrude 10 mm" disabled={!hot} onPress={() => g(extrudeGcode(10))} style={{ flex: 1 }} />
              <Btn label="Retract 10 mm" disabled={!hot} onPress={() => g(extrudeGcode(-10))} style={{ flex: 1 }} />
            </View>
            {!hot ? (
              <Txt v="small" color={C.muted}>
                Heat the nozzle to 170° or more to extrude.
              </Txt>
            ) : null}
          </View>
        )
      ) : null}
    </Panel>
  );
}

const Cell = () => <View style={{ width: 56, height: 56 }} />;

function Arrow({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [styles.arrow, pressed && { backgroundColor: C.line }]}
    >
      <MaterialCommunityIcons name={icon} size={24} color={C.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: 'row', backgroundColor: C.raised, borderRadius: R.m, padding: 3, gap: 3 },
  segItem: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: R.m - 3, paddingHorizontal: 4 },
  fanHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: S.s },
  fanBar: { flexDirection: 'row', gap: 4, height: 22 },
  fanSeg: { flex: 1, borderRadius: 3 },
  fanOff: { width: 44, borderRadius: 3, backgroundColor: C.raised, alignItems: 'center', justifyContent: 'center' },
  jogHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  jogRow: { flexDirection: 'row', gap: S.xl, justifyContent: 'center' },
  pad: { width: 3 * 56 + 2 * 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  zCol: { gap: 8, justifyContent: 'flex-end' },
  arrow: {
    width: 56,
    height: 56,
    borderRadius: R.m,
    backgroundColor: C.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
