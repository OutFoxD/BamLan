/**
 * The page inside the camera WebView (in browsers: an iframe, see DecoderView.web.tsx):
 * decodes H.264 with WebCodecs (hardware decoder on Android/iOS) and paints frames onto a
 * canvas.
 *
 * In:  'C<codec>'            configure the decoder
 *      'K<base64>' / 'D<base64>'  key / delta access unit (Annex-B)
 *      'S'                  send the current picture
 * Out: JSON {t:'ready'} | {t:'stat',decoded,recv,queue} | {t:'size',w,h} | {t:'error',m}
 *      | {t:'still', d: JPEG data URI or null}
 *
 * WebCodecs only exists in secure contexts, so load this with an https baseUrl (in
 * browsers: the page itself must be https or localhost).
 */
export const DECODER_HTML = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>
html,body{margin:0;height:100%;background:#131218;overflow:hidden}
canvas{width:100%;height:100%;object-fit:contain;display:block}
</style></head>
<body><canvas id="c" width="16" height="9"></canvas>
<script>
(function(){
  var canvas = document.getElementById('c');
  var ctx = canvas.getContext('2d');
  var decoder = null, codec = null, needKey = true, decoded = 0, recv = 0, errors = 0, ts = 0, lastW = 0, lastH = 0;
  var inApp = !!window.ReactNativeWebView;
  function post(o){ var s = JSON.stringify(o); if (inApp) window.ReactNativeWebView.postMessage(s); else if (window.__out) window.__out(s); else if (window.parent !== window) window.parent.postMessage({ bamlanDecoder: s }, '*'); }
  function fail(m){ post({t:'error', m:m}); }
  function b64(s){ var bin = atob(s), u = new Uint8Array(bin.length); for (var i=0;i<bin.length;i++) u[i] = bin.charCodeAt(i); return u; }
  function output(frame){
    try {
      var w = frame.displayWidth, h = frame.displayHeight;
      if (w !== lastW || h !== lastH) { canvas.width = w; canvas.height = h; lastW = w; lastH = h; post({t:'size', w:w, h:h}); }
      ctx.drawImage(frame, 0, 0, w, h);
      decoded++; errors = 0;
    } finally { frame.close(); }
  }
  function make(){
    decoder = new VideoDecoder({ output: output, error: function(e){
      needKey = true; try { decoder.close(); } catch(_){} decoder = null;
      if (++errors > 3) { fail('The video decoder keeps failing: ' + (e && e.message || e)); return; }
      if (codec) configure(codec);
    } });
  }
  function configure(c){
    codec = c; needKey = true;
    if (typeof VideoDecoder === 'undefined') {
      fail(inApp || window.isSecureContext
        ? 'This phone can\\u2019t decode the camera video (no WebCodecs in its WebView). Updating Android System WebView may help.'
        : 'Browsers only decode this camera\\u2019s video on https pages or on the helper\\u2019s own computer. Open protofox.at/bamlan for the camera.');
      return;
    }
    var tries = [c, 'avc1.640028', 'avc1.4d401f', 'avc1.42e01f'];
    (function next(i){
      if (i >= tries.length) { fail('This phone has no decoder for the camera video (' + c + ')'); return; }
      var cfg = { codec: tries[i], optimizeForLatency: true };
      VideoDecoder.isConfigSupported(cfg).then(function(r){
        if (!r.supported) return next(i + 1);
        if (!decoder || decoder.state === 'closed') make();
        decoder.configure(cfg);
      }, function(){ next(i + 1); });
    })(0);
  }
  function onMessage(e){
    var d = e.data; if (typeof d !== 'string' || !d.length) return;
    var kind = d.charAt(0);
    if (kind === 'C') { configure(d.slice(1)); return; }
    if (kind === 'S') { var url = null; try { if (decoded > 0) url = canvas.toDataURL('image/jpeg', 0.9); } catch (_) {} post({t:'still', d: url}); return; }
    if (kind !== 'K' && kind !== 'D') return;
    recv++;
    if (!decoder || decoder.state !== 'configured') { needKey = true; return; }
    var key = kind === 'K';
    if (needKey && !key) return;
    if (!key && decoder.decodeQueueSize > 8) { needKey = true; return; }  // falling behind: skip to next keyframe
    needKey = false;
    ts += 66666;
    try { decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: ts, data: b64(d.slice(1)) })); }
    catch (err) { needKey = true; }
  }
  document.addEventListener('message', onMessage);
  window.addEventListener('message', onMessage);
  setInterval(function(){ post({t:'stat', decoded: decoded, recv: recv, queue: decoder ? decoder.decodeQueueSize : 0}); }, 300);
  post({t:'ready'});
})();
</script></body></html>`;
