/**
 * Slice a model for the A1 mini with Kiri:Moto and send it to the printer: options, the
 * slicing, a check of the G-code, packing it as a .gcode.3mf, the copy to the SD card,
 * and the start (project_file). A 3MF that is already sliced for the A1 mini can be
 * printed as it is. Experimental: our own short start G-code, no bed levelling or wipe.
 */
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header } from '@/components/Header';
import { EngineMessage, KiriEngine, KiriEngineHandle } from '@/components/KiriEngine';
import { Bar, Btn, Panel, tap, Txt } from '@/components/ui';
import { cmd } from '@/lib/bambu/commands';
import type { PrinterConfig } from '@/lib/bambu/connection';
import { modelFromSerial } from '@/lib/bambu/models';
import { isActive } from '@/lib/bambu/state';
import { dbg, dbgError, describeError } from '@/lib/debug';
import { openReader, readFileBytes, saveSliced } from '@/lib/files/local';
import { duration, formatBytes } from '@/lib/format';
import { kiriStats, packGcode3mf, PRINTER_MODEL_ID } from '@/lib/slicer/gcode3mf';
import { a1MiniDevice, checkGcode, DEFAULT_SLICE, Material, processFor, Quality, SliceOptions } from '@/lib/slicer/kiri';
import { slicedInfo, stlFor } from '@/lib/slicer/mesh';
import { printers, useLink, usePrinterConfigs, useSnapshot } from '@/store/printers';
import { sdCardFor } from '@/store/sdcard';
import { C, R, S, themedStyles, useTheme } from '@/theme/tokens';

type Step =
  | { s: 'options' }
  | { s: 'slicing'; stage: string }
  | { s: 'sliced'; gcode: string; seconds?: number; filamentM?: number; problems: string[] }
  | { s: 'sending'; bytes: number; total: number }
  | { s: 'started' }
  | { s: 'error'; message: string };

const STAGE: Record<string, string> = {
  model: 'Reading the model…',
  slice: 'Slicing…',
  prepare: 'Planning the paths…',
  export: 'Writing the G-code…',
};

const isA1Mini = (c: PrinterConfig) => (c.model ?? modelFromSerial(c.serial)) === 'A1MINI';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(bin);
}

const fileTitle = (name: string) => name.replace(/\.(gcode\.3mf|3mf|stl)$/i, '');
const cardName = (name: string) => `bamlan-${fileTitle(name).replace(/[^\w-]+/g, '_').slice(0, 40)}.gcode.3mf`;

export default function Slice() {
  useTheme();
  const insets = useSafeAreaInsets();
  const { uri, name } = useLocalSearchParams<{ uri: string; name: string }>();
  const configs = usePrinterConfigs();
  const minis = configs.filter((c) => !c.demo && isA1Mini(c));
  const [printerId, setPrinterId] = useState<string | null>(minis[0]?.id ?? null);
  const link = useLink(printerId ?? '');
  const snap = useSnapshot(link);
  const engine = useRef<KiriEngineHandle>(null);
  const [ready, setReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [opts, setOpts] = useState<SliceOptions>(DEFAULT_SLICE);
  const [step, setStep] = useState<Step>({ s: 'options' });
  const [bytes, setBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    let alive = true;
    readFileBytes(uri)
      .then((b) => alive && setBytes(b))
      .catch((e) => alive && setStep({ s: 'error', message: `Couldn’t read the file: ${describeError(e)}` }));
    return () => {
      alive = false;
    };
  }, [uri]);

  const sliced = useMemo(() => {
    if (!bytes || !/\.3mf$/i.test(name)) return null;
    try {
      return slicedInfo(bytes);
    } catch {
      return null;
    }
  }, [bytes, name]);
  const slicedForMini = sliced?.printerModelId === PRINTER_MODEL_ID.A1MINI;

  const onEngine = (m: EngineMessage) => {
    if (m.t === 'ready') setReady(true);
    else if (m.t === 'progress') setStep((s) => (s.s === 'slicing' ? { s: 'slicing', stage: STAGE[m.stage] ?? s.stage } : s));
    else if (m.t === 'gcode') {
      const stats = kiriStats(m.gcode);
      setStep({ s: 'sliced', gcode: m.gcode, ...stats, problems: checkGcode(m.gcode) });
    } else if (m.t === 'error') {
      if (!ready) setEngineError(m.message);
      setStep((s) => (s.s === 'slicing' ? { s: 'error', message: `Slicing failed: ${m.message}` } : s));
    }
  };

  const slice = () => {
    if (!bytes) return;
    try {
      const stl = stlFor(name, bytes);
      setStep({ s: 'slicing', stage: STAGE.model });
      engine.current?.slice({ stl: toBase64(stl), device: a1MiniDevice(), process: processFor(opts) });
    } catch (e) {
      setStep({ s: 'error', message: describeError(e) });
    }
  };

  const busyPrinter = !!snap.printer && (isActive(snap.printer.state) || !!snap.printer.activity);
  const online = snap.status === 'online';

  /** Copies the project to the card and starts it. */
  const send = async (project: Uint8Array) => {
    if (!printerId) return;
    const l = printers.link(printerId);
    if (!l) return;
    const file = cardName(name);
    try {
      const local = await saveSliced(file, project);
      setStep({ s: 'sending', bytes: 0, total: local.size });
      const reader = openReader(local);
      try {
        await sdCardFor(l).upload('/' + file, reader.next, (b) => setStep({ s: 'sending', bytes: b, total: local.size }));
      } finally {
        reader.close();
      }
      dbg('slicer', `copied ${file}, starting it`);
      if (!l.send(cmd.projectFile(file, fileTitle(name), true))) throw new Error('The printer isn’t connected.');
      setStep({ s: 'started' });
    } catch (e) {
      dbgError('slicer', 'send', e);
      setStep({ s: 'error', message: `Couldn’t send it to the printer: ${describeError(e)}` });
    }
  };

  const sendSliced = () => {
    if (step.s !== 'sliced') return;
    const project = packGcode3mf(step.gcode, {
      title: fileTitle(name),
      printerModelId: PRINTER_MODEL_ID.A1MINI,
      seconds: step.seconds,
      filamentM: step.filamentM,
      filamentType: opts.material,
    });
    void send(project);
  };

  return (
    <View style={styles.screen}>
      <Header
        title="Slice for the A1 mini"
        subtitle={
          <Txt v="small" color={C.muted} numberOfLines={1}>
            {name}
            {bytes ? `, ${formatBytes(bytes.length)}` : ''}
          </Txt>
        }
        back
      />
      <KiriEngine ref={engine} onMessage={onEngine} />
      <ScrollView contentContainerStyle={{ padding: S.l, gap: S.m, paddingBottom: insets.bottom + S.xxl }}>
        <Panel style={styles.note}>
          <MaterialCommunityIcons name="flask-outline" size={20} color={C.paused} />
          <Txt v="small" color={C.muted} style={{ flex: 1 }}>
            Experimental. BamLan slices with Kiri:Moto and its own short start G-code: no bed levelling and no
            nozzle wipe. Load the filament first, and watch the first layer.
          </Txt>
        </Panel>

        {minis.length > 1 ? (
          <Panel style={{ gap: S.s }}>
            <Txt v="title">Printer</Txt>
            <Chips
              items={minis.map((c) => ({ id: c.id, label: c.name }))}
              value={printerId ?? ''}
              onChange={(id) => setPrinterId(id)}
            />
          </Panel>
        ) : null}
        {!minis.length ? (
          <Panel>
            <Txt v="body" color={C.muted}>
              Slicing works for the A1 mini for now. Add your A1 mini as a printer first.
            </Txt>
          </Panel>
        ) : null}

        {slicedForMini && step.s === 'options' ? (
          <Panel style={{ gap: S.m }}>
            <Txt v="title">Already sliced for the A1 mini</Txt>
            <Txt v="small" color={C.muted}>
              This 3MF has {sliced!.plates === 1 ? 'a sliced plate' : `${sliced!.plates} sliced plates`} in it. BamLan
              prints plate 1 as it is.
            </Txt>
            <Btn
              kind="primary"
              label="Print it as it is"
              disabled={!online || busyPrinter || !bytes}
              onPress={() => bytes && void send(bytes)}
            />
          </Panel>
        ) : null}

        {step.s === 'options' || step.s === 'error' ? (
          <Panel style={{ gap: S.l }}>
            <Txt v="title">Settings</Txt>
            <Row label="Filament">
              <Chips
                items={(['PLA', 'PETG'] as Material[]).map((m) => ({ id: m, label: m }))}
                value={opts.material}
                onChange={(m) => setOpts({ ...opts, material: m as Material })}
              />
            </Row>
            <Row label="Layers">
              <Chips
                items={[
                  { id: 'fine', label: 'Fine 0.12' },
                  { id: 'standard', label: 'Standard 0.2' },
                  { id: 'draft', label: 'Draft 0.28' },
                ]}
                value={opts.quality}
                onChange={(q) => setOpts({ ...opts, quality: q as Quality })}
              />
            </Row>
            <Row label="Infill">
              <Chips
                items={[0, 0.1, 0.15, 0.25, 0.4].map((v) => ({ id: String(v), label: `${Math.round(v * 100)}%` }))}
                value={String(opts.infill)}
                onChange={(v) => setOpts({ ...opts, infill: Number(v) })}
              />
            </Row>
            <Toggle label="Supports" note="Under overhangs steeper than 50°." value={opts.supports} onChange={(v) => setOpts({ ...opts, supports: v })} />
            <Toggle label="Brim" note="Helps small or tall parts stick." value={opts.brim} onChange={(v) => setOpts({ ...opts, brim: v })} />
            {step.s === 'error' ? (
              <Txt v="small" color={C.danger}>
                {step.message}
              </Txt>
            ) : null}
            {engineError ? (
              <Txt v="small" color={C.danger}>
                {engineError} The slicer loads from grid.space, so the phone needs to be online.
              </Txt>
            ) : null}
            <Btn
              kind="primary"
              label={ready ? 'Slice' : 'Loading the slicer…'}
              busy={!ready && !engineError}
              disabled={!ready || !bytes || !minis.length}
              onPress={slice}
            />
          </Panel>
        ) : null}

        {step.s === 'slicing' ? (
          <Panel style={{ gap: S.m }}>
            <Txt v="title">{step.stage}</Txt>
            <Txt v="small" color={C.muted}>
              On the phone, with Kiri:Moto. Big models take a while.
            </Txt>
          </Panel>
        ) : null}

        {step.s === 'sliced' ? (
          <Panel style={{ gap: S.m }}>
            <Txt v="title">Sliced</Txt>
            <Txt v="body">
              {step.seconds ? `About ${duration(Math.round(step.seconds / 60))}` : 'Print time unknown'}
              {step.filamentM ? `, ${step.filamentM.toFixed(1)} m of filament` : ''}
            </Txt>
            {step.problems.map((p) => (
              <Txt key={p} v="small" color={C.danger}>
                {p}
              </Txt>
            ))}
            {!online ? (
              <Txt v="small" color={C.muted}>
                The printer isn’t connected.
              </Txt>
            ) : busyPrinter ? (
              <Txt v="small" color={C.muted}>
                The printer is busy. Send it when it’s done.
              </Txt>
            ) : null}
            <Btn
              kind="primary"
              label={`Print on ${configs.find((c) => c.id === printerId)?.name ?? 'the printer'}`}
              disabled={!!step.problems.length || !online || busyPrinter}
              onPress={sendSliced}
            />
            <Btn label="Change the settings" onPress={() => setStep({ s: 'options' })} />
          </Panel>
        ) : null}

        {step.s === 'sending' ? (
          <Panel style={{ gap: S.m }}>
            <Txt v="title">Copying to the printer’s SD card…</Txt>
            <Bar value={step.total ? (step.bytes / step.total) * 100 : 0} />
            <Txt v="small" color={C.muted}>
              {formatBytes(step.bytes)} of {formatBytes(step.total)}
            </Txt>
          </Panel>
        ) : null}

        {step.s === 'started' ? (
          <Panel style={{ gap: S.m }}>
            <Txt v="title">Sent. The printer starts it.</Txt>
            <Txt v="small" color={C.muted}>
              If nothing happens within a minute, the printer may have refused the file: the Debug log has what it said.
            </Txt>
            <Btn
              kind="primary"
              label="Open the printer"
              onPress={() => printerId && router.replace({ pathname: '/printer/[id]', params: { id: printerId } })}
            />
          </Panel>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: S.s }}>
      <Txt v="label">{label}</Txt>
      {children}
    </View>
  );
}

function Chips({ items, value, onChange }: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <View style={styles.chips}>
      {items.map((it) => {
        const on = it.id === value;
        return (
          <Pressable
            key={it.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => {
              tap();
              onChange(it.id);
            }}
            style={[styles.chip, on && { backgroundColor: C.plate }]}
          >
            <Txt v="small" color={on ? C.onDark : C.text}>
              {it.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

function Toggle({ label, note, value, onChange }: { label: string; note: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="label">{label}</Txt>
        <Txt v="small" color={C.muted}>
          {note}
        </Txt>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={(v) => {
          tap();
          onChange(v);
        }}
        trackColor={{ false: C.raised, true: C.plate }}
        thumbColor={C.onDark}
      />
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  note: { flexDirection: 'row', gap: S.m, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s },
  chip: { paddingHorizontal: S.m, paddingVertical: S.s, borderRadius: R.m, backgroundColor: C.raised },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: S.l },
}));
