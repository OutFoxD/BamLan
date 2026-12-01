/**
 * Kiri:Moto's slicing engine in an invisible WebView (see src/lib/slicer/kiri.ts). The page
 * has grid.space as its origin, so the engine and its workers load from there; the model is
 * handed over as base64 and the G-code comes back as a message.
 */
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { dbg } from '@/lib/debug';
import { KIRI_BASE_URL, kiriPage } from '@/lib/slicer/kiri';

export type EngineMessage =
  | { t: 'ready' }
  | { t: 'progress'; stage: 'model' | 'slice' | 'prepare' | 'export'; pct?: number }
  | { t: 'gcode'; gcode: string }
  | { t: 'error'; message: string };

export interface KiriEngineHandle {
  slice(job: { stl: string; device: object; process: object }): void;
}

const PAGE = kiriPage();

export const KiriEngine = forwardRef<KiriEngineHandle, { onMessage: (m: EngineMessage) => void }>(function KiriEngine(
  { onMessage },
  ref,
) {
  const web = useRef<WebView<object>>(null);
  useImperativeHandle(ref, () => ({
    slice(job) {
      dbg('slicer', `slicing ${Math.round((job.stl.length * 3) / 4 / 1024)} KB model`);
      web.current?.injectJavaScript(`window.bamlanSlice(${JSON.stringify(job)}); true;`);
    },
  }));
  const handle = (e: WebViewMessageEvent) => {
    let m: EngineMessage;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.t !== 'progress') dbg('slicer', m.t === 'gcode' ? `G-code ${m.gcode.length} bytes` : `${m.t}${m.t === 'error' ? `: ${m.message}` : ''}`);
    onMessage(m);
  };
  return (
    <View style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} pointerEvents="none">
      <WebView<object>
        ref={web}
        source={{ html: PAGE, baseUrl: KIRI_BASE_URL }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        onMessage={handle}
        onError={(e) => onMessage({ t: 'error', message: `Couldn’t load the slicer: ${e.nativeEvent.description}` })}
        onHttpError={(e) => dbg('slicer', `HTTP ${e.nativeEvent.statusCode} ${e.nativeEvent.url}`)}
      />
    </View>
  );
});
