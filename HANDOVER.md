# BamLan handover (2026-11-28, second session)

Read AGENTS.md first (project rules, build/test commands, gotchas). This file is the
state of the work in progress.

## Shipped on main
- Per-model controls, preheat, filament load/unload, X1C chamber warm-up, state-based printer screen.
- Colour themes (Methane/Graphite/Lake/Paper) + Settings screen, filament accents switch (off by default).
- Credits on About (protofox.at, Claude).
- Web demo at https://protofox.at/bamlan (`npm run web-demo -- ../project-portfolio/bamlan`, then push OutFoxD/Project-Portfolio).
- Last EAS preview build: 560fd702-9d0c-4f6d-8fad-b8331437f6bd (expo.dev, project @outfoxd/bamlan).

## On branch `ftps-sd-firmware`: written, NOT yet built or checked with the real toolchain

The second session had no network for npm, so there is no `node_modules`: no `tsc` against the
real Expo/React Native types, no `expo lint`, no web export, no EAS build. What did run:
`test:features`, `test:firmware`, `test:sdcard`, `test:discovery` (all pass), and `tsc --strict`
over all of `src/` with hand-written stub types for the RN/Expo modules (catches mistakes between
our own modules, not wrong Expo APIs).

### Done
- FTPS client + session-reuse patch (first session, see below).
- `src/lib/bambu/firmware.ts` (pure, tested in `test/firmware.test.ts`): model → firmware key
  (x1, x1e, p1, p2s, a1, a1-mini, h2d, h2d-pro, h2s, h2c), version compare, wiki release-history
  parser (`id="h-01090100-20251024"` anchors, fallback "01.09.01.00 (20251024)" text), download-page
  parser (`printerMap[key].versions[]` → version, url, release_notes_en → plain text, release_time),
  merge of both, file name from URL, `sdUpdateBlocker` (printing, no card, minimum firmware, H2 = USB).
- `src/lib/bambu/sdcard.ts` (tested in `test/sdcard.test.ts` against an in-process FTP server):
  `FtpsSdCard` = one FTP session per printer, reused, QUIT after 20 s idle, reopened once for
  listings if the printer dropped it; remembers the working data mode per printer. `DemoSdCard` for
  the demo printer. Path helpers, file kinds, MIME types, error texts.
- `src/store/sdcard.ts` (`sdCardFor(link)`), `src/store/firmware.ts` (wiki fetch, last-seen latest
  version per model in AsyncStorage for the badge, demo releases).
- `src/lib/files/local.ts` (+ `.web.ts` stub): firmware download with `File.createDownloadTask`
  into cache/firmware (kept until the next package, marker file `<name>.complete-<bytes>`),
  chunked reader for the upload, SD file copies in cache/sd/<printer>/…, open (`File.preview`) /
  share (expo-sharing).
- `src/components/FirmwareCatalog.tsx` (+ `.web.tsx`): hidden 2×2 px WebView on
  bambulab.com/en/support/firmware-download/all; injected script waits for `__NEXT_DATA__`, takes
  `printerMap[key]` from the page or fetches `/_next/data/{buildId}/en/support/firmware-download/{key}.json`,
  posts it back. Stays quiet on a browser-check page (it reloads and the script runs again). 45 s timeout.
- `src/app/firmware.tsx` (`/firmware?id=`): installed vs newest, release notes, then
  download → free-space check → re-check not printing → upload to SD root under the original file
  name → list to verify the size → instructions (Settings › Firmware › update from SD card, 10–20 min).
  Cancel, keep-awake, partial upload deleted on failure. H2 / P2S: link to the download page instead.
- `src/app/files.tsx` (`/files?id=&path=`): folders first then newest files, pull to refresh,
  free space, sheet per file with Open / Share or save / Delete (confirm; disabled while printing).
  Folders open as new routes, so back works.
- Printer screen → Printer details: "Firmware" row (badge "Update" from the last check) and
  "SD card" row. The printer screen never goes online itself; only the Firmware screen does.
- Routes registered in `_layout.tsx`, `web-demo.mjs` makes copies for `/firmware` and `/files`.
- Privacy texts updated (About, store/privacy-policy.md/.html, listings, play-console-answers):
  the app now goes online on the Firmware screen. **Re-host the HTML policy** wherever it lives.

### Next session (with network)
1. `npm ci` (runs patch-package), then `npx tsc --noEmit` and `npx expo lint`. Expect a few fixes:
   Expo APIs were taken from the SDK 58 docs, not from types. Ones to check first:
   `new Directory(Paths.cache, ...parts)`, `Directory.delete()`, `File.createDownloadTask(url, file, { signal, onProgress })`,
   `file.canPreview()` / `file.preview({ mimeType, title })`, `FileHandle.readBytes/writeBytes`,
   `file.writeSync(new Uint8Array(0))`, typed routes for `/firmware` and `/files`.
2. All tests: `test:protocol`, `test:camera`, `test:discovery`, `test:features`, `test:firmware`,
   `test:sdcard`, and `test:ftps` (root + `apt install vsftpd`).
3. `npm run web`, open the demo printer → Printer details → Firmware and SD card. The demo job is
   printing, so the copy button is blocked until it finishes or you stop it (that's intended).
4. Web demo republish, merge into main, EAS preview build (`npx eas-cli@latest build -p android --profile preview`).
   The build is the first compile of the Java patch in `patches/`.
5. On a real printer: the wiki parser (anchor format), the catalog WebView getting past the
   browser check, the download file name, the printer seeing the package, A1 data mode.

## First session: FTPS layer
- `src/lib/net/ftps.ts`: implicit-FTPS client (login, PASV, LIST/CWD, RETR, STOR, DELE, AVBL), stall watchdogs,
  data modes `tls` (session reuse, X1/P1/H2) / `plain` / `clear` (A1 series), `FtpsClient.open(cfg, dataModesFor(model))`
  tries modes in order. `npm run test:ftps` runs it against a real vsftpd configured like a printer
  (require_ssl_reuse) - all 6 tests pass (needs `apt install vsftpd`, root).
- `patches/react-native-tcp-socket+6.4.3.patch` (patch-package, runs on postinstall): shared blind SSLContext
  (session cache), `sessionPort`/`sessionHost` TLS options (plain connect, then TLS layered and keyed to the
  control port, so data connections resume the control session), `maxTls12`, 4 worker threads.
  NOT yet compiled - the next EAS build will show if the Java is right.
- `src/lib/net/tls.ts`: socket wrapper buffers early data, `writeAsync`/`end` for backpressure, `ftpsOpeners`.
- Installed: expo-file-system, expo-sharing, patch-package (run `npm run licenses` after adding more).

Reference (AGPL, read only, don't copy code): github.com/maziggy/bambuddy - backend/app/services/firmware_check.py,
firmware_update.py, bambu_ftp.py.
