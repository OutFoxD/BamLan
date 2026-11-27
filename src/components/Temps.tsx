import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { cmd, heaterGcode, HeaterId } from '@/lib/bambu/commands';
import type { PrinterLink } from '@/lib/bambu/connection';
import { hold } from '@/lib/bambu/holds';
import type { PrinterStatus, Temp } from '@/lib/bambu/state';
import { C, R, S } from '@/theme/tokens';
import { Sheet } from './Sheet';
import { Btn, tap, Txt } from './ui';

const PRESETS: Record<'nozzle' | 'bed', { label: string; value: number }[]> = {
  nozzle: [
    { label: 'Off', value: 0 },
    { label: 'PLA', value: 220 },
    { label: 'PETG', value: 250 },
    { label: 'ABS', value: 260 },
  ],
  bed: [
    { label: 'Off', value: 0 },
    { label: 'PLA', value: 55 },
    { label: 'PETG', value: 70 },
    { label: 'ABS', value: 100 },
  ],
};

const LIMITS = { nozzle: 300, bed: 110 };

export function Temps({ link, p, onSent }: { link: PrinterLink; p: PrinterStatus; onSent: (ok: boolean) => void }) {
  const [editing, setEditing] = useState<'nozzle' | 'bed' | null>(null);

  const set = (heater: HeaterId, value: number) => {
    if (heater === 'chamber') return;
    onSent(link.send(cmd.gcode(heaterGcode(heater, value)), hold.target(heater, value)));
  };

  return (
    <View style={styles.row}>
      <Tile label="Nozzle" icon="printer-3d-nozzle" t={p.nozzle} onPress={() => setEditing('nozzle')} />
      <Tile label="Bed" icon="radiator" t={p.bed} onPress={() => setEditing('bed')} />
      {p.chamber ? <Tile label="Chamber" icon="cube-outline" t={p.chamber} /> : null}
      {editing ? (
        <TempSheet
          heater={editing}
          current={editing === 'nozzle' ? p.nozzle : p.bed}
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
  const heating = t.target > 0 && Math.abs(t.target - t.temp) > 2;
  return (
    <Pressable
      disabled={!onPress}
      onPress={() => {
        tap();
        onPress?.();
      }}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label} ${Math.round(t.temp)} degrees${t.target ? `, target ${t.target}` : ''}`}
      style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}
    >
      <View style={styles.tileHead}>
        <MaterialCommunityIcons name={icon} size={16} color={C.muted} />
        <Txt v="small" color={C.muted}>
          {label}
        </Txt>
      </View>
      <Txt v="display">{Math.round(t.temp)}°</Txt>
      <Txt v="small" color={heating ? C.plate : C.faint}>
        {t.target > 0 ? `target ${Math.round(t.target)}°` : onPress ? 'off' : ' '}
      </Txt>
    </Pressable>
  );
}

function TempSheet({
  heater,
  current,
  onClose,
  onSet,
}: {
  heater: 'nozzle' | 'bed';
  current: Temp;
  onClose: () => void;
  onSet: (v: number) => void;
}) {
  const [value, setValue] = useState(Math.round(current.target));
  const step = heater === 'nozzle' ? 5 : 5;
  const clamp = (v: number) => Math.max(0, Math.min(LIMITS[heater], v));
  return (
    <Sheet visible onClose={onClose} title={heater === 'nozzle' ? 'Nozzle temperature' : 'Bed temperature'}>
      <View style={styles.stepper}>
        <Round icon="minus" label={`Lower by ${step}`} onPress={() => setValue((v) => clamp(v - step))} />
        <Txt v="hero" style={styles.value}>
          {value ? `${value}°` : 'Off'}
        </Txt>
        <Round icon="plus" label={`Raise by ${step}`} onPress={() => setValue((v) => clamp(v + step))} />
      </View>
      <View style={styles.presets}>
        {PRESETS[heater].map((pr) => (
          <Pressable
            key={pr.label}
            onPress={() => {
              tap();
              setValue(pr.value);
            }}
            style={[styles.preset, value === pr.value && styles.presetOn]}
          >
            <Txt v="label" color={value === pr.value ? C.base : C.text}>
              {pr.label}
            </Txt>
            {pr.value ? (
              <Txt v="small" color={value === pr.value ? C.base : C.muted}>
                {pr.value}°
              </Txt>
            ) : null}
          </Pressable>
        ))}
      </View>
      <Btn kind="primary" label={value ? `Heat to ${value}°` : 'Turn heater off'} onPress={() => onSet(value)} />
    </Sheet>
  );
}

function Round({ icon, label, onPress }: { icon: 'minus' | 'plus'; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [styles.round, pressed && { opacity: 0.6 }]}
    >
      <MaterialCommunityIcons name={icon} size={26} color={C.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: S.m },
  tile: {
    flex: 1,
    backgroundColor: C.surface,
    borderRadius: R.l,
    paddingHorizontal: S.m,
    paddingVertical: S.m,
  },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: S.xs, marginBottom: S.xs },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: S.xl },
  value: { minWidth: 150, textAlign: 'center' },
  round: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: C.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presets: { flexDirection: 'row', gap: S.s, marginBottom: S.xl },
  preset: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: S.s,
    borderRadius: R.m,
    backgroundColor: C.raised,
  },
  presetOn: { backgroundColor: C.text },
});
