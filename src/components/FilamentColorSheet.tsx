import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, TextInput, View } from 'react-native';

import { setTrayFilament, spoolNozzleTemp } from '@/lib/bambu/commands';
import type { PrinterLink } from '@/lib/bambu/connection';
import { hold } from '@/lib/bambu/holds';
import type { ModelInfo } from '@/lib/bambu/models';
import type { Tray } from '@/lib/bambu/state';
import { FILAMENT_PALETTE, hexToHsv, hsvToHex, normalizeHex } from '@/lib/color';
import { grabStill, hasCamera } from '@/store/cameraStill';
import { C, R, S, inkOn, needsEdge, readable, themedStyles } from '@/theme/tokens';
import { Sheet } from './Sheet';
import { Btn, tap, Txt } from './ui';

import { background } from '../../modules/bamlan-background';

type Photo = { uri: string; ratio: number };

/**
 * Sets a spool's colour on the printer: from a palette, by sliders or hex, or picked
 * from the camera picture (tap the filament, or take one of the colours found in it).
 * Saving shows the new colour at once everywhere, the progress column included.
 */
export function FilamentColorSheet({
  link,
  tray,
  model,
  onClose,
  onSaved,
}: {
  link: PrinterLink;
  tray: Tray;
  model: ModelInfo;
  onClose: () => void;
  onSaved: (ok: boolean) => void;
}) {
  const [hsv, setHsv] = useState(() => hexToHsv(tray.color));
  const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const [hexText, setHexText] = useState(hex);
  const pick = (c: string) => {
    tap();
    setHsv(hexToHsv(c));
    setHexText(c);
  };
  const changed = hex !== tray.color.toUpperCase();
  const where = tray.amsId === 255 ? 'External spool' : `AMS ${tray.amsId + 1}, slot ${tray.slot + 1}`;

  const save = () => {
    const t = spoolNozzleTemp(tray, model.nozzleMax);
    const ok = link.send(
      setTrayFilament({
        amsId: tray.amsId,
        slot: tray.slot,
        infoIdx: tray.infoIdx,
        type: tray.type,
        color: hex,
        nozzleMin: tray.nozzleMin || t - 10,
        nozzleMax: tray.nozzleMax || t + 10,
      }),
      hold.trayColor(tray.amsId, tray.slot, hex),
    );
    onSaved(ok);
  };

  return (
    <Sheet visible onClose={onClose} title="Spool colour" scroll>
      <View style={styles.head}>
        <Swatch color={tray.color} size={36} />
        <MaterialCommunityIcons name="arrow-right" size={18} color={C.faint} />
        <Swatch color={hex} size={52} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="label">{tray.type}</Txt>
          <Txt v="small" color={C.muted}>
            {where}
          </Txt>
        </View>
      </View>

      {hasCamera(link.config, model.id) ? (
        <CameraPicker link={link} model={model} current={hex} onPick={pick} />
      ) : null}

      <Txt v="label" style={styles.section}>
        Colours
      </Txt>
      <View style={styles.palette}>
        {FILAMENT_PALETTE.map((p) => (
          <Pressable
            key={p.hex}
            accessibilityRole="button"
            accessibilityLabel={p.name}
            accessibilityState={{ selected: p.hex === hex }}
            onPress={() => pick(p.hex)}
            hitSlop={4}
          >
            <Swatch color={p.hex} size={36} selected={p.hex === hex} />
          </Pressable>
        ))}
      </View>

      <Txt v="label" style={styles.section}>
        Fine-tune
      </Txt>
      <View style={{ gap: S.m }}>
        <ChannelBar
          label="Hue"
          stops={(i, n) => hsvToHex((i / n) * 360, 0.85, 0.95)}
          value={hsv.h / 360}
          onChange={(v) => {
            setHsv((c) => ({ ...c, h: v * 359.9 }));
            setHexText('');
          }}
        />
        <ChannelBar
          label="Saturation"
          stops={(i, n) => hsvToHex(hsv.h, i / n, Math.max(hsv.v, 0.35))}
          value={hsv.s}
          onChange={(v) => {
            setHsv((c) => ({ ...c, s: v }));
            setHexText('');
          }}
        />
        <ChannelBar
          label="Brightness"
          stops={(i, n) => hsvToHex(hsv.h, hsv.s, i / n)}
          value={hsv.v}
          onChange={(v) => {
            setHsv((c) => ({ ...c, v }));
            setHexText('');
          }}
        />
        <View style={styles.hexRow}>
          <Txt v="small" color={C.muted}>
            Hex
          </Txt>
          <TextInput
            value={hexText || hex}
            onChangeText={(t) => {
              setHexText(t);
              const n = normalizeHex(t);
              if (n && n.length === 7 && t.replace('#', '').length === 6) setHsv(hexToHsv(n));
            }}
            onEndEditing={() => setHexText(normalizeHex(hexText) ?? hex)}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={7}
            style={styles.hexInput}
            accessibilityLabel="Colour as hex code"
          />
        </View>
      </View>

      <View style={{ gap: S.s, marginTop: S.xl }}>
        {tray.tagged ? (
          <Txt v="small" color={C.muted}>
            This is a Bambu spool with a tag. The AMS reads its colour from the tag, so it can’t be changed here.
          </Txt>
        ) : null}
        <Btn
          kind="primary"
          accent={readable(hex)}
          label="Save to the printer"
          disabled={!changed || tray.tagged}
          onPress={save}
        />
      </View>
    </Sheet>
  );
}

/** The camera picture: tap the filament to take its colour, or pick one found in the picture. */
function CameraPicker({
  link,
  model,
  current,
  onPick,
}: {
  link: PrinterLink;
  model: ModelInfo;
  current: string;
  onPick: (hex: string) => void;
}) {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'none'>('loading');
  const [found, setFound] = useState<string[]>([]);
  const [mark, setMark] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      setState('loading');
      setMark(null);
      const uri = await grabStill(link.config, model.id);
      if (!live) return;
      if (!uri) return setState('none');
      Image.getSize(
        uri,
        (w, h) => live && setPhoto({ uri, ratio: w / h }),
        () => live && setPhoto({ uri, ratio: 16 / 9 }),
      );
      setState('ok');
      const colours = await background.dominantColors(uri, 6);
      if (live) setFound(colours);
    })();
    return () => {
      live = false;
    };
  }, [link, model.id, attempt]);

  const sample = async (x: number, y: number) => {
    if (!photo || !size.w) return;
    const fx = x / size.w;
    const fy = y / size.h;
    setMark({ x: fx, y: fy });
    const c = await background.sampleColor(photo.uri, fx, fy);
    if (c) onPick(c);
  };

  return (
    <View style={{ gap: S.s }}>
      <View style={styles.camHead}>
        <Txt v="label" style={{ flex: 1 }}>
          From the camera
        </Txt>
        <Pressable
          accessibilityRole="button"
          onPress={() => setAttempt((n) => n + 1)}
          disabled={state === 'loading'}
          hitSlop={8}
          style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}
        >
          <MaterialCommunityIcons name="camera-retake-outline" size={18} color={C.plate} />
          <Txt v="label" color={C.plate}>
            New picture
          </Txt>
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel="Camera picture. Tap the filament to take its colour."
        onPress={(e) => void sample(e.nativeEvent.locationX, e.nativeEvent.locationY)}
        onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        style={[styles.photo, { aspectRatio: photo?.ratio ?? 16 / 9 }]}
      >
        <View style={styles.fill} pointerEvents="none">
          {state === 'ok' && photo ? <Image source={{ uri: photo.uri }} style={styles.fill} resizeMode="cover" /> : null}
          {state === 'loading' ? (
            <View style={styles.center}>
              <ActivityIndicator color={C.muted} />
              <Txt v="small" color={C.muted}>
                Taking a picture…
              </Txt>
            </View>
          ) : null}
          {state === 'none' ? (
            <View style={styles.center}>
              <Txt v="small" color={C.muted} style={{ textAlign: 'center' }}>
                No picture came from the camera. Try a new picture, or pick a colour below.
              </Txt>
            </View>
          ) : null}
          {mark && size.w ? (
            <View
              style={[
                styles.mark,
                { left: mark.x * size.w - 14, top: mark.y * size.h - 14, backgroundColor: current },
              ]}
            />
          ) : null}
        </View>
      </Pressable>
      {found.length ? (
        <View style={{ gap: S.s }}>
          <Txt v="small" color={C.muted}>
            Colours in the picture. Tap the filament above for a closer match.
          </Txt>
          <View style={styles.palette}>
            {found.map((c) => (
              <Pressable key={c} accessibilityRole="button" accessibilityLabel={`Colour ${c}`} onPress={() => onPick(c)}>
                <Swatch color={c} size={36} selected={c === current} />
              </Pressable>
            ))}
          </View>
        </View>
      ) : state === 'ok' ? (
        <Txt v="small" color={C.muted}>
          Tap the filament in the picture.
        </Txt>
      ) : null}
      <Txt v="small" color={C.faint}>
        The camera’s colours are approximate: adjust below if needed.
      </Txt>
    </View>
  );
}

/** A slider drawn as a strip of colour blocks; tap or drag to set 0..1. */
function ChannelBar({
  label,
  stops,
  value,
  onChange,
}: {
  label: string;
  stops: (i: number, n: number) => string;
  value: number;
  onChange: (v: number) => void;
}) {
  const N = 30;
  const [width, setWidth] = useState(0);
  const at = (x: number) => onChange(clamp(x / (width || 1)));
  return (
    <View style={{ gap: 4 }}>
      <Txt v="small" color={C.muted}>
        {label}
      </Txt>
      <View
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => at(e.nativeEvent.locationX)}
        onResponderMove={(e) => at(e.nativeEvent.locationX)}
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={styles.bar}
      >
        <View style={styles.barStrip} pointerEvents="none">
          {Array.from({ length: N }, (_, i) => (
            <View key={i} style={{ flex: 1, backgroundColor: stops(i + 0.5, N) }} />
          ))}
        </View>
        <View pointerEvents="none" style={[styles.knob, { left: `${clamp(value) * 100}%` }]} />
      </View>
    </View>
  );
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));

function Swatch({ color, size, selected }: { color: string; size: number; selected?: boolean }) {
  return (
    <View
      style={[
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        needsEdge(color) && { borderWidth: 1, borderColor: C.faint },
        selected && styles.selected,
        { alignItems: 'center', justifyContent: 'center' },
      ]}
    >
      {selected ? <MaterialCommunityIcons name="check" size={size * 0.5} color={inkOn(color)} /> : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  head: { flexDirection: 'row', alignItems: 'center', gap: S.m, marginBottom: S.l },
  section: { marginTop: S.xl, marginBottom: S.s },
  palette: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s + 2 },
  selected: { borderWidth: 2, borderColor: C.text },
  camHead: { flexDirection: 'row', alignItems: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  photo: { width: '100%', borderRadius: R.m, overflow: 'hidden', backgroundColor: C.base },
  fill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  center: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.s,
    padding: S.l,
  },
  mark: { position: 'absolute', width: 28, height: 28, borderRadius: 14, borderWidth: 3, borderColor: '#FFFFFF' },
  bar: { height: 32, justifyContent: 'center' },
  barStrip: { flexDirection: 'row', height: 20, borderRadius: 10, overflow: 'hidden' },
  knob: {
    position: 'absolute',
    width: 8,
    height: 32,
    marginLeft: -4,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: C.text,
    backgroundColor: 'transparent',
  },
  hexRow: { flexDirection: 'row', alignItems: 'center', gap: S.m },
  hexInput: {
    flex: 1,
    color: C.text,
    backgroundColor: C.raised,
    borderRadius: R.m,
    paddingHorizontal: S.m,
    paddingVertical: S.s,
    fontSize: 16,
  },
}));
