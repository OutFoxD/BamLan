import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { startJpegStream } from '@/lib/camera/jpegStream';
import { registerStill } from '@/lib/camera/stills';
import { openTls } from '@/lib/net/tls';

/**
 * P1/A1 camera. Frames arrive as JPEGs; two stacked images swap on load so the
 * picture never blanks between frames.
 */
export function JpegCamera({
  host,
  accessCode,
  stillKey,
  onState,
}: {
  host: string;
  accessCode: string;
  /** Printer id: while playing, its current picture can be requested (`liveStill`). */
  stillKey?: string;
  onState: (s: { playing: boolean; error: string | null }) => void;
}) {
  const [frames, setFrames] = useState<[string | null, string | null]>([null, null]);
  const [front, setFront] = useState<0 | 1>(0);
  const last = useRef<string | null>(null);
  useEffect(() => (stillKey ? registerStill(stillKey, async () => last.current) : undefined), [stillKey]);

  useEffect(() => {
    let nextSlot: 0 | 1 = 1;
    const handle = startJpegStream(
      openTls,
      host,
      accessCode,
      (uri) => {
        last.current = uri;
        const slot = nextSlot;
        setFrames((f) => (slot === 0 ? [uri, f[1]] : [f[0], uri]));
        nextSlot = slot === 0 ? 1 : 0;
      },
      (error) => onState({ playing: false, error }),
    );
    return () => handle.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, accessCode]);

  return (
    // Not collapsable: if Android flattens this wrapper, the two images' zIndex
    // competes with the frame's buttons and the newest frame covers them.
    <View style={[StyleSheet.absoluteFill, { zIndex: 0 }]} collapsable={false}>
      {[0, 1].map((slot) =>
        frames[slot] ? (
          <Image
            key={slot}
            source={{ uri: frames[slot]! }}
            fadeDuration={0}
            resizeMode="contain"
            style={[StyleSheet.absoluteFill, { zIndex: front === slot ? 2 : 1 }]}
            onLoad={() => {
              setFront(slot as 0 | 1);
              onState({ playing: true, error: null });
            }}
          />
        ) : null,
      )}
    </View>
  );
}
