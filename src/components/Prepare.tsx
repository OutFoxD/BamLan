import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  chamberWarmupGcode,
  cmd,
  cooldownGcode,
  FilamentPreset,
  heaterGcode,
  presetFor,
  presetsFor,
  spoolNozzleTemp,
  WARMUP_Z,
} from '@/lib/bambu/commands';
import type { PrinterLink } from '@/lib/bambu/connection';
import { Hold, hold } from '@/lib/bambu/holds';
import type { ModelInfo } from '@/lib/bambu/models';
import type { PrinterStatus } from '@/lib/bambu/state';
import { activeTray } from '@/lib/format';
import { C, R, S, needsEdge, themedStyles } from '@/theme/tokens';
import { Sheet } from './Sheet';
import { Btn, Panel, SectionHead, tap, Txt } from './ui';

type Chip = FilamentPreset & { color?: string };

/** Bed temperature the warm-up asks for on this printer. */
const warmupBed = (m: ModelInfo) => Math.min(110, m.bedMax);

/** True while the printer looks like it's running our chamber warm-up. */
export function isWarming(p: PrinterStatus, m: ModelInfo): boolean {
  return p.bed.target >= warmupBed(m) - 5 && p.fans.aux >= 90;
}

/**
 * Getting the printer ready while it's idle: heat for a material, warm the
 * chamber on enclosed printers, or switch everything off.
 */
export function Prepare({
  link,
  p,
  model,
  onSent,
  notify,
}: {
  link: PrinterLink;
  p: PrinterStatus;
  model: ModelInfo;
  onSent: (ok: boolean) => void;
  notify: (msg: string) => void;
}) {
  const [confirmWarm, setConfirmWarm] = useState(false);
  const [gridW, setGridW] = useState(0);
  const chipW = gridW ? Math.floor((gridW - 3 * S.s) / 4) : undefined;
  const canWarm = model.enclosed && model.fans.includes('aux');
  const warming = canWarm && isWarming(p, model);
  const anyHeat = p.nozzle.target > 0 || p.bed.target > 0 || (p.chamber?.target ?? 0) > 0 || warming;

  // Put the loaded spool's own material first.
  const presets = presetsFor(model);
  const tray = activeTray(p);
  const chips: Chip[] = presets.map((pr) => ({ ...pr }));
  if (tray && !tray.empty) {
    const base = presetFor(tray.type);
    const own: Chip = {
      name: tray.type,
      nozzle: spoolNozzleTemp(tray, model.nozzleMax),
      bed: Math.min(base?.bed ?? 60, model.bedMax),
      color: tray.color,
    };
    const same = chips.findIndex((c) => c.name === own.name);
    if (same >= 0) chips.splice(same, 1);
    chips.unshift(own);
  }

  const heat = (c: Chip) => {
    const holds: Hold[] = [hold.target('nozzle', c.nozzle), hold.target('bed', c.bed)];
    const ok = link.send(cmd.gcode(`${heaterGcode('nozzle', c.nozzle)}\n${heaterGcode('bed', c.bed)}`), holds);
    onSent(ok);
    if (ok) notify(`Heating for ${c.name}: nozzle ${c.nozzle}°, bed ${c.bed}°`);
  };

  const coolDown = () => {
    const holds: Hold[] = [hold.target('nozzle', 0), hold.target('bed', 0)];
    if (model.fans.includes('aux') && p.fans.aux > 0) holds.push(hold.fan('aux', 0));
    const ok = link.send(cmd.gcode(cooldownGcode(model)), holds);
    onSent(ok);
    if (ok) notify('Heaters off');
  };

  const warmUp = () => {
    const bed = warmupBed(model);
    const holds: Hold[] = [hold.target('bed', bed), hold.fan('aux', 100)];
    if (model.fans.includes('chamber')) holds.push(hold.fan('chamber', 0));
    const ok = link.send(cmd.gcode(chamberWarmupGcode(model, bed)), holds);
    onSent(ok);
    if (ok) notify('Warming the chamber. The printer homes first.');
  };

  return (
    <Panel style={{ gap: S.l }}>
      <SectionHead
        title="Preheat"
        right={
          anyHeat ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                tap();
                coolDown();
              }}
              hitSlop={10}
              style={({ pressed }) => [styles.cool, pressed && { opacity: 0.6 }]}
            >
              <MaterialCommunityIcons name="snowflake" size={16} color={C.done} />
              <Txt v="label" color={C.done}>
                Cool down
              </Txt>
            </Pressable>
          ) : undefined
        }
      />
      <View style={[styles.grid, { marginTop: -S.s }]} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
        {chips.map((c) => {
          const on = p.nozzle.target === c.nozzle && p.bed.target === c.bed;
          return (
            <Pressable
              key={c.name}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Preheat for ${c.name}: nozzle ${c.nozzle}, bed ${c.bed} degrees`}
              onPress={() => {
                tap();
                heat(c);
              }}
              style={({ pressed }) => [styles.chip, { width: chipW }, on && styles.chipOn, pressed && { opacity: 0.7 }]}
            >
              <View style={styles.chipHead}>
                {c.color ? (
                  <View
                    style={[
                      styles.swatch,
                      { backgroundColor: c.color },
                      needsEdge(c.color) && {
                        borderWidth: 1,
                        borderColor: C.faint,
                      },
                    ]}
                  />
                ) : null}
                <Txt v="label" color={on ? C.base : C.text} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {c.name}
                </Txt>
              </View>
              <Txt v="small" color={on ? C.base : C.muted}>
                {c.nozzle}° / {c.bed}°
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <Txt v="small" color={C.faint} style={{ marginTop: -S.s }}>
        {tray && !tray.empty ? 'Nozzle / bed. The first matches the loaded spool.' : 'Nozzle / bed temperature.'}
      </Txt>

      {canWarm ? (
        <View style={styles.warm}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="label">{warming ? 'Warming the chamber' : 'Warm the chamber'}</Txt>
            <Txt v="small" color={C.muted}>
              {warming
                ? p.chamber && model.chamberTemp
                  ? `Chamber at ${Math.round(p.chamber.temp)}°, bed ${Math.round(p.bed.temp)}° of ${p.bed.target}°`
                  : `Bed ${Math.round(p.bed.temp)}° of ${p.bed.target}°`
                : `For ABS, ASA and PC. Bed ${warmupBed(model)}°, aux fan full, bed raised close to the nozzle.`}
            </Txt>
          </View>
          {warming ? (
            <Btn label="Stop" onPress={coolDown} style={styles.warmBtn} />
          ) : (
            <Btn
              label="Warm up"
              icon={<MaterialCommunityIcons name="fire" size={18} color={C.text} />}
              onPress={() => setConfirmWarm(true)}
              style={styles.warmBtn}
            />
          )}
        </View>
      ) : null}

      <Sheet visible={confirmWarm} onClose={() => setConfirmWarm(false)} title="Warm the chamber?">
        <View style={{ gap: S.m, marginBottom: S.xl }}>
          <Step icon="home-outline" text="Homes all axes" />
          <Step icon="arrow-up-bold" text={`Raises the bed to ${WARMUP_Z} mm below the nozzle`} />
          <Step icon="radiator" text={`Heats the bed to ${warmupBed(model)}°`} />
          <Step
            icon="fan"
            text={
              model.fans.includes('chamber')
                ? 'Runs the aux fan at full speed, exhaust fan off'
                : 'Runs the aux fan at full speed'
            }
          />
          <View style={styles.warn}>
            <MaterialCommunityIcons name="alert-outline" size={20} color={C.heat} />
            <Txt v="body" style={{ flex: 1 }}>
              Take any print off the build plate first.
            </Txt>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: S.m }}>
          <Btn label="Cancel" onPress={() => setConfirmWarm(false)} style={{ flex: 1 }} />
          <Btn
            kind="primary"
            accent={C.plate}
            label="Warm up"
            onPress={() => {
              setConfirmWarm(false);
              warmUp();
            }}
            style={{ flex: 1 }}
          />
        </View>
      </Sheet>
    </Panel>
  );
}

function Step({ icon, text }: { icon: keyof typeof MaterialCommunityIcons.glyphMap; text: string }) {
  return (
    <View style={styles.step}>
      <MaterialCommunityIcons name={icon} size={20} color={C.muted} />
      <Txt v="body" style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  );
}

const styles = themedStyles(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s },
  chip: {
    width: '23%',
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: S.s,
    paddingVertical: S.s,
    borderRadius: R.m,
    backgroundColor: C.raised,
  },
  chipOn: { backgroundColor: C.text },
  chipHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 5 },
  cool: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  warm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.m,
    paddingTop: S.l,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  warmBtn: { minWidth: 112 },
  step: { flexDirection: 'row', gap: S.m, alignItems: 'center' },
  warn: {
    flexDirection: 'row',
    gap: S.m,
    alignItems: 'center',
    marginTop: S.s,
    padding: S.m,
    borderRadius: R.m,
    backgroundColor: C.raised,
  },
}));
