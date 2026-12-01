This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## BamLan project notes

- Needs a development build. `react-native-tcp-socket` (raw TLS to the printer) and `react-native-webview` (camera decoding) are native modules, so Expo Go won't work.
- Camera: our own RTSP client (`src/lib/camera/rtsp.ts`) + a WebView that decodes H.264 with WebCodecs. WebCodecs needs a secure context, so the WebView's `baseUrl` must stay `https://…`.
- Controls use holds (`src/lib/bambu/holds.ts`): a new value stays on screen until the printer reports it or the hold times out. Send every command with the matching hold.
- Web (`npm run web`) only runs the demo printer. `src/lib/net/tls.web.ts` and `src/components/camera/CameraView.web.tsx` are the web stubs.
- `npx expo install` and `expo lint` auto-setup need api.expo.dev. If that's unreachable, take versions from `node_modules/expo/bundledNativeModules.json` and `npm install` them.
- Protocol tests: `npm run test:protocol` spins up an aedes MQTT broker behind TLS that answers like a printer. `npm run test:camera` uses a GStreamer RTSPS server as a fake X1 camera. Run them after touching anything in `src/lib/`.
- Never commit a real access code or serial. Tests and placeholders use dummy values.
- Branding: `branding/make_logo.py` generates the logo SVGs and all icon PNGs (`assets/`, `store/graphics/icon-512.png`). Edit the script, not the PNGs.
- Licenses: after adding or removing dependencies, run `npm run licenses` to refresh `src/generated/licenses.json` (shown on the About screen).
- Store material lives in `store/`. Keep `store/play-console-answers.md` in sync if the app starts collecting data, adds permissions, ads or accounts.
- Discovery: `src/lib/discovery/` (SSDP on UDP 2021 via react-native-udp; `udp.web.ts` stub on web). `npm run test:discovery`.
- APK size: arm64 only, R8 + resource shrinking, and `react-native.config.js` excludes Reanimated/Worklets/Gesture Handler from autolinking because nothing in the bundle uses them. Before adding a library that needs one of those, remove it from that file. When adding a native module without its own ProGuard rules, add keep rules under `extraProguardRules` in `app.json`.
- Per-model capabilities (fans, chamber sensor/heater, heater limits, enclosed, bed slinger) live in `src/lib/bambu/models.ts`. The UI hides what a model doesn't have; unknown models show everything. `npm run test:features` covers this plus preheat, filament load/unload and chamber warm-up commands.
- The printer screen follows the job state: while printing it shows speed; otherwise preheat, chamber warm-up, filament loading and Move. Foldable panels (`Section`) remember their state.
- Themes: `src/theme/tokens.ts` holds the palettes (Methane from the "Catch the methane waves" shirt, Graphite, Lake, Paper), picked in Settings and saved by `src/store/appearance.ts`. `C` is mutated in place on a change, so read colours while rendering: use `themedStyles(() => ({...}))` instead of `StyleSheet.create`, and call `useTheme()` in every screen (React Navigation doesn't re-render screens on its own). The logo (`branding/make_logo.py`) uses the Methane palette.
- Import icons as `@expo/vector-icons/MaterialCommunityIcons` and Google fonts per weight (`@expo-google-fonts/barlow/400Regular`). Importing a package root bundles every icon set or font weight into the APK.
- Web demo: `npm run web-demo -- ../project-portfolio/bamlan` builds the demo for protofox.at/bamlan (OutFoxD/Project-Portfolio, GitHub Pages + Jekyll). The script renames `_`-prefixed files Jekyll would drop and adds copies of index.html for reloadable routes. Commit and push that repo to publish.
- FTPS to the SD card: `src/lib/net/ftps.ts`, tested with `npm run test:ftps` (vsftpd, needs root). X1/P1 need TLS session reuse on data connections, done by our patch of react-native-tcp-socket in `patches/` (applied by patch-package on postinstall). See HANDOVER.md for the firmware/SD card work in progress.
- SD card: always go through `sdCardFor(link)` (`src/store/sdcard.ts`): printers allow few FTP sessions, so each printer has one shared, idle-closing connection (`src/lib/bambu/sdcard.ts`, `npm run test:sdcard`). The demo printer gets `DemoSdCard`.
- Firmware: `src/lib/bambu/firmware.ts` (parsers and rules, `npm run test:firmware`), `src/app/firmware.tsx`. bambulab.com blocks plain fetches, so its download data is read in a hidden WebView (`FirmwareCatalog`); the wiki is fetched directly. The app only goes online on the Firmware screen, plus the update check in GitHub builds; the privacy texts in `store/` and About say so. Keep it that way, or update them.
- Phone files (`expo-file-system`, `expo-sharing`) live behind `src/lib/files/local.ts`, with a `.web.ts` stub. Don't import those packages elsewhere.
- Debug log: `src/lib/debug.ts` (`dbg(tag, text)`, `dbgError`), shown in Settings > Debug log (`src/app/debug.tsx`, shareable as text, in memory only). Log connection steps, protocol replies and errors with it whenever you touch networking code. Access codes and serials are masked automatically (`addSecret`; `PASS` lines always); `npm run test:debug` checks that. Error screens link to it.
- FTPS TLS sessions: Android (Conscrypt) caches every session per host:port and offers the oldest, and the printer runs each FTP login in its own process. So each login gets its own TLS session cache (`sessionGroup` in the tcp-socket patch, `ftpsOpeners` in `src/lib/net/tls.ts`), shared only with its data connections. `npm run test:ftps` reproduces the old failure with tickets off.
- SD card modes: the data mode that worked is saved per printer (`src/store/sdcard.ts`) and tried first. Fast-failing modes (`clear`, 522) are tried before ones that fail by going silent; probes give up after `PROBE_MS`. The open steps are shown on the SD card screen (`subscribeStatus`).
- Firmware copies run in `src/store/firmwareCopy.ts`, not in the screen: leaving the Firmware screen or opening another printer doesn't stop them. Progress shows on the printer screen and in the printer list.
- Background work: `modules/bamlan-background` is a local Expo module (Android only): foreground services `transfer` (dataSync, firmware copies, `src/store/firmwareCopy.ts`) and `monitor` (connectedDevice, watching prints), notifications with a photo and a `bamlan://` link, `keyframeToJpeg` (MediaCodec) for X1/H2 camera stills, and a headless JS task that keeps RN timers running while a service runs (RN pauses them in the background otherwise). On web/iOS every call is a no-op. Play Console needs both foreground-service declarations (`store/play-console-answers.md`).
- Print notifications: `src/lib/bambu/printEvents.ts` (pure, `npm run test:events`) decides what's worth one; `src/store/printWatch.ts` follows the printers, posts them (photo via `src/lib/camera/snapshot.ts`) and keeps printers with a running job connected in the background (`printers.keepInBackground`). Settings live in `src/store/notifySettings.ts`. The demo printer never notifies.
- Printer messages: `src/lib/bambu/messages.ts` turns print errors ("0300_8015") and HMS codes into Bambu's own English texts, per model where they differ. The table `src/generated/printerMessages.json` comes from ha-bambulab (MIT, credited on About); `npm run printer-messages` refreshes it. Use it wherever a code would be shown.
- Versions: run `npm run bump` (patch +1 in app.json) before every EAS build and commit it, so each build has its own version. It shows in Android's app info, at the bottom of Settings, on About and in the Debug log, with the git commit (`extra.commit` from `app.config.js`). EAS counts the build number up on its own.
- Builds without Expo's quota: `.github/workflows/android-apk.yml` runs `eas build --local` on GitHub Actions (manual: Actions > Android APK > Run workflow, or `gh workflow run android-apk.yml`). Needs the `EXPO_TOKEN` repo secret; uses the same Expo-managed signing key; publishes the APK as a prerelease `BamLan <version>`. Bump the version first.
- Connection state on the printer screen: `ConnectionBanner` is the one place that says connected or not (with the time of the shown data, the next try and "Try now" → `link.reconnectNow()`). While not connected the panels are greyed out and not tappable, and the camera is off (`CameraView` `connected`); the camera also stops when the app isn't on screen (`useAppActive`). Coming back to the app calls `reconnectNow()` on every link. `H264Camera` drops all frames while the WebView decoder is behind, keyframes too, so nothing replays fast-forward.
- Spool colour: tap a spool > Colour opens `FilamentColorSheet`: palette, hue/saturation/brightness strips (plain Views and responder props, no gradient or picker library), hex, and on Android the camera picture (tap to sample, plus suggested colours) via `background.sampleColor` / `dominantColors` (Kotlin `ColorSampler`). The picture comes from the live view (`liveStill`, registered by `H264Camera`/`JpegCamera`), else a snapshot (`src/store/cameraStill.ts`). Saving sends `setTrayFilament` (`ams_filament_setting`, keeps the slot's preset, type and temperatures) with `hold.trayColor`, so swatches and the progress column change at once. Bambu-tagged spools can't be edited.
- App updates (GitHub builds only): `src/store/appUpdate.ts` checks `api.github.com` releases on start and on resume after 6 h, picks the newest APK (`src/lib/update/releases.ts`, `npm run test:update`; prereleases count), downloads it with Android's DownloadManager (Kotlin `UpdateDownloads.kt`; keeps going in the background, progress in the system notification, the download id kept in prefs across restarts, polled while the app runs; size and GitHub's sha256 digest checked) and installs it via a PackageInstaller session (Kotlin `Updater.kt`) once the app is on screen and no firmware copy runs; Android confirms. Needs "Install unknown apps" for BamLan, asked once per start. Only builds with `BAMLAN_SELF_UPDATE=1` (eas.json `preview` profile and the GitHub workflow) get `extra.selfUpdate` and the install permissions; never set it for Play builds. Release notes are the commit subjects since the previous `v*` tag, shown in Settings > App updates, so write commit subjects for users.
- Job filament colour: X1 printers unload at the end of a print and on stop (`tray_now` 255), and a run-out pause leaves nothing loaded. `src/lib/bambu/jobFilament.ts` remembers per printer which tray each job printed from (saved in prefs by `src/store/printers.ts`) and falls back to the printer's `tray_tar` / `tray_pre`; both links run every report through `applyJobFilament`. Use `filamentColor(p)` / `progressColor(snap)` for anything in the filament's colour, not `activeTray`. `npm run test:filament` covers every job state; the demo unloads at the end like an X1.
- Activity outside a print: after a print the job state stays FINISH/FAILED while the printer loads or unloads filament, so `normalize` reads `ams_status` (high byte main state, low byte step; `CHANGE_STEPS`) and, for printers without an AMS, stage 22/24 only while the nozzle is heated, into `p.activity`. The job panel and the list show it instead of the last job. Print errors: `printErrorPlace(p, hmsLevel)` decides job panel vs. the alerts at the top vs. hidden (an HMS message of the same module says it already; "cancelled" during a later load); `jobColor` only turns red for errors about the job.
- Models, Printables, slicing (experimental, A1 mini only): `src/app/models.tsx` lists models kept in documents/models (`listModels`, `downloadModel`, `pickModel` in `local.ts`); `src/app/printables.tsx` is printables.com in a WebView (normal site use only: Prusa's terms forbid scraping, so no API) that catches model downloads in `onShouldStartLoadWithRequest` (and blob: links via injected JS) instead of letting the WebView save to Downloads. `src/app/slice.tsx` slices with Kiri:Moto (MIT, grid.space) in a hidden WebView (`KiriEngine`) whose page has `https://grid.space/kiri/` as base URL, so the engine module and its workers load same-origin from grid.space (nothing bundled; about 9 MB if we ever bundle it). Settings and our own A1 mini start/end G-code: `src/lib/slicer/kiri.ts` (never copy Bambu Studio/OrcaSlicer profiles: AGPL). `checkGcode` must pass before sending. A1 printers only start projects, so the G-code is packed as .gcode.3mf (`gcode3mf.ts`: plate_1.gcode + md5 + slice_info.config with printer_model_id N1), copied to the SD card root and started with `cmd.projectFile(name, title, true)` (`file:///sdcard/…`). 3MF models become one STL (`mesh.ts`); a 3MF already sliced for the A1 mini can be printed as it is. `npm run test:slicer`. To test the engine without grid.space: clone GridSpace/grid-apps, `npm i --ignore-scripts`, `npm run webpack-three && npm run webpack-zip && npm run webpack-pgcs && npm run webpack-qjs && node bin/esbuild.config.mjs prod`, then serve `src/pack/kiri-{eng,work,pool}.js` at `/lib/kiri/run/{engine,worker,minion}.js`, `src/` at `/lib/`, and `kiriPage()` at `/kiri/bamlan.html`.
