/**
 * Printables.com in an in-app browser: the site as it is (Prusa's terms forbid scraping or
 * rebuilding their catalogue, so there's no API use). Model downloads (STL, 3MF and other
 * model files) are caught before the WebView would save them to the phone's Downloads, and
 * land in BamLan's models list instead.
 */
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { WebView, WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { Header, IconButton } from '@/components/Header';
import { Toast, useToast } from '@/components/Toast';
import { Txt } from '@/components/ui';
import { dbg, dbgError } from '@/lib/debug';
import { downloadModel, isModelName, saveModel } from '@/lib/files/local';
import { INJECT, MODEL_URL, nameFrom, PRINTABLES_HOME as HOME } from '@/lib/printables';
import { C, S, themedStyles, useTheme } from '@/theme/tokens';

export default function Printables() {
  useTheme();
  const web = useRef<WebView<object>>(null);
  const toast = useToast();
  const [nav, setNav] = useState<{ back: boolean; forward: boolean; title: string }>({
    back: false,
    forward: false,
    title: '',
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const userAgent = useRef<string | null>(null);
  const chunks = useRef(new Map<string, string[]>());
  const allowOnce = useRef(new Set<string>());

  const save = async (fn: () => Promise<{ name: string }>, label: string, onFail?: () => void) => {
    setBusy(label);
    try {
      const f = await fn();
      dbg('printables', `saved ${f.name}`);
      setSaved((n) => n + 1);
      toast.show(`Saved ${f.name}. It’s in your models.`);
    } catch (e) {
      dbgError('printables', 'download', e);
      if (onFail) onFail();
      else toast.show('The download didn’t get through. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const onShouldStart = (req: ShouldStartLoadRequest) => {
    const url = req.url;
    if (allowOnce.current.delete(url)) return true; // last resort: the WebView saves it to Downloads
    if (MODEL_URL.test(url) && /^https:/.test(url)) {
      // Fetched inside the page, which has the cookies the file server wants.
      const name = nameFrom(url);
      dbg('printables', `download ${name}`);
      setBusy(name);
      web.current?.injectJavaScript(`window.__bamlanGrab(${JSON.stringify(url)}, ${JSON.stringify(name)}); true;`);
      return false;
    }
    // Keep links to other sites out of BamLan: Printables only.
    if (/^https?:/.test(url) && !/^https:\/\/([a-z0-9-]+\.)*printables\.com\//i.test(url) && req.isTopFrame) {
      dbg('printables', `left out ${url.slice(0, 80)}`);
      toast.show('Only Printables opens here.');
      return false;
    }
    return true;
  };

  const onMessage = (e: WebViewMessageEvent) => {
    let m: {
      t: string;
      id?: string;
      name?: string;
      data?: string;
      last?: boolean;
      message?: string;
      url?: string;
      ua?: string;
    };
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.t === 'ua' && m.ua) userAgent.current = m.ua;
    else if (m.t === 'log' && m.message) dbg('printables', m.message);
    else if (m.t === 'chunk' && m.id) {
      const parts = chunks.current.get(m.id) ?? [];
      parts.push(m.data ?? '');
      chunks.current.set(m.id, parts);
      if (m.last) {
        chunks.current.delete(m.id);
        const name = m.name && isModelName(m.name) ? m.name : `${m.name || 'model'}.stl`;
        void save(() => saveModel(name, base64ToBytes(parts.join(''))), name);
      }
    } else if (m.t === 'fetchfail' && m.url) {
      // The page couldn't read it (cross-site rules): download it ourselves, as the browser.
      dbg('printables', `page fetch failed (${m.message}), downloading directly`);
      const url = m.url;
      const name = m.name && isModelName(m.name) ? m.name : nameFrom(url);
      const headers: Record<string, string> = { Referer: 'https://www.printables.com/' };
      if (userAgent.current) headers['User-Agent'] = userAgent.current;
      void save(
        () => downloadModel(url, name, headers),
        name,
        () => {
          // Refused again: let the WebView download it the browser way, into Downloads.
          dbg('printables', 'direct download refused too, handing it to the browser');
          allowOnce.current.add(url);
          web.current?.injectJavaScript(`location.href = ${JSON.stringify(url)}; true;`);
          toast.show('Saved to the phone’s Downloads. Open it with the folder button in Models.');
        },
      );
    } else if (m.t === 'error') {
      setBusy(null);
      toast.show(m.message ?? 'That didn’t work.');
    }
  };

  return (
    <View style={styles.screen}>
      <Header
        title="Printables"
        subtitle={
          <Txt v="small" color={C.muted} numberOfLines={1}>
            {busy ? `Downloading ${busy}…` : nav.title || 'Downloads go to your models'}
          </Txt>
        }
        close
        right={
          <View style={{ flexDirection: 'row' }}>
            {nav.back ? (
              <IconButton icon="arrow-left" label="Back a page" onPress={() => web.current?.goBack()} />
            ) : null}
            <IconButton
              icon="cube-outline"
              label={`Your models${saved ? `, ${saved} new` : ''}`}
              onPress={() => router.replace('/models')}
            />
          </View>
        }
      />
      {Platform.OS === 'web' ? (
        <View style={styles.center}>
          <Txt v="body" color={C.muted}>
            The Printables browser works in the Android app.
          </Txt>
        </View>
      ) : (
        <WebView<object>
          ref={web}
          source={{ uri: HOME }}
          style={{ flex: 1, backgroundColor: C.base }}
          injectedJavaScriptBeforeContentLoaded={INJECT}
          injectedJavaScript={INJECT}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStart}
          onNavigationStateChange={(n: WebViewNavigation) =>
            setNav({ back: n.canGoBack, forward: n.canGoForward, title: n.title ?? '' })
          }
          setSupportMultipleWindows={false}
          startInLoadingState
          renderLoading={() => (
            <View style={styles.center}>
              <ActivityIndicator color={C.muted} />
            </View>
          )}
        />
      )}
      <Toast msg={toast.msg} />
    </View>
  );
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.xl },
}));
