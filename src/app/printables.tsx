/**
 * Printables.com in an in-app browser: the site as it is (Prusa's terms forbid scraping or
 * rebuilding their catalogue, so there's no API use). Model downloads (STL, 3MF and other
 * model files, EasyPrint's G-code) land in BamLan's models list: links are caught before
 * they load, files the page builds are read by the page script, and on Android every other
 * download the WebView starts comes here too (background.attachWebView) instead of going to
 * the phone's Downloads.
 */
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { WebView, WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import type { ShouldStartLoadRequest, WebViewNavigationEvent } from 'react-native-webview/lib/WebViewTypes';

import { background, type WebDownload } from '../../modules/bamlan-background';

import { Header, IconButton } from '@/components/Header';
import { Toast, useToast } from '@/components/Toast';
import { Txt } from '@/components/ui';
import { dbg, dbgError } from '@/lib/debug';
import { downloadModel, isModelName, saveModel } from '@/lib/files/local';
import {
  base64ToBytes,
  dataUrlBytes,
  guessName,
  INJECT,
  isPrintablesPage,
  MODEL_URL,
  nameFrom,
  PRINTABLES_HOME as HOME,
} from '@/lib/printables';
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
  /** Downloads come to onDownload (Android, once attached), not the phone's Downloads. */
  const listening = useRef(false);
  const attaching = useRef(false);
  /** What the WebView told us about downloads it started, by URL (cookies, name). */
  const started = useRef(new Map<string, WebDownload>());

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

  const onLoadStart = (e: WebViewNavigationEvent) => {
    if (Platform.OS !== 'android' || listening.current || attaching.current) return;
    const tag = (e.nativeEvent as { target?: number }).target;
    attaching.current = true;
    if (typeof tag !== 'number') {
      dbg('printables', 'no view tag: downloads go to the phone’s Downloads');
      return;
    }
    void background.attachWebView(tag, INJECT).then((r) => {
      attaching.current = false;
      listening.current = r.startsWith('downloads');
      dbg('printables', r);
    });
  };

  // A download the WebView started: a link that answered with a file, or a file the page
  // built (blob:/data:) that the page script didn't catch, e.g. from a frame.
  const onDownload = (d: WebDownload) => {
    const size = d.length >= 0 ? `${d.length} bytes` : 'size unknown';
    dbg(
      'printables',
      `browser download ${d.url.slice(0, 70)} (${d.mimetype || 'no type'}, ${size}${d.contentDisposition ? `, ${d.contentDisposition}` : ''})`,
    );
    const name = d.name || 'download';
    if (d.url.startsWith('data:')) {
      const bytes = dataUrlBytes(d.url);
      const n = bytes && guessName(name, bytes.subarray(0, 512));
      if (bytes && n) void save(() => saveModel(n, bytes), n);
      else toast.show('That download isn’t a model file.');
      return;
    }
    // blob: and https: are read inside the page, which made the blob and has the cookies the
    // file server wants; if it can't, fetchfail downloads it directly with these cookies.
    if (/^https?:/.test(d.url)) started.current.set(d.url, d);
    setBusy(name);
    web.current?.injectJavaScript(`window.__bamlanGrab(${JSON.stringify(d.url)}, ${JSON.stringify(name)}); true;`);
  };
  const downloadRef = useRef(onDownload);
  useEffect(() => {
    downloadRef.current = onDownload;
  });
  useEffect(() => background.onWebDownload((d) => downloadRef.current(d)), []);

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
    if (!/^https?:/.test(url)) return true;
    if (!isPrintablesPage(url)) {
      // Leaving Printables: a frame of EasyPrint, or a file served from elsewhere (a
      // download). Log it; at the top, fetch it as a possible file instead of leaving.
      dbg('printables', `${req.isTopFrame ? 'link' : 'frame'} to ${url.slice(0, 90)}`);
      if (req.isTopFrame) {
        setBusy('the file');
        web.current?.injectJavaScript(`window.__bamlanGrab(${JSON.stringify(url)}, ''); true;`);
        return false;
      }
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
        const bytes = base64ToBytes(parts.join(''));
        const name = guessName(m.name ?? '', bytes.subarray(0, 512));
        if (!name) {
          setBusy(null);
          toast.show('That link leads off Printables, so it doesn’t open here.');
        } else void save(() => saveModel(name, bytes), name);
      }
    } else if (m.t === 'fetchfail' && m.url) {
      const url = m.url;
      if (!/^https?:/.test(url)) {
        // A blob from a frame the main page can't read.
        setBusy(null);
        dbg('printables', `page couldn't read ${url.slice(0, 70)}: ${m.message}`);
        toast.show('BamLan couldn’t read that file from the page.');
        return;
      }
      // The page couldn't read it (cross-site rules): download it ourselves, as the browser.
      dbg('printables', `page fetch failed (${m.message}), downloading directly`);
      const d = started.current.get(url);
      started.current.delete(url);
      const name = m.name && isModelName(m.name) ? m.name : d && isModelName(d.name) ? d.name : 'download';
      const headers: Record<string, string> = { Referer: 'https://www.printables.com/' };
      const ua = d?.userAgent || userAgent.current;
      if (ua) headers['User-Agent'] = ua;
      if (d?.cookie) headers.Cookie = d.cookie;
      void save(
        () => downloadModel(url, name, headers, guessName),
        name,
        () => {
          if (listening.current) {
            // Downloads come back here, so the browser way below would only loop.
            toast.show('The download didn’t get through. Try again.');
            return;
          }
          // Refused again: let the WebView download it the browser way, into Downloads.
          dbg('printables', 'direct download refused too, handing it to the browser');
          allowOnce.current.add(url);
          web.current?.injectJavaScript(`location.href = ${JSON.stringify(url)}; true;`);
          toast.show('Saved to the phone’s Downloads. Open it with the folder button in Models.');
        },
      );
    } else if (m.t === 'notfile') {
      setBusy(null);
      dbg('printables', `not a file: ${m.url?.slice(0, 90)}`);
      toast.show('That link leads off Printables, so it doesn’t open here.');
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
          onLoadStart={onLoadStart}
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

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: C.base },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.xl },
}));
