import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { cmd, heaterGcode, HeaterId, presetsFor } from '@/lib/bambu/commands';
import type { PrinterLink } from '@/lib/bambu/connection';
import { hold } from '@/lib/bambu/holds';
import type { ModelInfo } from '@/lib/bambu/models';
import type { PrinterStatus, Temp } from '@/lib/bambu/state';
import { C, R, S, themedStyles } from '@/theme/tokens';
import { Sheet } from './Sheet';
import { Btn, tap, Txt } from './ui';

type Choice = { label: string; value: number };

const NAMES: Record<HeaterId, string> = {
  nozzle: 'Nozzle',
  bed: 'Bed',
  chamber: 'Chamber',
};

export function Temps({
  link,
  p,
  model,
  onSent,
}: {
  link: PrinterLink;
  p: PrinterStatus;
  model: ModelInfo;
  onSent: (ok: boolean) => void;
}) {
  const [editing, setEditing] = useState<HeaterId | null>(null);
  const chamber = model.chamberTemp && p.chamber ? p.chamber : null;
  const chamberHeater = model.chamberHeaterMax > 0;

  const limit: Record<HeaterId, number> = {
    nozzle: model.nozzleMax,
    bed: model.bedMax,
    chamber: model.chamberHeaterMax,
  };
  const presets = presetsFor(model);
  const choices: Record<HeaterId, Choice[]> = {
    nozzle: presets.map((pr) => ({ label: pr.name, value: pr.nozzle })),
    bed: presets.map((pr) => ({ label: pr.name, value: pr.bed })),
    chamber: [40, 50, 60, 65].filter((v) => v <= model.chamberHeaterMax).map((v) => ({ label: `${v}°`, value: v })),
  };

  const set = (heater: HeaterId, value: number) => {
    // Only `nozzle` and `bed` have holds; the chamber target simply follows the next report.
    const h = heater === 'chamber' ? undefined : hold.target(heater, value);
    onSent(link.send(cmd.gcode(heaterGcode(heater, value)), h));
  };

  const current = (h: HeaterId): Temp =>
    h === 'nozzle' ? p.nozzle : h === 'bed' ? p.bed : (chamber ?? { temp: 0, target: 0 });

  return (
    <View style={styles.row}>
      <Tile label="Nozzle" icon="printer-3d-nozzle" t={p.nozzle} onPress={() => setEditing('nozzle')} />
      <Tile label="Bed" icon="radiator" t={p.bed} onPress={() => setEditing('bed')} />
      {chamber ? (
        <Tile
          label="Chamber"
          icon="cube-outline"
          t={chamber}
          onPress={chamberHeater ? () => setEditing('chamber') : undefined}
        />
      ) : null}
      {editing ? (
        <TempSheet
          heater={editing}
          current={current(editing)}
          max={limit[editing]}
          choices={choices[editing]}
          onClose={() => setEditing(null)}
          onSet={(v) => {
            set(editing, v);
            setEditing(null);
          }}
        />
      ) : null}
    </View>
  );
}

function Tile({
  label,
  icon,
  t,
  onPress,
}: {
  label: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  t: Temp;
  onPress?: () => void;
}) {
  const on = t.target > 0;
  const reached = on && Math.abs(t.target - t.temp) <= 2;
  const heating = on && !reached;
  // How far along the way from room temperature to the target.
  const frac = on ? Math.max(0.04, Math.min(1, (t.temp - 25) / Math.max(1, t.target - 25))) : 0;
  let line = ' ';
  if (on) line = reached ? `at ${Math.round(t.target)}°` : `to ${Math.round(t.target)}°`;
  else if (onPress) line = 'off';

  return (
    <Pressable
      disabled={!onPress}
      onPress={() => {
        tap();
        onPress?.();
      }}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label} ${Math.round(t.temp)} degrees${on ? `, target ${Math.round(t.target)}` : ''}${onPress ? '. Set temperature' : ''}`}
      style={({ pressed }) => [styles.tile, pressed && { backgroundColor: C.raised }]}
    >
      <View style={styles.tileHead}>
        <MaterialCommunityIcons name={icon} size={16} color={C.muted} />
        <Txt v="small" color={C.muted} style={{ flex: 1 }}>
          {label}
        </Txt>
        {onPress ? <MaterialCommunityIcons name="chevron-right" size={16} color={C.faint} /> : null}
      </View>
      <Txt v="display">{Math.round(t.temp)}°</Txt>
      <Txt v="small" color={heating ? C.heat : reached ? C.text : C.faint}>
        {line}
      </Txt>
      <View style={[styles.track, !on && !onPress && { backgroundColor: 'transparent' }]}>
        {on ? (
          <View
            style={[
              styles.fill,
              {
                width: `${frac * 100}%`,
                backgroundColor: heating ? C.heat : C.done,
              },
            ]}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

function TempSheet({
  heater,
  current,
  max,
  choices,
  onClose,
  onSet,
}: {
  heater: HeaterId;
  current: Temp;
  max: number;
  choices: Choice[];
  onClose: () => void;
  onSet: (v: number) => void;
}) {
  const [value, setValue] = useState(Math.min(max, Math.round(current.target)));
  const step = 5;
  const clamp = (v: number) => Math.max(0, Math.min(max, v));
  const all: Choice[] = [{ label: 'Off', value: 0 }, ...choices];
  return (
    <Sheet visible onClose={onClose} title={`${NAMES[heater]} temperature`}>
      <Txt v="small" color={C.muted} style={{ marginTop: -S.s, marginBottom: S.l }}>
        Now {Math.round(current.temp)}°, up to {max}° on this printer
      </Txt>
      <View style={styles.stepper}>
        <Round
          icon="minus"
          label={`Lower by ${step}`}
          disabled={value <= 0}
          onPress={() => setValue((v) => clamp(v - step))}
        />
        <Txt v="hero" style={styles.value}>
          {value ? `${value}°` : 'Off'}
        </Txt>
        <Round
          icon="plus"
          label={`Raise by ${step}`}
          disabled={value >= max}
          onPress={() => setValue((v) => clamp(v + step))}
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presets}>
        {all.map((pr) => {
          const on = value === pr.value;
          return (
            <Pressable
              key={pr.label}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={pr.value ? `${pr.label}, ${pr.value} degrees` : 'Off'}
              onPress={() => {
                tap();
                setValue(pr.value);
              }}
              style={[styles.preset, on && styles.presetOn]}
            >
              <Txt v="label" color={on ? C.base : C.text}>
                {pr.label}
              </Txt>
              {pr.value && pr.label !== `${pr.value}°` ? (
                <Txt v="small" color={on ? C.base : C.muted}>
                  {pr.value}°
                </Txt>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <Btn
        kind="primary"
        label={value ? `Heat to ${value}°` : `Turn ${NAMES[heater].toLowerCase()} heater off`}
        onPress={() => onSet(value)}
      />
    </Sheet>
  );
}

function Round({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: 'minus' | 'plus';
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [styles.round, (pressed || disabled) && { opacity: disabled ? 0.35 : 0.6 }]}
    >
      <MaterialCommunityIcons name={icon} size={26} color={C.text} />
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', gap: S.m },
  tile: {
    flex: 1,
    backgroundColor: C.surface,
    borderRadius: R.l,
    paddingHorizontal: S.m,
    paddingTop: S.m,
    paddingBottom: S.m,
    overflow: 'hidden',
  },
  tileHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.xs,
    marginBottom: S.xs,
  },
  track: {
    height: 3,
    borderRadius: 2,
    backgroundColor: C.raised,
    marginTop: S.s,
    overflow: 'hidden',
  },
  fill: { height: 3, borderRadius: 2 },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: S.xl,
  },
  value: { minWidth: 150, textAlign: 'center' },
  round: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: C.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presets: { gap: S.s, paddingBottom: S.xl },
  preset: {
    minWidth: 64,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: S.m,
    borderRadius: R.m,
    backgroundColor: C.raised,
  },
  presetOn: { backgroundColor: C.text },
}));
