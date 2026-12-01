/**
 * The Printables browser's page script and URL helpers (pure, `npm run test:printables`).
 * See src/app/printables.tsx.
 */

export const PRINTABLES_HOME = 'https://www.printables.com/';
export const MODEL_URL = /\.(stl|3mf|obj|step|stp|gcode|bgcode|zip)(\?|#|$)/i;

export function nameFrom(url: string): string {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').pop() || '');
    return last || 'model';
  } catch {
    return 'model';
  }
}

/**
 * Runs in the page (before its own scripts, and again after load): downloads are fetched
 * inside the page, with the page's cookies and identity (Printables' file server refuses
 * requests from outside the browser), and files the page builds itself (blob: links, like
 * EasyPrint's G-code) are read from the page. Everything goes back as base64 chunks.
 */
export const INJECT = `(function () {
  if (window.__bamlan) return; window.__bamlan = 1;
  var post = function (m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} };
  var MODEL = /\\.(stl|3mf|obj|step|stp|gcode|bgcode|zip)(\\?|#|$)/i;
  var blobs = {};
  var create = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    var u = create.apply(this, arguments);
    try { if (obj instanceof Blob) blobs[u] = obj; } catch (e) {}
    return u;
  };
  var nameOf = function (u) {
    try { return decodeURIComponent(new URL(u, location.href).pathname.split('/').pop()) || 'model'; } catch (e) { return 'model'; }
  };
  var send = function (blob, name) {
    if (blob.size > 100 * 1024 * 1024) { post({ t: 'error', message: 'That file is too big to save here.' }); return; }
    var fr = new FileReader();
    fr.onload = function () {
      var s = String(fr.result); var data = s.slice(s.indexOf(',') + 1);
      var id = Math.random().toString(36).slice(2); var N = 256 * 1024;
      for (var i = 0; i < data.length || i === 0; i += N) post({ t: 'chunk', id: id, name: name, data: data.slice(i, i + N), last: i + N >= data.length });
    };
    fr.readAsDataURL(blob);
  };
  var grab = function (url, name) {
    name = name || nameOf(url);
    post({ t: 'log', message: 'grab ' + name + ' from ' + String(url).slice(0, 60) });
    if (String(url).indexOf('blob:') === 0 && blobs[url]) { send(blobs[url], name); return; }
    fetch(url, { credentials: 'include' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(function (b) { send(b, name); })
      .catch(function (e) { post({ t: 'fetchfail', url: String(url), name: name, message: String((e && e.message) || e) }); });
  };
  window.__bamlanGrab = grab;
  var isDownload = function (a) {
    var h = a.href || '';
    return h.indexOf('blob:') === 0 || h.indexOf('data:') === 0 || a.hasAttribute('download') || MODEL.test(h);
  };
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (isDownload(this)) { grab(this.href, this.download); return; }
    return click.apply(this, arguments);
  };
  var dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (ev) {
    if (this instanceof HTMLAnchorElement && ev && ev.type === 'click' && isDownload(this)) { grab(this.href, this.download); return false; }
    return dispatch.apply(this, arguments);
  };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && isDownload(a)) { e.preventDefault(); e.stopPropagation(); grab(a.href, a.download); }
  }, true);
  var open = window.open;
  window.open = function (u) {
    var s = String(u || '');
    if (s.indexOf('blob:') === 0 || MODEL.test(s)) { grab(s); return null; }
    return open.apply(this, arguments);
  };
  post({ t: 'ua', ua: navigator.userAgent });
})(); true;`;
