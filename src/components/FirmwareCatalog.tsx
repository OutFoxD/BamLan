import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { CATALOG_PAGE, FirmwareKey } from '@/lib/bambu/firmware';
import { dbg } from '@/lib/debug';

export type CatalogResult = { entry: unknown } | { error: string };

const TIMEOUT_MS = 45_000;

/**
 * Reads Bambu Lab's firmware download data from inside an invisible WebView.
 * bambulab.com checks that it's talking to a real browser, so a plain fetch
 * from the app is turned away; a WebView passes like any phone browser.
 *
 * The page is a Next.js app: its build id gives the URL of the data the
 * download page itself loads, `printerMap[key].versions[]`.
 */
export function FirmwareCatalog({ fwKey, onResult }: { fwKey: FirmwareKey; onResult: (r: CatalogResult) => void }) {
  const done = useRef(false);
  const report = useRef(onResult);
  useEffect(() => {
    report.current = onResult;
  });
  const finish = (r: CatalogResult) => {
    if (done.current) return;
    done.current = true;
    dbg('firmware', 'catalog ' + ('error' in r ? `error: ${r.error}` : 'received'));
    report.current(r);
  };

  useEffect(() => {
    const t = setTimeout(() => finish({ error: 'Bambu Lab’s download page took too long' }), TIMEOUT_MS);
    return () => clearTimeout(t);
     
  }, []);

  const script = useMemo(() => catalogScript(fwKey), [fwKey]);

  const onMessage = (e: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(e.nativeEvent.data);
      if (msg?.bamlan !== 'catalog') return;
      finish(msg.error ? { error: String(msg.error) } : { entry: msg.entry });
    } catch {
      // not ours
    }
  };

  return (
    <View style={styles.hidden} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      <WebView<object>
        source={{ uri: CATALOG_PAGE }}
        injectedJavaScript={script}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        // A browser check may answer 403 first and then reload the real page; wait for that.
        onLoadStart={(e) => dbg('firmware', `catalog page loading: ${e.nativeEvent.url}`)}
        onLoadEnd={(e) => dbg('firmware', `catalog page loaded: ${e.nativeEvent.url}, title "${e.nativeEvent.title}"`)}
        onHttpError={(e) => dbg('firmware', `catalog page HTTP ${e.nativeEvent.statusCode}: ${e.nativeEvent.url}`)}
        onError={(e) => {
          dbg('firmware', `catalog page error: ${e.nativeEvent.description}`);
          finish({ error: 'Couldn’t open Bambu Lab’s download page' });
        }}
        setSupportMultipleWindows={false}
        mediaPlaybackRequiresUserAction
        style={styles.web}
      />
    </View>
  );
}

/**
 * Runs in the page after each load. Waits for Next.js data, then posts the
 * entry for this model. On a browser-check page it stays quiet: that page
 * reloads into the real one, and this script runs again there.
 */
function catalogScript(key: FirmwareKey): string {
  return `(function () {
  var KEY = ${JSON.stringify(key)};
  function send(o) { o.bamlan = 'catalog'; window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
  function nextData() {
    if (window.__NEXT_DATA__) return window.__NEXT_DATA__;
    var el = document.getElementById('__NEXT_DATA__');
    try { return el ? JSON.parse(el.textContent) : null; } catch (e) { return null; }
  }
  function pick(map) {
    if (!map || typeof map !== 'object') return null;
    if (map[KEY]) return map[KEY];
    var keys = Object.keys(map);
    return keys.length === 1 ? map[keys[0]] : null;
  }
  var tries = 0;
  function go() {
    var nd = nextData();
    if (!nd || !nd.buildId) {
      if (++tries < 40) setTimeout(go, 500);
      return;
    }
    var props = nd.props && nd.props.pageProps;
    var here = pick(props && props.printerMap);
    if (here && here.versions) return send({ entry: here });
    fetch('/_next/data/' + nd.buildId + '/en/support/firmware-download/' + KEY + '.json', { credentials: 'include' })
      .then(function (r) { if (!r.ok) throw new Error('The download page answered ' + r.status); return r.json(); })
      .then(function (j) {
        var entry = pick(j && j.pageProps && j.pageProps.printerMap);
        if (!entry) throw new Error('No firmware listed for this printer');
        send({ entry: entry });
      })
      .catch(function (e) { send({ error: String(e && e.message || e) }); });
  }
  go();
})();
true;`;
}

const styles = StyleSheet.create({
  // Rendered but out of sight: a zero-size WebView may never load.
  hidden: { position: 'absolute', left: 0, top: 0, width: 2, height: 2, opacity: 0, overflow: 'hidden' },
  web: { width: 320, height: 480 },
});
