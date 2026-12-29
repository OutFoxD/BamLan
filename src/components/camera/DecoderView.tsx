/**
 * The H.264 decoder page (src/lib/camera/decoderHtml.ts) in a WebView. The browser version
 * uses an iframe instead (DecoderView.web.tsx). `handleRef.current.post` sends to the page.
 */
import { RefObject, useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

import { DECODER_HTML } from '@/lib/camera/decoderHtml';

export interface DecoderHandle {
  post(message: string): void;
}

export function DecoderView({
  handleRef,
  onMessage,
}: {
  handleRef: RefObject<DecoderHandle | null>;
  onMessage: (data: string) => void;
}) {
  // WebView's default generic (undefined) collapses its props to `never`; `object` fixes that.
  const web = useRef<WebView<object>>(null);
  useEffect(() => {
    handleRef.current = { post: (m) => web.current?.postMessage(m) };
    return () => {
      handleRef.current = null;
    };
  }, [handleRef]);
  return (
    <WebView<object>
      ref={web}
      style={[StyleSheet.absoluteFill, styles.web]}
      containerStyle={styles.web}
      // WebCodecs needs a secure context, hence the https base URL.
      source={{ html: DECODER_HTML, baseUrl: 'https://bamlan.local/' }}
      originWhitelist={['*']}
      onMessage={(e) => onMessage(e.nativeEvent.data)}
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
