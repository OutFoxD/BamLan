# BamLan privacy policy

_Last updated: 1 December 2026_

> Before publishing: replace **{{DEVELOPER_NAME}}** and **{{CONTACT_EMAIL}}**, then host this page at a public URL (see `store/README.md`). `privacy-policy.html` is the same text as a ready-to-host page.

## Who is responsible

BamLan is a hobby project by {{DEVELOPER_NAME}}. Contact: {{CONTACT_EMAIL}}.

## The short version

BamLan does not collect, send or sell any personal data. There are no accounts, no analytics, no advertising, no crash reporting and no servers of ours. The app talks to the 3D printers you add, directly on your local network. It only goes online when you open a printer's Firmware screen, to look up and download firmware from Bambu Lab. Copies downloaded from GitHub also check GitHub for updates of BamLan. Opening Printables or slicing a model also goes online (see below).

## What the app stores, and where

Everything stays on your phone:

- For each printer you add: the name you give it, its IP address, serial number, model and camera setting. These are stored in the app's private storage.
- The printer's access code. It is stored in Android's encrypted storage (backed by the Android Keystore).

You can delete this data at any time by removing the printer in the app or by uninstalling the app.

## Network connections

- BamLan connects only to the printers you add (or that announce themselves on your local network), using your local network.
- To find printers, the app listens for the announcements Bambu Lab printers send on your local network and sends a search request on it. These messages never leave your local network.
- When you tap a printer message (HMS code), the app opens the matching page of Bambu Lab's public wiki in your browser. That website is run by Bambu Lab under its own privacy policy.
- When you open a printer's Firmware screen, the app looks up the newest firmware for that printer model on Bambu Lab's public wiki (wiki.bambulab.com) and firmware download page (bambulab.com, read in a hidden in-app browser view). If you then choose to copy an update to the printer, it downloads the firmware package from Bambu Lab's download server. These requests name only the printer model; they don't include your printer's serial number, access code or anything about you. Like any website, Bambu Lab sees your internet address. These services are run by Bambu Lab under its own privacy policy.
- Copies of BamLan downloaded from GitHub (not the Google Play version) check GitHub's public release list (api.github.com) for a newer version of BamLan when the app starts, and download it from GitHub if there is one. These requests contain nothing about you or your printers. Like any website, GitHub sees your internet address; GitHub is run by GitHub, Inc. under its own privacy statement. You can turn this off in the app's Settings.
- When you open Printables in BamLan, the app shows the Printables.com website, run by Prusa Research, in an in-app browser. Prusa Research sees what any browser would show it, including your account if you log in there, under its own privacy policy. Models you download are saved on your phone.
- When you slice a model, the app loads the Kiri:Moto slicer program from grid.space, run by Grid.Space. The model and the slicing stay on your phone; like any website, grid.space sees your internet address.
- Files you open or share from the printer's SD card are downloaded from the printer over your local network into the app's cache on your phone.

The app does not contact any other server on the internet.

## Permissions

- **Network access:** to connect to your printers on your local network.
- **Wi-Fi and network state, Wi-Fi multicast:** to find printers on your local network.
- **Vibration:** for short haptic feedback when you tap controls.
- **Notifications and background work:** while one of your printers prints, BamLan can stay connected to it in the background and notify you when the print finishes, fails, pauses or needs attention, with a photo from the printer's own camera. A firmware copy to your printer keeps going in the background the same way. Both show a notification while they run, talk only to your printer on your local network, and stop when the print or copy ends. Photos stay on your phone. You can turn this off in Settings.
- **Install apps (GitHub version only):** to install BamLan's own updates. Android asks you to allow this once, and to confirm each update.

## Data shared with third parties

None. Google Play, which you install the app through, may collect data under Google's own privacy policy. The developer receives only the anonymous, aggregated statistics that Google Play Console shows to every developer.

## Children

BamLan is not directed at children.

## Your rights

Because the developer does not receive any personal data from the app, there is nothing the developer could look up, correct or delete. If you have questions, contact {{CONTACT_EMAIL}}.

## Changes

If this policy changes, the new version will be published at the same address with a new date.

---

# Datenschutzerklärung (Deutsch)

_Stand: 1. Dezember 2026_

**Verantwortlich:** {{DEVELOPER_NAME}}, Kontakt: {{CONTACT_EMAIL}}. BamLan ist ein privates Hobbyprojekt.

**Kurz gesagt:** BamLan erhebt, überträgt und verkauft keine personenbezogenen Daten. Es gibt keine Konten, keine Analyse, keine Werbung, keine Absturzberichte und keine eigenen Server. Die App spricht mit den 3D-Druckern, die du hinzufügst, direkt in deinem lokalen Netzwerk. Ins Internet geht sie nur auf dem Firmware-Bildschirm, um Firmware bei Bambu Lab nachzuschlagen und herunterzuladen. Von GitHub geladene Versionen fragen außerdem GitHub nach Updates von BamLan. Auch Printables und das Slicen gehen ins Internet (siehe unten).

**Was gespeichert wird:** Name, IP-Adresse, Seriennummer, Modell und Kameraeinstellung jedes Druckers im privaten Speicher der App, der Zugangscode im verschlüsselten Android-Speicher (Android Keystore). Alles bleibt auf deinem Telefon und wird gelöscht, wenn du den Drucker entfernst oder die App deinstallierst.

**Netzwerk:** Verbindungen zu deinen Druckern im lokalen Netzwerk. Zum Finden von Druckern hört die App auf die Ankündigungen der Drucker im lokalen Netzwerk und sendet dort eine Suchanfrage. Tippst du auf eine Druckermeldung (HMS-Code), öffnet sich das öffentliche Bambu-Lab-Wiki im Browser. Öffnest du den Firmware-Bildschirm eines Druckers, sucht die App im Bambu-Lab-Wiki und auf der Firmware-Downloadseite von Bambu Lab (in einer unsichtbaren Browseransicht) nach der neuesten Firmware für dieses Modell und lädt sie auf deinen Wunsch vom Downloadserver von Bambu Lab. Diese Anfragen nennen nur das Druckermodell, weder Seriennummer noch Zugangscode; Bambu Lab sieht wie jede Website deine IP-Adresse. Dafür gilt die Datenschutzerklärung von Bambu Lab. Von GitHub geladene Versionen (nicht die Google-Play-Version) fragen beim Start die öffentliche Release-Liste von GitHub (api.github.com) nach einer neueren BamLan-Version und laden sie bei Bedarf von GitHub; diese Anfragen enthalten nichts über dich oder deine Drucker, GitHub sieht wie jede Website deine IP-Adresse, und es gilt die Datenschutzerklärung von GitHub. Das lässt sich in den Einstellungen der App abschalten. Öffnest du Printables in BamLan, zeigt die App die Website Printables.com von Prusa Research in einem In-App-Browser; dafür gilt die Datenschutzerklärung von Prusa Research, heruntergeladene Modelle bleiben auf deinem Telefon. Zum Slicen lädt die App das Slicer-Programm Kiri:Moto von grid.space (Grid.Space); Modell und Slicen bleiben auf dem Telefon, grid.space sieht wie jede Website deine IP-Adresse. Sonst kontaktiert die App keine Server im Internet.

**Berechtigungen:** Netzwerkzugriff (Verbindung zu den Druckern), WLAN-/Netzwerkstatus und WLAN-Multicast (Drucker finden), Vibration (haptisches Feedback), nur in der GitHub-Version: Apps installieren (für die eigenen Updates; Android fragt einmal nach der Erlaubnis und bei jedem Update nach Bestätigung).

**Weitergabe an Dritte:** keine. Google Play kann nach Googles eigener Datenschutzerklärung Daten erheben.

**Kinder:** BamLan richtet sich nicht an Kinder.

**Deine Rechte:** Da der Entwickler keine personenbezogenen Daten aus der App erhält, gibt es nichts, was er einsehen, berichtigen oder löschen könnte. Fragen an {{CONTACT_EMAIL}}.
