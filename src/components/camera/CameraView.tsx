import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect, useState } from 'react';
import { Modal, StatusBar, View } from 'react-native';

import type { PrinterConfig } from '@/lib/bambu/connection';
import { modelInfo, PrinterModel } from '@/lib/bambu/models';
import { useAppActive } from '@/lib/useAppActive';
import { C, themedStyles } from '@/theme/tokens';
import { CameraFrame } from './CameraFrame';
import { CameraStrip } from './CameraStrip';
import { JpegCamera } from './JpegCamera';
import { H264Camera } from './H264Camera';

type StreamState = { playing: boolean; error: string | null };

export function CameraView({
  config,
  detectedModel,
  active: visible,
  connected,
  light,
  onToggleLight,
}: {
  config: PrinterConfig;
  detectedModel: PrinterModel | null;
  /** The screen is showing. */
  active: boolean;
  /** The printer connection is up: the video runs only then, so it never contradicts it. */
  connected: boolean;
  light: boolean | null;
  onToggleLight?: () => void;
}) {
  const [full, setFull] = useState(false);
  // Off in the background: frames arriving then would pile up and play back fast-forward.
  const appActive = useAppActive();
  const active = visible && appActive && connected;
  const model = modelInfo(config.model ?? detectedModel ?? undefined);
  // Stream state belongs to one particular stream; a new key starts fresh.
  const streamKey = `${config.id}|${config.host}|${config.accessCode}|${config.cameraMode}|${config.cameraUrl}|${active}|${full}`;
  const [keyed, setKeyed] = useState<StreamState & { key: string }>({
    key: '',
    playing: false,
    error: null,
  });
  const state: StreamState = keyed.key === streamKey ? keyed : { playing: false, error: null };
  const setState = (s: StreamState) => setKeyed({ ...s, key: streamKey });

  useEffect(() => {
    if (!full) return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    return () => {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, [full]);

  // Keep the screen on while watching the print.
  useEffect(() => {
    if (!state.playing) return;
    const tag = `camera-${config.id}`;
    void activateKeepAwakeAsync(tag).catch(() => {});
    return () => {
      void Promise.resolve(deactivateKeepAwake(tag)).catch(() => {});
    };
  }, [state.playing, config.id]);

  let off: string | null = null;
  if (config.demo) off = 'The demo printer has no camera';
  else if (config.cameraMode === 'off') off = 'Camera turned off in printer settings';
  else if (config.cameraMode !== 'custom' && model.camera === 'none') off = 'This printer has no camera';

  const custom = config.cameraMode === 'custom';
  if (!off && custom && !config.cameraUrl?.trim()) off = 'Set a camera URL in printer settings';
  const rtspUrl = custom
    ? (config.cameraUrl ?? '').trim()
    : `rtsps://bblp:${encodeURIComponent(config.accessCode.trim())}@${config.host.trim()}:322/streaming/live/1`;

  const stream =
    off || !active ? null : !custom && model.camera === 'jpeg' ? (
      <JpegCamera
        key={streamKey}
        host={config.host}
        accessCode={config.accessCode}
        stillKey={config.id}
        onState={setState}
      />
    ) : (
      <H264Camera key={streamKey} url={rtspUrl} stillKey={config.id} onState={setState} />
    );

  const hint =
    model.camera === 'rtsp' && !custom && /reach|closed|answer/.test(state.error ?? '')
      ? ' Is LAN Mode Liveview on?'
      : '';
  const message =
    off ??
    (!connected
      ? 'The video comes back with the connection.'
      : state.error
        ? state.error.replace(/\.$/, '') + '.' + hint
        : null);
  const loading = !off && active && !state.playing && !state.error;

  // No picture to show: a slim strip keeps the light switch without a big black box.
  if (off) return <CameraStrip message={off} light={light} onToggleLight={onToggleLight} />;

  const frame = (fullscreen: boolean) => (
    <CameraFrame
      loading={loading}
      message={message}
      light={light}
      onToggleLight={onToggleLight}
      onExpand={off ? undefined : () => setFull(!fullscreen)}
      fullscreen={fullscreen}
    >
      {stream}
    </CameraFrame>
  );

  if (!full) return frame(false);
  return (
    <>
      <View style={styles.placeholder} />
      <Modal
        visible
        animationType="fade"
        supportedOrientations={['landscape', 'portrait']}
        onRequestClose={() => setFull(false)}
        statusBarTranslucent
      >
        <StatusBar hidden />
        <View style={styles.fullWrap}>{frame(true)}</View>
      </Modal>
    </>
  );
}

const styles = themedStyles(() => ({
  placeholder: { aspectRatio: 16 / 9, width: '100%' },
  fullWrap: { flex: 1, backgroundColor: C.base },
}));
