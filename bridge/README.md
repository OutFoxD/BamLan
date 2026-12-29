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
--lan               listen on the whole network (default: only this computer)
--port <port>       port (default 7373)
--allow-origin <o>  also let pages from this site use the helper
--web <folder>      serve the app from this folder instead of the built-in copy
--quiet             only log errors
```

The same as environment variables: `BAMLAN_HOST` (`0.0.0.0` = `--lan`), `BAMLAN_PORT`, `BAMLAN_ALLOW_ORIGIN`, `BAMLAN_WEB`.

## What it does and doesn't do

- It only connects to devices on your local network (private addresses such as 192.168.x.x, 10.x.x.x and Tailscale's 100.64.x.x), never to the internet.
- Only protofox.at/bamlan, its own page and pages on localhost may use it. Other websites you visit are refused.
- It doesn't store anything. Your printers, access codes and settings stay in the browser, like in the phone app.
- Without `--lan` nothing else on your network can reach it.

Firmware updates and the Models, Printables and slicing features still need the phone app.
