import { router, useLocalSearchParams } from 'expo-router';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, TextInputProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FoundPrinters } from '@/components/FoundPrinters';
import { Header } from '@/components/Header';
import { Sheet } from '@/components/Sheet';
import { Btn, tap, Txt } from '@/components/ui';
import { CameraMode, PrinterConfig, PrinterConnection } from '@/lib/bambu/connection';
import { guessModelFromSerial, MODELS, modelInfo, PrinterModel } from '@/lib/bambu/models';
import type { FoundPrinter } from '@/lib/discovery/ssdp';
import { openTls } from '@/lib/net/tls';
import { useDiscovery } from '@/store/discovery';
import { newId, printers, usePrinterConfigs } from '@/store/printers';
import { C, F, R, S, T, themedStyles, useTheme } from '@/theme/tokens';

const CAMERA_MODES: { id: CameraMode; label: string; help: string }[] = [
  { id: 'auto', label: 'Auto', help: 'Picks the right stream for your model.' },
  {
    id: 'custom',
    label: 'Custom URL',
    help: 'An rtsp:// or rtsps:// stream with H.264 video, e.g. a go2rtc or mediamtx restream.',
  },
  { id: 'off', label: 'Off', help: 'No camera. Saves battery and bandwidth.' },
];

type TestState = { running: boolean; result: string | null; ok: boolean; tried: boolean };

export default function EditPrinter() {
  useTheme();
  const params = useLocalSearchParams<{ id?: string; serial?: string; ip?: string; name?: string; model?: string }>();
  const { id } = params;
  const existing = id ? printers.get(id) : undefined;
  const configs = usePrinterConfigs();
  const disco = useDiscovery(!existing);
  const fromDiscovery = !existing && !!params.serial;
  const insets = useSafeAreaInsets();

  const [name, setName] = useState(existing?.name ?? params.name ?? '');
  const [host, setHost] = useState(existing?.host ?? params.ip ?? '');
  const [serial, setSerial] = useState(existing?.serial ?? params.serial ?? '');
  const [code, setCode] = useState(existing?.accessCode ?? '');
  const [model, setModel] = useState<PrinterModel | undefined>(
    existing?.model ??
      (MODELS.some((m) => m.id === params.model && m.id !== 'OTHER') ? (params.model as PrinterModel) : undefined),
  );
  const [picked, setPicked] = useState(fromDiscovery);

  const pick = (p: FoundPrinter) => {
    setName(p.name);
    setHost(p.ip);
    setSerial(p.serial);
    if (p.model !== 'OTHER') setModel(p.model);
    setPicked(true);
  };
  const [camera, setCamera] = useState<CameraMode>(
    existing?.cameraMode === 'direct' ? 'auto' : (existing?.cameraMode ?? 'auto'),
  );
  const [cameraUrl, setCameraUrl] = useState(existing?.cameraUrl ?? '');
  const [showCode, setShowCode] = useState(false);
  const [test, setTest] = useState<TestState>({ running: false, result: null, ok: false, tried: false });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const testConn = useRef<PrinterConnection | null>(null);

  useEffect(() => () => testConn.current?.stop(), []);

  const guessed = guessModelFromSerial(serial);
  const effectiveModel = model ?? guessed;
  const demo = !!existing?.demo;
  const complete = demo || (host.trim() && serial.trim() && code.trim());

  const build = (detected?: PrinterModel | null): PrinterConfig => {
    const m = model ?? detected ?? guessed;
    return {
      id: existing?.id ?? newId(),
      name: name.trim() || (m ? modelInfo(m).label : 'Printer'),
      host: host.trim(),
      serial: serial.trim().toUpperCase(),
      accessCode: code.trim(),
      model: m,
      cameraMode: camera,
      cameraUrl: cameraUrl.trim() || undefined,
      demo: existing?.demo,
    };
  };

  const runTest = (then?: (ok: boolean, detected: PrinterModel | null) => void) => {
    testConn.current?.stop();
    setTest({ running: true, result: null, ok: false, tried: true });
    const conn = new PrinterConnection(build(), openTls);
    testConn.current = conn;
    let finished = false;
    const done = (ok: boolean, result: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      unsub();
      const detected = conn.getSnapshot().detectedModel;
      conn.stop();
      setTest({ running: false, ok, result, tried: true });
      if (ok && detected && !model) setModel(detected);
      then?.(ok, detected);
    };
    const timer = setTimeout(() => done(false, 'No answer from the printer within 15 seconds.'), 15000);
    const unsub = conn.subscribe(() => {
      const s = conn.getSnapshot();
      if (s.printer) {
        done(
          true,
          `Connected${s.detectedModel ? ` to your ${modelInfo(s.detectedModel).label}` : ''}. Status is coming in.`,
        );
      } else if (s.errorKind === 'nodata') done(false, s.error ?? 'No data');
      else if (s.status === 'offline' && s.error) done(false, s.error);
    });
    conn.start();
  };

  const save = async () => {
    await printers.save(build());
    router.back();
  };

  /** New printers: connect first, then open the printer. If that fails, the person can still add it. */
  const connectAndAdd = () =>
    runTest(async (ok, detected) => {
      if (!ok) return;
      const cfg = build(detected);
      await printers.save(cfg);
      router.replace({ pathname: '/printer/[id]', params: { id: cfg.id } });
    });
  const isNew = !existing && !demo;

  return (
    <View style={styles.screen}>
      <Header title={existing ? existing.name : 'Add printer'} close />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{ padding: S.l, gap: S.xl, paddingBottom: insets.bottom + S.xxl }}
          keyboardShouldPersistTaps="handled"
        >
          {!existing && !picked ? (
            <FoundPrinters
              disco={disco}
              savedSerials={configs.map((c) => c.serial)}
              onPick={pick}
              title="Found on your network"
            />
          ) : null}
          {picked ? (
            <View style={[styles.result, { borderLeftColor: C.plate }]}>
              <Txt v="body">Found on your network. Enter the access code from the printer’s screen to finish.</Txt>
            </View>
          ) : null}

          <Field label="Name">
            <Input
              value={name}
              onChangeText={setName}
              placeholder={effectiveModel ? modelInfo(effectiveModel).label : 'Workshop X1C'}
            />
          </Field>

          {!demo ? (
            <>
              <Field
                label="IP address"
                help="If the printer gets a new address, BamLan picks it up by itself when it sees the printer on your Wi-Fi."
              >
                <Input
                  value={host}
                  onChangeText={setHost}
                  placeholder="192.168.178.30"
                  keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'decimal-pad'}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </Field>
              <Field
                label="Serial number"
                help={guessed && !model ? `Looks like an ${modelInfo(guessed).label}.` : undefined}
              >
                <Input
                  value={serial}
                  onChangeText={setSerial}
                  placeholder="00M00A000000000"
                  autoCapitalize="characters"
                  autoCorrect={false}
                />
              </Field>
              <Field
                label="Access code"
                help="8 characters, shown on the printer under LAN Only. It changes if you toggle LAN mode."
              >
                <View>
                  <Input
                    value={code}
                    onChangeText={setCode}
                    placeholder="12345678"
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showCode}
                    autoFocus={fromDiscovery}
                    style={{ paddingRight: 72 }}
                  />
                  <Pressable onPress={() => setShowCode(!showCode)} style={styles.reveal} accessibilityRole="button">
                    <Txt v="small" color={C.muted}>
                      {showCode ? 'Hide' : 'Show'}
                    </Txt>
                  </Pressable>
                </View>
              </Field>
            </>
          ) : null}

          <Field label="Model">
            <View style={styles.chips}>
              <Chip
                on={!model}
                label={guessed ? `Auto (${modelInfo(guessed).label})` : 'Auto'}
                onPress={() => setModel(undefined)}
              />
              {MODELS.filter((m) => m.id !== 'OTHER').map((m) => (
                <Chip key={m.id} on={model === m.id} label={m.label} onPress={() => setModel(m.id)} />
              ))}
            </View>
          </Field>

          {!demo ? (
            <Field label="Camera" help={CAMERA_MODES.find((m) => m.id === camera)?.help}>
              <View style={styles.chips}>
                {CAMERA_MODES.map((m) => (
                  <Chip key={m.id} on={camera === m.id} label={m.label} onPress={() => setCamera(m.id)} />
                ))}
              </View>
              {camera === 'custom' ? (
                <Input
                  value={cameraUrl}
                  onChangeText={setCameraUrl}
                  placeholder="rtsp://192.168.178.10:8554/x1c"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={{ marginTop: S.m }}
                />
              ) : null}
            </Field>
          ) : null}

          {test.result ? (
            <View style={[styles.result, { borderLeftColor: test.ok ? C.done : C.danger }]}>
              <Txt v="body">{test.result}</Txt>
            </View>
          ) : null}

          <View style={{ gap: S.m }}>
            {isNew ? (
              test.tried && !test.ok && !test.running ? (
                <>
                  <Btn kind="primary" label="Try again" disabled={!complete} onPress={connectAndAdd} />
                  <Btn label="Add anyway" disabled={!complete} onPress={save} />
                </>
              ) : (
                <Btn
                  kind="primary"
                  label={test.running ? 'Connecting…' : 'Connect and add'}
                  disabled={!complete}
                  busy={test.running}
                  onPress={connectAndAdd}
                />
              )
            ) : (
              <>
                <Btn kind="primary" label="Save changes" disabled={!complete} onPress={save} />
                {!demo ? (
                  <Btn label="Test connection" disabled={!complete} busy={test.running} onPress={() => runTest()} />
                ) : null}
              </>
            )}
            {existing ? <Btn kind="ghost" label="Remove printer" onPress={() => setConfirmDelete(true)} /> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Sheet
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Remove ${existing?.name ?? 'printer'}?`}
      >
        <Txt v="body" color={C.muted} style={{ marginBottom: S.xl }}>
          The saved IP, serial and access code are deleted from this phone. The printer itself isn’t changed.
        </Txt>
        <View style={{ flexDirection: 'row', gap: S.m }}>
          <Btn label="Keep" onPress={() => setConfirmDelete(false)} style={{ flex: 1 }} />
          <Btn
            kind="primary"
            accent={C.danger}
            label="Remove"
            style={{ flex: 1 }}
            onPress={async () => {
              setConfirmDelete(false);
              if (existing) await printers.remove(existing.id);
              if (router.canDismiss()) router.dismissAll();
              else router.replace('/');
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <View style={{ gap: S.s }}>
      <Txt v="label">{label}</Txt>
      {children}
      {help ? (
        <Txt v="small" color={C.muted}>
          {help}
        </Txt>
      ) : null}
    </View>
  );
}

function Input(props: TextInputProps) {
  const [focus, setFocus] = useState(false);
  return (
    <TextInput
      placeholderTextColor={C.faint}
      selectionColor={C.plate}
      {...props}
      onFocus={(e) => {
        setFocus(true);
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocus(false);
        props.onBlur?.(e);
      }}
      style={[styles.input, focus && { borderColor: C.plate }, props.style]}
    />
  );
}

function Chip({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      onPress={() => {
        tap();
        onPress();
      }}
      style={[styles.chip, on && { backgroundColor: C.text, borderColor: C.text }]}
    >
      <Txt v="label" color={on ? C.base : C.text}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  input: {
    minHeight: 52,
    paddingHorizontal: S.l,
    borderRadius: R.m,
    borderWidth: 1.5,
    borderColor: C.line,
    backgroundColor: C.surface,
    color: C.text,
    fontFamily: F.bodyMedium,
    fontSize: T.lead,
  },
  reveal: { position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center', paddingHorizontal: S.l },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s },
  chip: {
    paddingHorizontal: S.m,
    paddingVertical: S.s,
    borderRadius: R.m,
    borderWidth: 1.5,
    borderColor: C.line,
  },
  result: {
    backgroundColor: C.surface,
    borderRadius: R.m,
    borderLeftWidth: 3,
    padding: S.m,
  },
}));
