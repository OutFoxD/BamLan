import { LibVlcPlayerView, LibVlcPlayerViewRef } from 'expo-libvlc-player';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { LocalServer, startTlsPipe } from '@/lib/net/tls';

export type RtspMode = 'relay' | 'direct' | 'custom';

const PATH = '/streaming/live/1';

/**
 * X1 / P2 / H2 camera (RTSP over TLS on port 322).
 *
 * relay  — we terminate the printer's self-signed TLS in JS and hand VLC a
 *          plain rtsp://127.0.0.1 URL (default, most compatible).
 * direct — VLC opens rtsps:// itself; certificate prompts are auto-accepted.
 * custom — any URL, e.g. a go2rtc / mediamtx restream on your network.
 */
export function RtspCamera({
  mode,
  host,
  accessCode,
  customUrl,
  onState,
}: {
  mode: RtspMode;
  host: string;
  accessCode: string;
  customUrl?: string;
  onState: (s: { playing: boolean; error: string | null }) => void;
}) {
  const ref = useRef<LibVlcPlayerViewRef>(null);
  const code = encodeURIComponent(accessCode.trim());
  const relayKey = `${host.trim()}|${code}`;
  const [relay, setRelay] = useState<{ key: string; url: string } | null>(null);

  // Relay mode: start a localhost TLS pipe to the printer's port 322.
  useEffect(() => {
    if (mode !== 'relay') return;
    let server: LocalServer | null = null;
    let cancelled = false;
    startTlsPipe(host.trim(), 322).then(
      (s) => {
        if (cancelled) return s.close();
        server = s;
        setRelay({ key: relayKey, url: `rtsp://bblp:${code}@127.0.0.1:${s.port}${PATH}` });
      },
      (e: Error) => onState({ playing: false, error: e.message }),
    );
    return () => {
      cancelled = true;
      server?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, relayKey]);

  useEffect(() => {
    if (mode === 'custom' && !customUrl?.trim()) onState({ playing: false, error: 'No camera URL set' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, customUrl]);

  const url =
    mode === 'custom'
      ? customUrl?.trim() || null
      : mode === 'direct'
        ? `rtsps://bblp:${code}@${host.trim()}:322${PATH}`
        : relay?.key === relayKey
          ? relay.url
          : null;

  if (!url) return null;
  return (
    <LibVlcPlayerView
      ref={ref}
      style={StyleSheet.absoluteFill}
      source={url}
      options={['--rtsp-tcp', '--network-caching=500', '--no-audio']}
      contentFit="contain"
      mute
      autoplay
      onFirstPlay={() => onState({ playing: true, error: null })}
      onPlaying={() => onState({ playing: true, error: null })}
      onEncounteredError={(e) =>
        onState({
          playing: false,
          error: e?.message || 'Camera stream failed',
        })
      }
      onDialogDisplay={(d) => {
        // Only expected in direct mode: VLC asks about the self-signed cert
        // ("View certificate", then "Accept 24 hours"). Accept both.
        if (mode === 'direct' && d.type === 'question') void ref.current?.postAction(1);
        else void ref.current?.dismiss();
      }}
    />
  );
}
