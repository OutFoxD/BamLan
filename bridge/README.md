# BamLan helper

BamLan also runs in a browser on your computer: **https://protofox.at/bamlan**. A browser can't talk to Bambu Lab printers by itself, though: the printers use encrypted connections (MQTT on port 8883, FTPS for the SD card, the camera stream) and UDP announcements that web pages can't open or hear. The BamLan helper is a small program on your network that does that part. The page connects to it, and it passes everything on to your printers.

It runs on the computer you use (Windows, Linux), or on any always-on device on the same network (Raspberry Pi, NAS, Docker). It also serves the app itself, so it works without protofox.at too.

## Windows

1. Download `bamlan-bridge-<version>-windows-x64.exe` from the [releases](https://github.com/OutFoxD/BamLan/releases).
2. Start it. Windows may say it protects your PC because the program isn't signed: choose **More info → Run anyway**. A window opens and stays open while the helper runs.
3. Open **https://protofox.at/bamlan** (or http://127.0.0.1:7373). Chrome and Edge ask once whether the page may access other apps and devices on your network: allow it.
4. Add your printers as in the phone app. BamLan finds them on your network by itself.

To start it with Windows, put a shortcut to the program in the Startup folder (Win+R, `shell:startup`).

## Linux and Raspberry Pi

```bash
chmod +x bamlan-bridge-<version>-linux-x64      # linux-arm64 on a Raspberry Pi (64-bit OS)
./bamlan-bridge-<version>-linux-x64
```

With Node 20 or newer you can also run the plain script: `node bamlan-bridge-<version>.cjs`.

## Docker (Raspberry Pi, NAS, home server)

```bash
docker run -d --name bamlan-bridge --network host --restart unless-stopped ghcr.io/outfoxd/bamlan-bridge
```

or `docker compose up -d` with [compose.yaml](compose.yaml). It needs host networking: the printers announce themselves by UDP broadcast, which doesn't reach a container's own network. In Docker the helper listens on the whole network.

## Using a helper on another device

Start it with `--lan` (Docker does this already), so it listens on the network instead of only on its own computer. Then either:

- open **https://protofox.at/bamlan** and set the helper address in **Settings** (for example `192.168.1.20:7373`). Chrome asks once for access to devices on your network. Everything works, the X1/P2/H2 camera included.
- or open `http://192.168.1.20:7373` directly. Everything works except the X1/P2/H2 camera: browsers only decode its video on https pages or on the computer the helper runs on. The P1/A1 camera works.

## Options

```
--lan                 listen on the whole network (default: only this computer)
--port <port>         port (default 7373)
--allow-host <name>   another name for the helper's own page, e.g. pi.example.ts.net
                      (IP addresses, localhost, *.local and the computer's name always work)
--allow-port <port>   also relay to this port, e.g. a custom camera on an unusual port
--allow-origin <o>    also let pages from this site use the helper
--allow-loopback      also relay to this computer itself (for testing with a fake printer)
--web <folder>        serve the app from this folder instead of the built-in copy
--quiet               only log problems
```

The same as environment variables: `BAMLAN_HOST` (`0.0.0.0` = `--lan`), `BAMLAN_PORT`, `BAMLAN_ALLOW_HOST`, `BAMLAN_ALLOW_PORT`, `BAMLAN_ALLOW_ORIGIN`, `BAMLAN_ALLOW_LOOPBACK=1`, `BAMLAN_WEB`.

## Security

The helper is a door from your browser into your network, so it opens as little as it can:

- **Which pages:** only https://protofox.at and the helper's own page. Other websites you visit are refused, also when they point their own domain at your computer (DNS rebinding): the helper only answers to IP addresses, `localhost`, `*.local`, its computer's name and names you add with `--allow-host`.
- **Where to:** only private network addresses (192.168.x.x, 10.x.x.x, 172.16–31.x.x, 169.254.x.x, Tailscale's 100.64.x.x, IPv6 ULA and link-local). Never the internet, and not the computer it runs on unless you start it with `--allow-loopback`.
- **Which ports:** only the printers' own: 8883 (MQTT), 990 (SD card), 322 and 6000 (camera) over TLS, and 554/8554 for rtsp:// cameras. The SD card's data ports open only while that same browser's SD card login to that same printer is open. Anything else needs `--allow-port`. So pages can't use it to reach a router's admin page, a NAS, a database or other services.
- **UDP:** it listens on 2021 (printer announcements) and only sends discovery searches to ports 2021 and 1990.
- **Limits:** 16 MB per message, 32 connections per browser, 128 in total. Malformed input closes that connection; the helper keeps running.
- **Nothing stored:** printers, access codes and settings stay in the browser. Its log has no access codes.
- **Not on the network unless you ask:** without `--lan` only this computer can reach it. The app can't be shown inside another site's frame (no clickjacking).

What it can't protect against:

- **Everything on protofox.at is trusted.** Browsers trust a whole site, not a folder, so any page or script on protofox.at could use the helper and read the printers' access codes stored there. Keep that site's scripts trustworthy, or host BamLan on a site of its own (e.g. bamlan.protofox.at) and start the helper with `--allow-origin https://bamlan.protofox.at`.
- **With `--lan`, anyone on your network can use it**, like they could reach the printers directly. Between the browser and a helper on another device the connection isn't encrypted (the access code passes in the clear on your network). On untrusted networks, run the helper on the computer you use.
- **The printers' certificates aren't checked** (they're self-signed), the same as in the phone app and Bambu's own LAN tools: someone who can intercept your network could pose as a printer.
- **The Windows program isn't code-signed.** Check that it came from this project's GitHub releases; the release page shows each file's SHA-256.

Firmware updates and the Models, Printables and slicing features still need the phone app.
