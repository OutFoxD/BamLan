import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { DECODER_HTML } from '@/lib/camera/decoderHtml';
import { RtspHandle, startRtsp, StreamOpener } from '@/lib/camera/rtsp';
import { registerStill } from '@/lib/camera/stills';
import { toBase64 } from '@/lib/net/bytes';
import { openTcp, openTls } from '@/lib/net/tls';

const open: StreamOpener = (host, port, tls, timeoutMs) =>
  tls ? openTls(host, port, timeoutMs) : openTcp(host, port, timeoutMs);

// Frames in flight between JS and the WebView before we drop frames until it catches up.
const MAX_IN_FLIGHT = 20;

/**
 * X1 / P2 / H2 camera: our own RTSP client pulls H.264 over TLS, and a
 * WebView decodes it with the phone's hardware decoder (WebCodecs).
 */
export function H264Camera({
  url,
  stillKey,
  onState,
}: {
  url: string;
  /** Printer id: while playing, its current picture can be requested (`liveStill`). */
  stillKey?: string;
  onState: (s: { playing: boolean; error: string | null }) => void;
}) {
  // WebView's default generic (undefined) collapses its props to `never`; `object` fixes that.
  const web = useRef<WebView<object>>(null);
  const rtsp = useRef<RtspHandle | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sent = useRef(0);
  const received = useRef(0);
  const needKey = useRef(true);
  const playing = useRef(false);
  const alive = useRef(true);
  const stills = useRef<((d: string | null) => void)[]>([]);
  useEffect(() => {
    if (!stillKey) return;
    return registerStill(
      stillKey,
      () =>
        new Promise((resolve) => {
          if (!playing.current) return resolve(null);
          stills.current.push(resolve);
          web.current?.postMessage('S');
          setTimeout(() => {
            const i = stills.current.indexOf(resolve);
            if (i >= 0) stills.current.splice(i, 1);
            resolve(null);
          }, 3000);
        }),
    );
  }, [stillKey]);

  const report = (s: { playing: boolean; error: string | null }) => {
    if (alive.current) onState(s);
  };

  const connect = () => {
    rtsp.current?.stop();
    needKey.current = true;
    rtsp.current = startRtsp(url, open, {
      onInfo: (info) => web.current?.postMessage('C' + info.codec),
      onFrame: (au) => {
        // The decoder is behind (or paused, as when the app is in the background): drop every
        // frame, keyframes too, until it catches up. Queued keyframes would later play as a
        // fast-forward of the minutes missed.
        if (sent.current - received.current > MAX_IN_FLIGHT) {
          needKey.current = true;
          return;
        }
        if (needKey.current && !au.key) return;
        needKey.current = false;
        sent.current++;
        web.current?.postMessage((au.key ? 'K' : 'D') + toBase64(au.data));
      },
      onError: (message) => {
        playing.current = false;
        report({ playing: false, error: message });
        clearTimeout(retry.current);
        retry.current = setTimeout(() => alive.current && connect(), 5000);
      },
    });
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(retry.current);
      rtsp.current?.stop();
    };
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let m: any;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.t === 'ready') {
      sent.current = 0;
      received.current = 0;
      connect();
    } else if (m.t === 'stat') {
      received.current = m.recv ?? received.current;
      if (m.decoded > 0 && !playing.current) {
        playing.current = true;
        report({ playing: true, error: null });
      }
    } else if (m.t === 'still') {
      stills.current.splice(0).forEach((r) => r(typeof m.d === 'string' ? m.d : null));
    } else if (m.t === 'error') {
      report({ playing: false, error: m.m });
    }
  };

  return (
    <WebView<object>
      ref={web}
      style={[StyleSheet.absoluteFill, styles.web]}
      containerStyle={styles.web}
      // WebCodecs needs a secure context, hence the https base URL.
      source={{ html: DECODER_HTML, baseUrl: 'https://bamlan.local/' }}
      originWhitelist={['*']}
      onMessage={onMessage}
      javaScriptEnabled
      scrollEnabled={false}
      overScrollMode="never"
      setSupportMultipleWindows={false}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      androidLayerType="hardware"
      pointerEvents="none"
    />
  );
}

const styles = StyleSheet.create({
  web: { backgroundColor: '#131218' },
});
