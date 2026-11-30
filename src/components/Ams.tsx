import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { loadFilament, spoolNozzleTemp, unloadFilament } from '@/lib/bambu/commands';
import type { PrinterLink } from '@/lib/bambu/connection';
import type { ModelInfo } from '@/lib/bambu/models';
import type { AmsUnit, PrinterStatus, Tray } from '@/lib/bambu/state';
import { activeTray } from '@/lib/format';
import { C, R, S, inkOn, needsEdge, readable, themedStyles } from '@/theme/tokens';
import { FilamentColorSheet } from './FilamentColorSheet';
import { Sheet } from './Sheet';
import { Btn, Panel, tap, Txt } from './ui';

/**
 * Spools in the AMS and on the external holder. Tap one to load it, or to
 * unload the one in the toolhead. Changing filament waits until the printer is idle.
 */
export function Ams({
  link,
  p,
  model,
  busy,
  onSent,
  notify,
}: {
  link: PrinterLink;
  p: PrinterStatus;
  model: ModelInfo;
  /** A job is running: show the spools, but don't offer loading. */
  busy: boolean;
  onSent: (ok: boolean) => void;
  notify: (msg: string) => void;
}) {
  const [picked, setPicked] = useState<Tray | null>(null);
  const [editing, setEditing] = useState<{ amsId: number; slot: number } | null>(null);
  // The spool as reported now (a saved colour shows here at once, through its hold).
  const editTray = editing
    ? editing.amsId === 255
      ? p.external
      : (p.ams.find((u) => u.id === editing.amsId)?.trays.find((t) => t.slot === editing.slot) ?? null)
    : null;
  // Without an AMS the external spool is the only one, so show it even when unset.
  const ext = p.external && (!p.external.empty || !p.ams.length) ? p.external : null;
  if (!p.ams.length && !ext) return null;

  const loaded = activeTray(p);

  const load = (t: Tray) => {
    const temp = spoolNozzleTemp(t, model.nozzleMax);
    const ok = link.send(loadFilament(t.amsId, t.slot, temp, p.nozzle.temp));
    onSent(ok);
    if (ok) notify(`Loading ${t.empty ? 'filament' : t.name}. The nozzle heats to ${temp}° first.`);
  };
  const unload = (t: Tray) => {
    const temp = spoolNozzleTemp(t, model.nozzleMax);
    const ok = link.send(unloadFilament(t.amsId, temp, p.nozzle.temp));
    onSent(ok);
    if (ok) notify(`Unloading ${t.name}`);
  };

  return (
    <Panel style={{ gap: S.xl }}>
      <View style={styles.head}>
        <Txt v="title">Filament</Txt>
        {loaded && !busy ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Unload ${loaded.name}`}
            onPress={() => {
              tap();
              setPicked(loaded);
            }}
            hitSlop={10}
            style={({ pressed }) => [styles.headBtn, pressed && { opacity: 0.6 }]}
          >
            <MaterialCommunityIcons name="eject-outline" size={18} color={C.text} />
            <Txt v="label">Unload</Txt>
          </Pressable>
        ) : null}
      </View>
      {p.ams.map((u) => (
        <Unit key={u.id} unit={u} title={p.ams.length > 1 ? `AMS ${u.id + 1}` : 'AMS'} onPick={setPicked} />
      ))}
      {ext ? (
        <View>
          <Txt v="label" color={C.muted} style={styles.unitTitle}>
            External spool
          </Txt>
          <View style={styles.trays}>
            <Spool tray={ext} onPress={() => setPicked(ext)} />
            <View style={{ flex: 3 }} />
          </View>
        </View>
      ) : null}
      {!busy && !loaded ? (
        <Txt v="small" color={C.faint} style={{ marginTop: -S.m }}>
          Tap a spool to load it.
        </Txt>
      ) : null}

      {picked ? (
        <SpoolSheet
          tray={picked}
          busy={busy}
          temp={spoolNozzleTemp(picked, model.nozzleMax)}
          onClose={() => setPicked(null)}
          onLoad={() => {
            load(picked);
            setPicked(null);
          }}
          onUnload={() => {
            unload(picked);
            setPicked(null);
          }}
          onEditColour={() => {
            setEditing({ amsId: picked.amsId, slot: picked.slot });
            setPicked(null);
          }}
        />
      ) : null}

      {editTray ? (
        <FilamentColorSheet
          link={link}
          tray={editTray}
          model={model}
          onClose={() => setEditing(null)}
          onSaved={(ok) => {
            onSent(ok);
            if (ok) notify('Colour saved to the printer');
            setEditing(null);
          }}
        />
      ) : null}
    </Panel>
  );
}

function Unit({ unit, title, onPick }: { unit: AmsUnit; title: string; onPick: (t: Tray) => void }) {
  const meta = [
    unit.humidity !== null ? `${unit.humidity}% humidity` : null,
    unit.temp !== null ? `${Math.round(unit.temp)}°` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <View>
      <View style={styles.unitHead}>
        <Txt v="label" color={C.muted} style={styles.unitTitle}>
          {title}
        </Txt>
        {meta ? (
          <Txt v="small" color={C.muted}>
            {meta}
          </Txt>
        ) : null}
      </View>
      <View style={styles.trays}>
        {unit.trays.map((t) => (
          <Spool key={t.slot} tray={t} onPress={() => onPick(t)} />
        ))}
      </View>
    </View>
  );
}

/** A spool seen from the side: filled to the remaining amount, in its colour. */
function Spool({ tray, onPress }: { tray: Tray; onPress: () => void }) {
  const fill = tray.remain ?? 100;
  const label = tray.empty
    ? 'Empty slot'
    : `${tray.name}${tray.remain !== null ? `, ${tray.remain} percent left` : ''}${tray.active ? ', loaded' : ''}`;
  return (
    <Pressable
      style={({ pressed }) => [styles.slot, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        onPress();
      }}
    >
      <View style={[styles.spool, tray.active && styles.active]}>
        {tray.empty ? (
          <View style={styles.emptyCore} />
        ) : (
          <View
            style={[
              styles.fill,
              { height: `${Math.max(6, fill)}%`, backgroundColor: tray.color },
              needsEdge(tray.color) && styles.darkEdge,
            ]}
          >
            {tray.colors.length > 1 ? (
              <View style={styles.multi}>
                {tray.colors.map((c, i) => (
                  <View key={i} style={{ flex: 1, backgroundColor: c }} />
                ))}
              </View>
            ) : null}
          </View>
        )}
      </View>
      <View style={styles.labelRow}>
        <Txt v="label" numberOfLines={1} color={tray.empty ? C.faint : C.text} style={{ flexShrink: 1 }}>
          {tray.empty ? 'Empty' : tray.type}
        </Txt>
        {tray.remain !== null ? (
          <Txt v="small" color={C.muted}>
            {tray.remain}%
          </Txt>
        ) : null}
      </View>
      <Txt v="small" numberOfLines={1} color={tray.active ? C.text : C.muted}>
        {tray.empty ? ' ' : tray.active ? 'Loaded' : subName(tray)}
      </Txt>
    </Pressable>
  );
}

function subName(t: Tray): string {
  if (t.name === t.type) return ' ';
  return t.name.replace(t.type, '').trim() || ' ';
}

function SpoolSheet({
  tray,
  busy,
  temp,
  onClose,
  onLoad,
  onUnload,
  onEditColour,
}: {
  tray: Tray;
  busy: boolean;
  temp: number;
  onClose: () => void;
  onLoad: () => void;
  onUnload: () => void;
  onEditColour: () => void;
}) {
  const ext = tray.amsId === 255;
  const where = ext ? 'External spool' : `AMS ${tray.amsId + 1}, slot ${tray.slot + 1}`;
  const range = tray.nozzleMin > 0 && tray.nozzleMax > 0 ? `${tray.nozzleMin}–${tray.nozzleMax}°` : null;
  const facts = [
    range ? ['Nozzle', range] : null,
    tray.remain !== null ? ['Left on spool', `${tray.remain}%`] : null,
  ].filter(Boolean) as [string, string][];
  const swatchInk = tray.empty ? C.text : inkOn(tray.color);

  let note: string | null = null;
  if (busy) note = 'Loading and unloading work when the printer isn’t printing.';
  else if (tray.empty && !ext) note = 'Put a spool in this slot to load it.';
  else if (tray.empty && ext)
    note = `No filament is set for this spool, so the nozzle heats to ${temp}°. Push the filament in when the printer asks.`;
  else if (ext && !tray.active) note = 'Push the filament into the extruder when the printer asks.';

  return (
    <Sheet visible onClose={onClose} title={tray.empty ? (ext ? 'External spool' : 'Empty slot') : tray.name}>
      <View style={styles.sheetTop}>
        <View
          style={[
            styles.swatchBig,
            { backgroundColor: tray.empty ? C.raised : tray.color },
            !tray.empty &&
              needsEdge(tray.color) && {
                borderWidth: 1,
                borderColor: C.faint,
              },
          ]}
        >
          {tray.active ? <MaterialCommunityIcons name="check" size={22} color={swatchInk} /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <Txt v="label">{tray.empty ? 'Nothing set' : tray.type}</Txt>
          <Txt v="small" color={C.muted}>
            {where}
            {tray.active ? ', loaded' : ''}
          </Txt>
        </View>
        {!tray.empty ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change the colour"
            onPress={onEditColour}
            hitSlop={8}
            style={({ pressed }) => [styles.colourBtn, pressed && { opacity: 0.6 }]}
          >
            <MaterialCommunityIcons name="palette-outline" size={20} color={C.plate} />
            <Txt v="label" color={C.plate}>
              Colour
            </Txt>
          </Pressable>
        ) : null}
      </View>
      {facts.length ? (
        <View style={styles.facts}>
          {facts.map(([k, v]) => (
            <View key={k} style={styles.fact}>
              <Txt v="small" color={C.muted}>
                {k}
              </Txt>
              <Txt v="num">{v}</Txt>
            </View>
          ))}
        </View>
      ) : null}
      {note ? (
        <Txt v="body" color={C.muted} style={{ marginBottom: S.l }}>
          {note}
        </Txt>
      ) : null}
      {tray.active ? (
        <Btn
          label={`Unload ${tray.empty ? 'filament' : tray.type}`}
          icon={<MaterialCommunityIcons name="eject-outline" size={20} color={C.text} />}
          disabled={busy}
          onPress={onUnload}
        />
      ) : (
        <Btn
          kind="primary"
          accent={tray.empty ? C.plate : readable(tray.color)}
          label={tray.empty ? `Load at ${temp}°` : `Load ${tray.type}, heat to ${temp}°`}
          disabled={busy || (tray.empty && !ext)}
          onPress={onLoad}
        />
      )}
    </Sheet>
  );
}

const styles = themedStyles(() => ({
  colourBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: -S.s,
  },
  headBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: S.m,
    borderRadius: 18,
    backgroundColor: C.raised,
  },
  unitHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  unitTitle: { marginBottom: S.s },
  trays: { flexDirection: 'row', gap: S.m },
  slot: { flex: 1 },
  spool: {
    height: 92,
    borderRadius: R.m,
    backgroundColor: C.raised,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  active: { borderColor: C.text },
  fill: { width: '100%' },
  darkEdge: { borderTopWidth: 2, borderTopColor: C.faint },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 4,
    marginTop: S.s,
  },
  multi: { flexDirection: 'row', flex: 1 },
  emptyCore: {
    alignSelf: 'center',
    marginBottom: 36,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: C.line,
  },
  sheetTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.l,
    marginBottom: S.l,
  },
  swatchBig: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  facts: {
    flexDirection: 'row',
    gap: S.xl,
    paddingVertical: S.m,
    marginBottom: S.l,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  fact: { gap: 2 },
}));
