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
import { C, S, themedStyles, useTheme } from '@/theme/tokens';

const HOME = 'https://www.printables.com/';
const MODEL_URL = /\.(stl|3mf|obj|step|stp|gcode|bgcode|zip)(\?|#|$)/i;

/**
 * Catches clicks on download links before the page acts on them: direct model files go
 * to onShouldStartLoadWithRequest anyway; blob: links (made in the page) are read here.
 */
const INJECT = `(function () {
  if (window.__bamlan) return; window.__bamlan = 1;
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.href || '';
    if (href.indexOf('blob:') === 0) {
      e.preventDefault(); e.stopPropagation();
      fetch(href).then(function (r) { return r.blob(); }).then(function (b) {
        if (b.size > 60 * 1024 * 1024) { post({ t: 'error', message: 'too big' }); return; }
        var fr = new FileReader();
        fr.onload = function () { post({ t: 'blob', name: a.download || 'model', data: String(fr.result).split(',')[1] }); };
        fr.readAsDataURL(b);
      });
    }
  }, true);
})(); true;`;

function nameFrom(url: string): string {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').pop() || '');
    return last || 'model';
  } catch {
    return 'model';
  }
}

export default function Printables() {
  useTheme();
  const web = useRef<WebView<object>>(null);
  const toast = useToast();
  const [nav, setNav] = useState<{ back: boolean; forward: boolean; title: string }>({ back: false, forward: false, title: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);

  const save = async (fn: () => Promise<{ name: string }>, label: string) => {
    setBusy(label);
    try {
      const f = await fn();
      dbg('printables', `saved ${f.name}`);
      setSaved((n) => n + 1);
      toast.show(`Saved ${f.name}`);
    } catch (e) {
      dbgError('printables', 'download', e);
      toast.show('The download didn’t get through. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const onShouldStart = (req: ShouldStartLoadRequest) => {
    const url = req.url;
    if (MODEL_URL.test(url) && /^https:/.test(url)) {
      const name = nameFrom(url);
      dbg('printables', `download ${name}`);
      void save(() => downloadModel(url, isModelName(name) ? name : `${name}.stl`), name);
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
    let m: { t: string; name?: string; data?: string; message?: string };
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.t === 'blob' && m.data) {
      const name = m.name && isModelName(m.name) ? m.name : `${m.name || 'model'}.stl`;
      void save(() => saveModel(name, base64ToBytes(m.data!)), name);
    } else if (m.t === 'error') toast.show('That file is too big to save here.');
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
            {nav.back ? <IconButton icon="arrow-left" label="Back a page" onPress={() => web.current?.goBack()} /> : null}
            <IconButton icon="cube-outline" label={`Your models${saved ? `, ${saved} new` : ''}`} onPress={() => router.replace('/models')} />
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
          injectedJavaScript={INJECT}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStart}
          onNavigationStateChange={(n: WebViewNavigation) => setNav({ back: n.canGoBack, forward: n.canGoForward, title: n.title ?? '' })}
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
