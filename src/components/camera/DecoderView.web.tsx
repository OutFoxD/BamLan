/**
 * Browser version of DecoderView: the decoder page in an iframe (same origin, so it has
 * WebCodecs wherever this page has: https or localhost). It answers with
 * parent.postMessage({ bamlanDecoder }).
 */
import { RefObject, useEffect, useRef } from 'react';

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
  const frame = useRef<HTMLIFrameElement | null>(null);
  const listener = useRef(onMessage);
  useEffect(() => {
    listener.current = onMessage;
  });
  useEffect(() => {
    handleRef.current = { post: (m) => frame.current?.contentWindow?.postMessage(m, '*') };
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = (e.data as { bamlanDecoder?: unknown } | null)?.bamlanDecoder;
      if (typeof d === 'string') listener.current(d);
    };
    window.addEventListener('message', on);
    return () => {
      window.removeEventListener('message', on);
      handleRef.current = null;
    };
  }, [handleRef]);
  return (
    <iframe
      ref={frame}
      title="Camera"
      srcDoc={DECODER_HTML}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        border: 0,
        background: '#131218',
        pointerEvents: 'none',
      }}
    />
  );
}
