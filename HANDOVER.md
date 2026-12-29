# BamLan handover (2026-12-01)

Read AGENTS.md first: project rules, commands, and notes on every subsystem. This file is
the work in progress and how to continue it.

## How to work on this repo
- Repo: github.com/OutFoxD/BamLan (public, PolyForm Noncommercial 1.0.0). Clone, `npm ci`.
- Checks: `npx tsc --noEmit`, `npx expo lint`, and the `npm run test:*` suites (protocol, features,
  events, update, filament, debug, firmware, sdcard; ftps needs root + vsftpd).
- Every build: `npm run bump`, commit, push, then
  `gh workflow run android-apk.yml -R OutFoxD/BamLan --ref main` (GitHub Actions runs
  `eas build --local`, about 8 min, publishes a prerelease `vX.Y.Z` with the APK). Don't use EAS
  cloud builds: the free plan's quota is used up until Dec 1 each month. The installed app updates
  itself from those releases (Settings > App updates).
- Never commit real access codes or serials. Commits end with the Co-Authored-By and
  Claude-Session lines the session gives you.
- The user's printers: X1C ("MoFo") and A1 mini. Phone on Android. They test every build and send
  screenshots; reply in short, plain words.
- Kotlin can't be compiled in the sandbox (Maven is blocked); the GitHub build is the first real
  compile. Read Kotlin twice before pushing.
- Visual checks: `npm run web-demo -- /tmp/site/bamlan`, serve `/tmp/site` on a port, drive it with
  Playwright (`/opt/npm-tools/node_modules/playwright`). Add the demo printer first by clicking
  "demo printer" on `/bamlan/`, then open `/bamlan/printer/demo`.

## Current task (asked 2026-12-01 19:24)
1. Stuck filament load: Retry / "It comes out of the nozzle: continue" / Stop loading on the
   loading panel (`ActivityPanel` in `src/components/JobPanel.tsx`), commands `cmd.amsControl`
   ('resume' | 'done' | 'abort') and `cmd.clearPrintError` (clean_print_error + uiop) in
   `src/lib/bambu/commands.ts`; the demo answers ams_control. Status: see the checklist below.
2. Printables in an in-app browser: printables.com in a WebView (normal use of the site; Prusa's
   terms forbid scraping or rebuilding their catalogue, so no API use), catch model downloads
   (STL/3MF) into the app, then Slice (A1 mini) or Share.
3. Basic Kiri:Moto (MIT, grid.space) slicing for the A1 mini: STL in, G-code out, upload to the
   SD card over FTPS, start with MQTT. Our own start/end G-code (Bambu Studio / OrcaSlicer
   profiles are AGPL: don't copy them). Marked experimental.
4. Build, then tell the user what to test.

### Checklist (tick as you go)
- [x] 1 stuck-load fix (commit ab51b72)
- [x] 2 Printables browser (`src/app/printables.tsx`, models list `src/app/models.tsx`)
- [x] 3 Kiri:Moto A1 mini (`src/app/slice.tsx`, `src/lib/slicer/*`, `src/components/KiriEngine.tsx`)
- [x] 4 build: v1.1.11 released (APK 16.4 MB); waiting for the user's test results (see "Untested on hardware")

### 2026-12-01 20:30 feedback and fixes (1.1.12)
- Printables STL download got HTTP 403 (our own download, outside the browser); EasyPrint's
  G-code never arrived (made in the page as a blob). Now fetched inside the page; see AGENTS.
- New: print ready-made G-code (EasyPrint can slice for the A1 mini and X1C) from Models.
- The A1 mini was unreachable (EHOSTUNREACH at 192.168.188.130): off or a new IP.

### 2026-12-29 helper security review (1.1.17)
- Asked to check the helper for attack surfaces. 1.1.16's helper (already released) had:
  DNS rebinding accepted (own-page check trusted Origin == Host), any localhost page
  trusted, an open TCP relay to any port on the LAN and loopback (fake Redis answered),
  UDP on any port, and a crash from one bad UDP message (port 99999). All fixed and each
  kept as a test in test/bridge.test.ts (see AGENTS > BamLan helper > Security). Also: log
  line injection, WebSocket size/fragment limits, connection limits, static-file hardening,
  X-Frame-Options, a frame guard in the web app, checksums for the Node runtimes.
- Open, for the user to decide: protofox.at hosts other projects and a CDN script (Leaflet
  from unpkg) on the same origin, so they share BamLan's trust (helper access, access codes
  in localStorage). A subdomain (bamlan.protofox.at, its own Pages site + CNAME) would
  isolate it; then the helper's default origin should become that subdomain only.

### 2026-12-29 browser version + helper, AMS HT (1.1.16)
- Asked: host the app on protofox.at so it works on the desktop in the same network. Browsers
  can't open the printers' TLS/UDP, so: the BamLan helper (bridge/, see AGENTS) on Windows,
  Linux or Docker ("both" was the answer: on the PC and on always-on devices). Tested here:
  `npm run test:bridge` (TLS, MQTT, FTPS with require_ssl_reuse, UDP, safety) and the built
  web app in Chromium against a fake printer through the helper. Untested: Windows exe on a
  real PC (SmartScreen, Chrome's Local Network Access prompt from protofox.at), Docker on a
  Pi, discovery through the helper on a real network, the X1C camera in the browser.
- The desktop layout is the phone column centred (max 720 px). A real wide layout (camera
  beside the controls) would be the next step for desktop.
- AMS HT showed as "AMS 129": units are 128–135, one slot, tray number = unit id. Fixed with
  trayNumber/amsName (test in features).

### 2026-12-06 22:21 open with BamLan (1.1.15)
- 1.1.14 on the phone: thumbnails worked (61k triangles in 434 ms), preview sent. The user
  wants BamLan as a standalone STL viewer (Open with / Share from file managers) and said
  the Models folder button didn't work: Expo's picked File.name is the content:// link's
  last segment (msf%3A123…), so picks were saved without .stl and hidden by listModels.
  Fixed (see AGENTS). Untested on hardware: which file managers offer BamLan for .3mf
  (MIME types vary), Share from messengers, a launch by intent while the app is closed.

### 2026-12-06 3D preview and thumbnails (1.1.14)
- Asked for an STL/3MF previewer and thumbnails. Done without new libraries (see AGENTS:
  "3D preview and thumbnails"). Tested in Node and Chromium only; on a phone check: the
  preview of a big Printables STL (time to show, memory), WebGL2 in the phone's WebView,
  thumbnails while scrolling (parsing a big STL blocks the JS thread for a moment; the
  rasterizer pauses every 40k triangles, the parser doesn't), tinted thumbnails in Paper.
- G-code files still open the slice screen (no toolpath preview); their thumbnails come
  from the file.

### 2026-12-02 12:15 feedback and fixes (1.1.13)
- STL downloads work now. EasyPrint's "G-Code" button still saved nothing (the cloud icon the
  user saw is EasyPrint's project save). In Brave the same button opens Android's normal
  download dialog (1.07 MB, the model's name), so it's a plain browser download, which
  react-native-webview's handler sent to DownloadManager / public Downloads (or dropped, for
  blob:). 1.1.13 replaces that handler (`WebDownloads.kt`, see AGENTS) and runs the page
  script in every frame. The log line `browser download …` shows the URL type, MIME type,
  size and Content-Disposition: check it if G-code still doesn't arrive.
- Slicing shows a progress bar (Kiri's slice/prepare/export updates, `progress()` in
  `kiriPage()`; the slice screen's `SlicingPanel`).

### Untested on hardware (ask the user, read the Debug log tags `printables`, `slicer`)
- Printables download catching: navigations to model files (`onShouldStartLoadWithRequest`) and
  blob: links. If downloads still land in the phone's Downloads, log the URLs Printables uses
  and widen `MODEL_URL` or the injected script. "Download all" gives a .zip: not unpacked yet.
- The engine loading from grid.space inside the WebView (module + workers same-origin via
  baseUrl). If it fails, the Slice button stays on "Loading the slicer…" and the log says why.
- The A1 mini accepting our minimal .gcode.3mf via project_file (`file:///sdcard/<name>`).
  If it refuses: try `ftp:///<name>`, then a fuller slice_info.config / model_settings.config.
  The MQTT reply to project_file isn't logged yet (connection.ts drops command acks): log it.
- Our start G-code: G28 with the nozzle at 140°, no G29 levelling, no wipe. Watch first layers.

### Next ideas (asked for by the user)
- Prusa pre-sliced G-code → A1 mini: Printables often has G-code for the Prusa MINI (same
  180 mm bed). Hard-coded conversion: drop Prusa's start/end (between `; printing object` style
  markers or before the first `;LAYER_CHANGE`), replace with `A1MINI_START`/`A1MINI_END`,
  remove Prusa-only commands (M862.x, M555, M201-M205 limits are fine, M900 linear advance
  K for Bowden → drop), shorten retractions (MINI Bowden ~3.2 mm → 0.8 mm: rewrite `G1 E-…` /
  `G1 E…` pairs), keep coordinates. Only for files whose header says Prusa MINI; `.bgcode` is
  binary (heatshrink/meatpack blocks) and needs a decoder first. Then pack with `packGcode3mf`.
- More printers (X1C, P1S): profiles in `kiri.ts`, url `ftp:///` in `projectFile`.
- Bundle the Kiri engine (≈9 MB raw) for offline slicing, if grid.space is unreliable.

### Usage so far
This session (one long conversation since Nov 28) built the whole app. The 2026-12-01 task
(items 1–3) took roughly 120 tool calls. A fresh session needs about 30–50k tokens just to
read AGENTS.md, this file and the files it touches.

## Open questions for the user
- An "Always" watching mode (connected to idle printers in the background)? Never answered.
- The hosted privacy policy needs re-hosting with the current `store/privacy-policy.html`.
