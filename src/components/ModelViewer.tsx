/**
 * The 3D preview (src/lib/models/viewerPage.ts) in a WebView. The mesh is handed over as
 * base64 chunks once the page is ready; colours follow the theme.
 */
import { useEffect, useRef, useState } from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { bytesToBase64 } from '@/lib/base64';
import { dbg } from '@/lib/debug';
import type { PreviewMesh } from '@/lib/models/preview';
import { viewerPage } from '@/lib/models/viewerPage';

const PAGE = viewerPage();
const CHUNK = 256 * 1024;

export function ModelViewer({
  mesh,
  color,
  line,
  onShown,
  onError,
  style,
}: {
  mesh: PreviewMesh | null;
  color: string;
  line: string;
  onShown?: () => void;
  onError?: (message: string) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const web = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  const sentAt = useRef(0);

  useEffect(() => {
    if (!ready || !mesh || !web.current) return;
    const started = Date.now();
    const b64 = bytesToBase64(new Uint8Array(mesh.q.buffer, mesh.q.byteOffset, mesh.q.byteLength));
    for (let i = 0; i < b64.length; i += CHUNK) {
      web.current.injectJavaScript(`window.__chunk(${JSON.stringify(b64.slice(i, i + CHUNK))}); true;`);
    }
    const meta = { min: mesh.min, cell: mesh.cell, size: mesh.size, color, line };
    web.current.injectJavaScript(`window.__show(${JSON.stringify(meta)}); true;`);
    sentAt.current = Date.now();
    dbg('models', `preview: ${mesh.triangles} triangles, ${Math.round(b64.length / 1024)} KB sent in ${Date.now() - started} ms`);
  }, [ready, mesh, color, line]);

  const handle = (e: WebViewMessageEvent) => {
    let m: { t: string; message?: string; w?: number; h?: number };
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.t === 'ready') setReady(true);
    else if (m.t === 'shown') {
      dbg('models', `preview shown ${Date.now() - sentAt.current} ms after sending, view ${m.w}x${m.h}`);
      onShown?.();
    }
    else if (m.t === 'error') {
      dbg('models', `preview error: ${m.message}`);
      onError?.(m.message === 'no webgl2' ? 'This phone’s WebView can’t show 3D (no WebGL 2).' : `The preview failed: ${m.message}`);
    }
  };

  return (
    <WebView<object>
      ref={web}
      source={{ html: PAGE, baseUrl: 'https://bamlan.local/' }}
      originWhitelist={['*']}
      javaScriptEnabled
      onMessage={handle}
      scrollEnabled={false}
      overScrollMode="never"
      style={[{ backgroundColor: 'transparent' }, style]}
      containerStyle={{ backgroundColor: 'transparent' }}
      onError={(e) => {
        dbg('models', `preview page failed: ${e.nativeEvent.description}`);
        onError?.(`The preview failed: ${e.nativeEvent.description}`);
      }}
      onRenderProcessGone={() => {
        dbg('models', 'preview: the WebView stopped (out of memory?)');
        onError?.('The preview stopped. The model may be too big for this phone.');
      }}
    />
  );
}
