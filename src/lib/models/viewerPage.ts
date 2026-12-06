/**
 * The 3D preview's page (WebGL2, no libraries): the mesh comes as 16-bit grid positions
 * (preview.ts) in base64 chunks, faces are flat-shaded from screen derivatives (no normals
 * needed, both sides lit, since STL normals can't be trusted), a 10 mm grid lies under the
 * model. One finger turns, two fingers zoom and move, a double tap resets; mouse drag and
 * wheel do the same (tests). Messages to the app: ready, shown, error.
 * `npm run test:models` drives it in Chromium.
 */
export function viewerPage(): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent;touch-action:none}canvas{display:block;width:100%;height:100%}</style>
</head><body><canvas id="c"></canvas><script>
(function () {
  var post = function (m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) { (window.__msgs = window.__msgs || []).push(m); } };
  window.addEventListener('error', function (e) { post({ t: 'error', message: String(e.message || e) }); });
  var canvas = document.getElementById('c');
  canvas.addEventListener('webglcontextlost', function () { post({ t: 'error', message: 'webgl context lost' }); });
  var gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) { post({ t: 'error', message: 'no webgl2' }); return; }

  function shader(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs) {
    var p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  var meshProg, lineProg;
  try {
    meshProg = program(
      '#version 300 es\\nin vec3 aQ; uniform vec3 uMin; uniform vec3 uCell; uniform mat4 uV; uniform mat4 uP; out vec3 vPos;' +
      'void main(){ vec4 v = uV * vec4(uMin + aQ * uCell, 1.0); vPos = v.xyz; gl_Position = uP * v; }',
      '#version 300 es\\nprecision highp float; in vec3 vPos; uniform vec3 uColor; out vec4 o;' +
      'void main(){ vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos))); if (n.z < 0.0) n = -n;' +
      ' vec3 l1 = normalize(vec3(-0.45, 0.65, 0.6)); vec3 l2 = normalize(vec3(0.7, -0.2, 0.5));' +
      ' float d = 0.34 + 0.56 * max(dot(n, l1), 0.0) + 0.16 * max(dot(n, l2), 0.0);' +
      ' vec3 h = normalize(l1 + vec3(0.0, 0.0, 1.0)); float s = pow(max(dot(n, h), 0.0), 40.0) * 0.18;' +
      ' o = vec4(min(uColor * d + s, 1.0), 1.0); }'
    );
    lineProg = program(
      '#version 300 es\\nin vec3 aP; uniform mat4 uV; uniform mat4 uP; void main(){ gl_Position = uP * uV * vec4(aP, 1.0); }',
      '#version 300 es\\nprecision mediump float; uniform vec4 uColor; out vec4 o; void main(){ o = uColor; }'
    );
  } catch (e) { post({ t: 'error', message: String(e && e.message || e) }); return; }

  var meshBuf = gl.createBuffer(), lineBuf = gl.createBuffer(), meshCount = 0, lineCount = 0;
  var info = null, color = [0.9, 0.53, 0.35], lineColor = [0.5, 0.5, 0.5, 0.5];
  var yaw, pitch, dist, target, home;
  var chunks = [];

  function hex(c) { var h = c.replace('#', ''); return [0, 2, 4].map(function (i) { return parseInt(h.substr(i, 2), 16) / 255; }); }

  window.__chunk = function (b64) { chunks.push(b64); };
  window.__show = function (m) {
    try {
      var bin = atob(chunks.join('')); chunks = [];
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var q = new Uint16Array(bytes.buffer, 0, bytes.length >> 1);
      info = m; meshCount = q.length / 3;
      color = hex(m.color); var lc = hex(m.line); lineColor = [lc[0], lc[1], lc[2], 0.55];
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuf); gl.bufferData(gl.ARRAY_BUFFER, q, gl.STATIC_DRAW);
      buildPlate(m);
      var cx = m.min[0] + m.size[0] / 2, cy = m.min[1] + m.size[1] / 2, cz = m.min[2] + m.size[2] / 2;
      var r = Math.max(Math.hypot(m.size[0], m.size[1], m.size[2]) / 2, 1);
      home = { yaw: -2.18, pitch: 0.5, dist: r / Math.sin(FOV / 2) * 1.08, target: [cx, cy, cz] };
      reset();
      post({ t: 'shown', triangles: meshCount / 3, w: canvas.clientWidth, h: canvas.clientHeight });
    } catch (e) { post({ t: 'error', message: String(e && e.message || e) }); }
  };

  function buildPlate(m) {
    var z = m.min[2];
    var cx = m.min[0] + m.size[0] / 2, cy = m.min[1] + m.size[1] / 2;
    var half = Math.max(30, Math.ceil((Math.max(m.size[0], m.size[1]) / 2 + 15) / 10) * 10);
    var x0 = Math.round(cx / 10) * 10 - half, y0 = Math.round(cy / 10) * 10 - half, pts = [];
    for (var v = 0; v <= 2 * half; v += 10) {
      pts.push(x0 + v, y0, z, x0 + v, y0 + 2 * half, z, x0, y0 + v, z, x0 + 2 * half, y0 + v, z);
    }
    lineCount = pts.length / 3;
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
  }

  var FOV = 35 * Math.PI / 180;
  function reset() { yaw = home.yaw; pitch = home.pitch; dist = home.dist; target = home.target.slice(); draw(); }

  function lookAt(e, t) {
    var f = norm([t[0] - e[0], t[1] - e[1], t[2] - e[2]]);
    var s = norm(cross(f, [0, 0, 1])); var u = cross(s, f);
    return [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0,
      -dot(s, e), -dot(u, e), dot(f, e), 1];
  }
  function persp(aspect, near, far) {
    var f = 1 / Math.tan(FOV / 2);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
  }
  function norm(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function eye() {
    return [target[0] + dist * Math.cos(pitch) * Math.cos(yaw), target[1] + dist * Math.cos(pitch) * Math.sin(yaw), target[2] + dist * Math.sin(pitch)];
  }

  var pending = false;
  function draw() { if (!pending) { pending = true; requestAnimationFrame(frame); } }
  function frame() {
    pending = false;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!info) return;
    var V = lookAt(eye(), target), P = persp(w / Math.max(h, 1), dist * 0.01, dist * 20);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(lineProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uV'), false, V);
    gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uP'), false, P);
    gl.uniform4fv(gl.getUniformLocation(lineProg, 'uColor'), lineColor);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    var lp = gl.getAttribLocation(lineProg, 'aP'); gl.enableVertexAttribArray(lp);
    gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
    gl.depthMask(false); gl.drawArrays(gl.LINES, 0, lineCount); gl.depthMask(true);
    gl.disableVertexAttribArray(lp); gl.disable(gl.BLEND);
    gl.useProgram(meshProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uV'), false, V);
    gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uP'), false, P);
    gl.uniform3fv(gl.getUniformLocation(meshProg, 'uMin'), info.min);
    gl.uniform3fv(gl.getUniformLocation(meshProg, 'uCell'), info.cell);
    gl.uniform3fv(gl.getUniformLocation(meshProg, 'uColor'), color);
    gl.bindBuffer(gl.ARRAY_BUFFER, meshBuf);
    var mq = gl.getAttribLocation(meshProg, 'aQ'); gl.enableVertexAttribArray(mq);
    gl.vertexAttribPointer(mq, 3, gl.UNSIGNED_SHORT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, meshCount);
    gl.disableVertexAttribArray(mq);
  }
  window.addEventListener('resize', draw);

  // ---- gestures
  function rotate(dx, dy) {
    yaw -= dx * 0.009; pitch = Math.max(-1.45, Math.min(1.53, pitch + dy * 0.009)); draw();
  }
  function zoom(f) { dist = Math.max(home ? home.dist * 0.08 : 1, Math.min(home ? home.dist * 6 : 1e4, dist * f)); draw(); }
  function pan(dx, dy) {
    var e = eye(), f = norm([target[0] - e[0], target[1] - e[1], target[2] - e[2]]);
    var s = norm(cross(f, [0, 0, 1])), u = cross(s, f);
    var k = dist * Math.tan(FOV / 2) * 2 / Math.max(canvas.clientHeight, 1);
    for (var i = 0; i < 3; i++) target[i] += (-dx * s[i] + dy * u[i]) * k;
    draw();
  }
  var touches = null, lastTap = 0;
  function snap(ev) {
    var t = ev.touches, a = { x: t[0].clientX, y: t[0].clientY, n: t.length };
    if (t.length > 1) { a.x2 = t[1].clientX; a.y2 = t[1].clientY; a.d = Math.hypot(a.x2 - a.x, a.y2 - a.y); a.mx = (a.x + a.x2) / 2; a.my = (a.y + a.y2) / 2; }
    return a;
  }
  canvas.addEventListener('touchstart', function (ev) {
    ev.preventDefault();
    if (ev.touches.length === 1) {
      var now = Date.now(); if (now - lastTap < 300 && home) { reset(); lastTap = 0; } else lastTap = now;
    }
    touches = snap(ev);
  }, { passive: false });
  canvas.addEventListener('touchmove', function (ev) {
    ev.preventDefault(); if (!touches || !info) return;
    var c = snap(ev);
    if (c.n === 1 && touches.n === 1) rotate(c.x - touches.x, c.y - touches.y);
    else if (c.n > 1 && touches.n > 1) { zoom(touches.d / Math.max(c.d, 1)); pan(c.mx - touches.mx, c.my - touches.my); }
    touches = c;
  }, { passive: false });
  canvas.addEventListener('touchend', function (ev) { touches = ev.touches.length ? snap(ev) : null; });
  var mouse = null;
  canvas.addEventListener('mousedown', function (ev) { mouse = { x: ev.clientX, y: ev.clientY }; });
  window.addEventListener('mousemove', function (ev) {
    if (!mouse || !info) return;
    if (ev.shiftKey) pan(ev.clientX - mouse.x, ev.clientY - mouse.y); else rotate(ev.clientX - mouse.x, ev.clientY - mouse.y);
    mouse = { x: ev.clientX, y: ev.clientY };
  });
  window.addEventListener('mouseup', function () { mouse = null; });
  canvas.addEventListener('wheel', function (ev) { ev.preventDefault(); if (info) zoom(Math.exp(ev.deltaY * 0.001)); }, { passive: false });
  canvas.addEventListener('dblclick', function () { if (home) reset(); });

  post({ t: 'ready' });
})();
</script></body></html>`;
}
