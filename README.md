# BamLan

A clean, ad-free phone app for Bambu Lab printers in **LAN-only mode**. It talks to the printer directly over your Wi-Fi: no cloud, no account.

- Live status: progress, layers, time left and ETA, current step, and printer errors in Bambu's own words (HMS messages link to the Bambu wiki)
- Camera: X1 / P2 / H2 (RTSPS, hardware-decoded) and P1 / A1 (JPEG stream), with full screen
- Controls: pause, resume, stop, chamber light, speed profile, nozzle and bed temperature, fans, jog and home, extrude and retract
- AMS: spool colours, material, remaining filament, humidity. Change a spool's colour from a palette, sliders or hex, or pick it from the camera picture (tap the filament, or take a colour BamLan finds in the picture); it's written to the printer
- Finds printers on your Wi-Fi by itself (you only type the access code), and follows them when their IP changes
- Firmware updates in LAN mode: checks Bambu Lab for the newest version and copies the offline package to the printer's microSD card (X1, X1E, P1, A1 series), then you start the update on the printer
- SD card browser: timelapses and print files, open, share or delete them
- Notifications (Android): print finished with a camera photo, failed or stopped, paused with the reason, the printer needs attention, lost connection, first layer done. While a print runs, BamLan stays connected in the background and shows the progress in a notification.
- Updates itself (APK from GitHub releases): checks on start, downloads a newer version and hands it to Android's installer. Can be turned off in Settings. Not in Play Store builds.
- Several printers at once, plus a built-in demo printer
- On a computer: the same app in a browser at **https://protofox.at/bamlan**, with the small **BamLan helper** running on your network (Windows, Linux, Raspberry Pi or Docker) to reach the printers. See [bridge/README.md](bridge/README.md).
- Models (experimental): browse Printables in the app and keep downloaded STL/3MF files, or open them from the phone; slice them for the A1 mini with Kiri:Moto (runs on the phone, loaded from grid.space) and start the print. Our own simple start G-code: no bed levelling or nozzle wipe yet.

Built with Expo SDK 58, Expo Router and TypeScript.

## Printer setup

On the printer's screen:

1. Turn on **LAN Only** mode and note the **access code** (8 characters) shown with it.
2. Turn on **Developer Mode** (only on newer firmware; the switch appears below LAN Only). Without it, the printer only accepts signed commands, so the status may show but the controls won't work.
3. X1 / P2 / H2: turn on **LAN Mode Liveview** for the camera.
4. Note the **IP address** and **serial number**. A fixed IP (DHCP reservation in your router) saves headaches.

## Running it

Expo Go **can't** run this app: the printer only speaks MQTT over raw TLS (port 8883, self-signed certificate) and Expo Go has no raw sockets. Use a development build instead. It's the same workflow, you just build the app shell once.

```bash
npm install

# Option A: build in the cloud, then install the APK on your phone
npx eas-cli@latest build -p android --profile development

# Option B: build locally (needs Android Studio / SDK, phone connected via USB)
npx expo run:android

# then, for hot reload like Expo Go:
npm start
```

A standalone APK that doesn't need the dev server: `npx eas-cli@latest build -p android --profile preview`, or run the **Android APK** workflow on GitHub Actions (`.github/workflows/android-apk.yml`, needs an `EXPO_TOKEN` secret), which publishes the APK as a release. Run `npm run bump` first so each build has its own version.

### Building the APK on your own computer

`eas build --local` runs the same build as the GitHub workflow and signs it with the app's Expo-managed key, so the APK installs over one from GitHub. It needs Linux or macOS; on Windows use WSL2 (`wsl --install -d Ubuntu-24.04`) and keep the clone in the Linux home folder, not under `/mnt/c`.

1. JDK 17, Node 22 and git (`sudo apt install -y openjdk-17-jdk-headless unzip git curl`, Node from NodeSource).
2. Android SDK: unzip "Command line tools only" from developer.android.com/studio to `~/android/cmdline-tools/latest`, set `ANDROID_HOME=$HOME/android` and add `$ANDROID_HOME/cmdline-tools/latest/bin` to `PATH`, then `yes | sdkmanager --licenses && sdkmanager "platform-tools" "ndk;27.1.12297006"`.
3. `npm ci`, `npx eas-cli@latest login`, `npm run bump` (commit and push it), then:

```bash
npx eas-cli@latest build -p android --profile preview --local --output bamlan.apk
```

The first build downloads about 3 GB (NDK, Gradle libraries); later ones reuse them. A local APK isn't published, so other phones only update to it once the same version is released on GitHub.

`npm run web` opens a browser preview that only runs the demo printer, since browsers have no raw sockets either.

## How it talks to the printer

| What | How |
| --- | --- |
| Status and commands | MQTT 3.1.1 over TLS, port 8883. User `bblp`, password is the access code. Subscribe `device/<serial>/report`, publish to `device/<serial>/request`. |
| X1 / P2 / H2 camera | `rtsps://bblp:<code>@<ip>:322/streaming/live/1` |
| P1 / A1 camera | TLS on port 6000: an 80-byte auth packet, then 16-byte header + JPEG frames |
| Discovery | Printers announce themselves (SSDP-style `NOTIFY`, serial in `USN`, model code in `DevModel.bambu.com`) to UDP 2021 by broadcast and multicast 239.255.255.250; they also answer `M-SEARCH`. |

The MQTT client is a small hand-written one (`src/lib/net/mqtt.ts`) on top of `react-native-tcp-socket`, with certificate checks off for the printer's self-signed cert. X1 printers send full reports; P1 and A1 send deltas, which `src/lib/bambu/state.ts` merges.

The camera doesn't use a native video player. For X1 / P2 / H2 the app runs its own small RTSP client (`src/lib/camera/rtsp.ts`: TLS, Basic/Digest auth, RTP over TCP, H.264 depacketizing) and hands the frames to a WebView that decodes them with the phone's hardware decoder through WebCodecs (`src/lib/camera/decoderHtml.ts`). P1 / A1 use the JPEG stream.

Camera modes, per printer in its settings:

- **Auto**: the right stream for the model.
- **Custom URL**: any `rtsp://` or `rtsps://` H.264 stream, e.g. a go2rtc or mediamtx restream.
- **Off**

## Project layout

```
src/app/            screens (Expo Router): printer list, printer detail, add/edit
src/components/     UI: job panel, camera, temps, fans, AMS, jog, sheets
src/lib/net/        byte helpers, minimal MQTT client, TLS sockets (+ web stub)
src/lib/bambu/      models, commands, report merging/normalising, connection, demo printer
src/lib/camera/     P1/A1 JPEG stream
src/store/          saved printers (AsyncStorage) + access codes (SecureStore)
test/               protocol tests against a fake TLS "printer"
```

## Checks

```bash
npm run typecheck
npx expo lint
npm run test:protocol   # MQTT client + connection + parsing against a TLS MQTT broker posing as a printer
npm run test:camera     # RTSP client against a GStreamer RTSPS server posing as an X1 camera
npm run test:discovery  # announcement parsing + discovery against a fake printer on UDP
npm run test:features   # per-model controls, preheat, filament and warm-up commands
npm run test:firmware   # firmware versions, wiki/download-page parsing, when an SD update is allowed
npm run test:sdcard     # shared SD card connection against an in-process FTP server, demo card
npm run test:ftps       # FTPS client against vsftpd set up like a printer (needs root and vsftpd)
npm run test:bridge     # the BamLan helper with the browser side: TLS, MQTT, FTPS session reuse (vsftpd, root), UDP, safety
```

`test:camera` needs `python3.12`, `python3-gi`, `gir1.2-gst-rtsp-server-1.0` and the GStreamer good/ugly plugins (`apt install …` on Debian/Ubuntu).

## Not done yet

- Reprint from SD card (the FTPS client is there now; starting a print from a file is not)
- Firmware for H2 printers: they update from a USB stick, which the app can't write to. The Firmware screen links to the download instead.
- Notifications for prints started while BamLan is closed (it only keeps watching printers that were already printing when you left the app)
- Second nozzle on the H2D, AMS slot controls (load, unload, edit filament)
- iOS builds but is untested. Discovery on iOS also needs Apple's multicast networking entitlement.
- Android builds are 64-bit ARM only (`expo-build-properties` → `buildArchs`), which covers current phones but not old 32-bit ones or x86 emulators.

## Keeping the APK small

- 64-bit ARM only, native libraries compressed (`useLegacyPackaging`).
- R8 code shrinking and resource shrinking in release builds, with keep rules for the socket and WebView modules (`app.json` → `expo-build-properties`).
- `react-native.config.js` leaves out Reanimated, Worklets and Gesture Handler. expo-router installs them, but the app's release bundle never loads them. Remove an entry there if you start using one.
- No native video player: the camera decodes through the system WebView.
- Android 17: once the app targets SDK 37 it must request `ACCESS_LOCAL_NETWORK` at runtime. Expo SDK 58 targets 36, which still has LAN access implicitly.

## Publishing

`store/` has everything for Google Play: listing texts (English and German), icon, feature graphic, screenshots, privacy policy and the answers for Play Console's App content section. Start with `store/README.md`. The logo is generated by `branding/make_logo.py`.

## Legal

BamLan is an independent project. It is not made, endorsed, sponsored or supported by Bambu Lab. "Bambu Lab" and the printer model names are trademarks of their owner and are used only to describe compatibility. The app is provided as is, without warranty.

Protocol details are thanks to the community reverse-engineering in [ha-bambulab](https://github.com/greghesp/ha-bambulab) and [OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI).

## License

BamLan is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You can use, change and share it for any noncommercial purpose: personal and hobby use, research, teaching, and use by charities, schools and public institutions. Selling it, or using it in a commercial product or service, needs permission from [protofox.at](https://protofox.at).

Parts that come from others keep their own licenses: the npm packages (listed with their licenses on the app's About screen), the patch to `react-native-tcp-socket` (MIT, like the package), and the printer message texts in `src/generated/printerMessages.json`, Bambu Lab's texts as collected by ha-bambulab (MIT).

