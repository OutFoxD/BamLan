# Play Console: App content answers

Play Console → Policy → App content. These are the answers that match what the app does today. If the app changes (analytics, ads, accounts, …), revisit them.

## Privacy policy

URL of the hosted `privacy-policy.html` (see `README.md` in this folder).

## App access

**All or some functionality is restricted** → add instructions:

> BamLan controls Bambu Lab 3D printers on the user's local network, so the full app needs such a printer on the same Wi-Fi. No login is needed. To review without a printer, tap **"Try the demo printer"** on the first screen: it opens a simulated printer with every screen and control (status, camera placeholder, pause/resume/stop, temperatures, fans, AMS, move).

## Ads

**No**, the app does not contain ads.

## Content rating (IARC questionnaire)

- Category: **All other app types** (utility / productivity)
- Violence, fear, sexuality, language, controlled substances, gambling: **No** to all
- Users can interact or exchange content with each other: **No**
- Shares the user's current physical location: **No**
- Allows purchases of digital goods: **No**
- Unrestricted internet / web browser: **No**

Expected rating: Everyone / PEGI 3 / USK 0.

## Target audience and content

- Target age groups: **18 and over** (the app controls hot, moving machinery and isn't made for children)
- Appeals to children: **No**

## Data safety

- Does your app collect or share any of the required user data types? **No**
  - Google counts data as "collected" when the app sends it off the phone. BamLan sends nothing to you or to any third party. The only things that leave the phone are the access code and print commands, and they go over TLS straight to the user's own printer on the local network. None of that is a Play "user data type" (name, email, location, contacts, photos, app activity, device IDs, …), so the answer is No.
  - Firmware checks and downloads (only on the Firmware screen) request Bambu Lab's public wiki, download page and download server. Those requests name only the printer model, carry no user data and go to Bambu Lab, not to you, so they don't change the answer.
  - This is your declaration to make. If Google's reviewers or the form's wording ever suggest otherwise, the fallback is to declare "Other user-generated content: collected, not shared, encrypted in transit, required for the app to work".
- The form then finishes with "No data collected" and "No data shared".

## Other declarations

- Government app: **No**
- Financial features: **None**
- Health: **None**
- News app: **No**
- COVID-19 contact tracing / status: **No**
- Advertising ID: **No** (the app doesn't use it)
- Exact alarms, special permissions: **none used**
- Foreground services:
  - **Data sync** (`FOREGROUND_SERVICE_DATA_SYNC`). Declaration: "When the user taps Copy on the Firmware screen, BamLan downloads the official firmware package from Bambu Lab and copies it to the user's own 3D printer's SD card over the local network (about 300 MB, several minutes). A foreground service with a progress notification keeps this user-started transfer running if the user switches to another app. It stops as soon as the copy finishes, fails or is cancelled." Video: tap Copy, switch apps, show the progress notification.
  - **Connected device** (`FOREGROUND_SERVICE_CONNECTED_DEVICE`, with `CHANGE_WIFI_MULTICAST_STATE`). Declaration: "While the user's own 3D printer on the local network is printing, BamLan stays connected to it so it can notify the user when the print finishes, fails, pauses or needs attention. The service shows the print's progress in a notification, runs only while a print is active, and stops when it ends. Users can turn it off in Settings." Video: start a print, leave the app, show the progress notification and the "print finished" notification.

## Permissions the release build asks for

From the merged Android manifest (checked with `expo prebuild`):

| Permission | Why |
| --- | --- |
| `INTERNET` | TCP/TLS connections to the printer on the LAN |
| `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE` | Discovery socket setup |
| `CHANGE_WIFI_MULTICAST_STATE` | Receiving printer announcements (multicast) |
| `VIBRATE` | Haptic feedback |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC` | Keeps a user-started firmware copy to the printer running in the background |
| `FOREGROUND_SERVICE_CONNECTED_DEVICE` | Stays connected to a printing printer in the background, for print notifications |
| `POST_NOTIFICATIONS` | Print notifications and progress (asked during a print or the first copy; optional) |
| `WAKE_LOCK` | Keeps the phone from sleeping mid-copy or while watching a print (held only then) |

Storage, overlay and microphone permissions that the toolchain adds by default are removed via `android.blockedPermissions` in `app.json`.

Not in the Play build: the GitHub builds (eas.json `preview` profile, `BAMLAN_SELF_UPDATE=1`) also ask for `REQUEST_INSTALL_PACKAGES` and update themselves from GitHub releases. Play doesn't allow that, so the `production` profile must never set `BAMLAN_SELF_UPDATE`. Check that the merged manifest of a Play build doesn't have it.
