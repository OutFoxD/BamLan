# BamLan handover (2026-11-28)

Read AGENTS.md first (project rules, build/test commands, gotchas). This file is the
state of the work in progress.

## Shipped on main
- Per-model controls, preheat, filament load/unload, X1C chamber warm-up, state-based printer screen.
- Colour themes (Methane/Graphite/Lake/Paper) + Settings screen, filament accents switch (off by default).
- Credits on About (protofox.at, Claude).
- Web demo at https://protofox.at/bamlan (`npm run web-demo -- ../project-portfolio/bamlan`, then push OutFoxD/Project-Portfolio).
- Last EAS preview build: 560fd702-9d0c-4f6d-8fad-b8331437f6bd (expo.dev, project @outfoxd/bamlan).

## In progress on branch `ftps-sd-firmware`
Goal: firmware updates in LAN mode + SD card browser, both over the printer's FTPS (port 990, user bblp, password = access code).

Done and tested:
- `src/lib/net/ftps.ts`: implicit-FTPS client (login, PASV, LIST/CWD, RETR, STOR, DELE, AVBL), stall watchdogs,
  data modes `tls` (session reuse, X1/P1/H2) / `plain` / `clear` (A1 series), `FtpsClient.open(cfg, dataModesFor(model))`
  tries modes in order. `npm run test:ftps` runs it against a real vsftpd configured like a printer
  (require_ssl_reuse) - all 6 tests pass (needs `apt install vsftpd`, root).
- `patches/react-native-tcp-socket+6.4.3.patch` (patch-package, runs on postinstall): shared blind SSLContext
  (session cache), `sessionPort`/`sessionHost` TLS options (plain connect, then TLS layered and keyed to the
  control port, so data connections resume the control session), `maxTls12`, 4 worker threads.
  NOT yet compiled - the next EAS build will show if the Java is right.
- `src/lib/net/tls.ts`: socket wrapper buffers early data, `writeAsync`/`end` for backpressure, `ftpsOpeners`.
- Installed: expo-file-system, expo-sharing, patch-package (run `npm run licenses` before committing more).

Still to do:
1. Firmware screen (`src/app/firmware.tsx?id=`):
   - Version check: wiki release history, headings `id="h-01030000-20260303"` (or no dash), e.g.
     /en/x1/manual/X1-X1C-firmware-release-history, /en/p1/manual/p1p-firmware-release-history,
     /en/a1/manual/a1-firmware-release-history, /en/a1-mini/manual/a1-mini-firmware-release-history.
   - Download URLs: bambulab.com is behind a Cloudflare TLS-fingerprint check, so load
     https://bambulab.com/en/support/firmware-download/all in a hidden WebView, read buildId from __NEXT_DATA__,
     fetch `/_next/data/{buildId}/en/support/firmware-download/{key}.json` in the page ->
     pageProps.printerMap[key].versions[] {version, url, release_notes_en, release_time}.
     Keys: x1, x1e, p1, a1, a1-mini, p2s, h2d, h2s, h2c.
   - Download with `File.createDownloadTask` (expo-file-system), keep the original file name (don't rename/unzip),
     upload to SD root with FtpsClient.upload (128 KB chunks via FileHandle.readBytes), keep screen awake.
   - Then the user taps Settings > Firmware > Update from SD card on the printer (no known remote trigger).
   - Minimum firmware for SD updates: X1 01.08.02.00, X1E 01.01.02.00, P1 01.07.00.00, A1/A1 mini 01.04.00.00.
     H2 series uses a USB stick. Block while printing; needs an SD card (p.sdcard).
2. SD card browser (`src/app/files.tsx?id=`): folders first, timelapse/ etc., download with progress to
   Paths.cache, open (File.preview) / share (expo-sharing), delete with confirm. One shared FTP connection per
   printer (printers limit sessions), serialize ops, close when idle.
3. Demo versions of both for web (fake files/progress), entry rows in the printer screen (Printer details:
   firmware row with "update available" badge, "SD card" row).
4. typecheck, lint, all tests, web demo republish, merge to main, EAS preview build, check the Java patch compiles.

Reference (AGPL, read only, don't copy code): github.com/maziggy/bambuddy - backend/app/services/firmware_check.py,
firmware_update.py, bambu_ftp.py.
