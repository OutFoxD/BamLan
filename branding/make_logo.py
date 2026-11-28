"""
BamLan logo generator.

The mark: a dome being printed layer by layer on a teal build plate.
Lower layers are done (cream), the current layer is half laid down in
orange, and the layers still to come are ghosted. The print head is a LAN
(RJ45) plug whose cable comes in from the top: printing over your own network.
Everything is drawn from simple geometry, so the mark is entirely original.

    python3 branding/make_logo.py   → writes branding/*.svg and the PNGs in assets/ + store/
    (needs rsvg-convert, from librsvg)
"""
import math
import pathlib

OUT = pathlib.Path(__file__).parent
# Palette from the "Catch the methane waves" print (see src/theme/tokens.ts).
GRAPHITE = '#1B1A20'  # night sky
PLA = '#F2E7DA'       # cream
BRONZE = '#F07935'    # Saturn orange: the layer being printed
PLATE = '#3DB7A2'     # methane teal: the build plate
CONTACTS = '#F4CB45'  # lightning yellow: the plug's contacts
GHOST = '#3B3350'     # violet: layers still to come


def mark(cx, base_y, scale=1.0, mono=False):
    """SVG elements for the mark. base_y is the top edge of the build plate.

    The printed object is a half-ellipse dome cut into 5 thick layers:
    2 printed (cream), 1 being printed (orange, the plug at its end),
    2 still to come (ghosted, dropped in the monochrome version).
    """
    s = scale
    rx, ry = 262 * s, 400 * s   # dome profile
    t, gap, lift = 58 * s, 18 * s, 10 * s
    n, current, done_frac = 5, 2, 0.56
    white = '#FFFFFF' if mono else PLA
    bronze = '#FFFFFF' if mono else BRONZE
    plate = '#FFFFFF' if mono else PLATE
    pins = '#FFFFFF' if mono else CONTACTS
    els, cur_top, nozzle_x = [], 0.0, 0.0
    for i in range(n):
        y_bot = base_y - lift - i * (t + gap)
        y_top = y_bot - t
        h = base_y - y_top
        half = rx * math.sqrt(max(1 - (h / ry) ** 2, 0))
        x0, w, r = cx - half, 2 * half, t / 2
        rect = lambda width, fill: f'<rect x="{x0:.1f}" y="{y_top:.1f}" width="{width:.1f}" height="{t:.1f}" rx="{r:.1f}" fill="{fill}"/>'
        if i < current:
            els.append(rect(w, white))
        elif i == current:
            if not mono:
                els.append(rect(w, GHOST))
            done = w * done_frac
            els.append(rect(done, bronze))
            cur_top, nozzle_x = y_top, x0 + done - r * 0.6
        elif not mono:
            els.append(rect(w, GHOST))
    # Print head = an RJ45 (LAN) plug, cable coming in from the top edge,
    # its contacts right above the layer it is laying down.
    tip_y = cur_top - 10 * s
    nx = nozzle_x
    body_w, body_h = 156 * s, 136 * s
    body_top = tip_y - body_h
    boot_wb, boot_wt, boot_h, seam = 108 * s, 62 * s, 52 * s, 9 * s
    boot_bot = body_top - seam
    cable_w = 36 * s
    contacts = []
    n_pins, pin_w, pin_h = 4, 16 * s, 38 * s
    span = body_w - 52 * s
    for k in range(n_pins):
        px = nx - span / 2 + k * (span - pin_w) / (n_pins - 1)
        contacts.append((px, tip_y - pin_h - 14 * s, pin_w, pin_h))
    if mono:
        # Monochrome icons are a single colour: punch the contacts out of the plug.
        holes = ''.join(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{3 * s:.1f}" fill="black"/>' for x, y, w, h in contacts)
        els.insert(0, f'<defs><mask id="plug"><rect width="100%" height="100%" fill="white"/>{holes}</mask></defs>')
        body_attr = 'mask="url(#plug)"'
    else:
        body_attr = ''
    els.append(f'<rect x="{nx - cable_w / 2:.1f}" y="-20" width="{cable_w:.1f}" height="{boot_bot - boot_h + 20 + 2 * s:.1f}" fill="{white}"/>')
    els.append(
        f'<path d="M{nx - boot_wb / 2:.1f},{boot_bot:.1f} H{nx + boot_wb / 2:.1f} '
        f'L{nx + boot_wt / 2:.1f},{boot_bot - boot_h:.1f} H{nx - boot_wt / 2:.1f} Z" fill="{white}"/>'
    )
    els.append(
        f'<rect x="{nx - body_w / 2:.1f}" y="{body_top:.1f}" width="{body_w:.1f}" height="{body_h:.1f}" '
        f'rx="{14 * s:.1f}" fill="{white}" {body_attr}/>'
    )
    if not mono:
        for x, y, w, h in contacts:
            els.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{3 * s:.1f}" fill="{pins}"/>')
    # Build plate
    pw, ph = (rx + 62 * s) * 2, 30 * s
    els.append(f'<rect x="{cx - pw / 2:.1f}" y="{base_y:.1f}" width="{pw:.1f}" height="{ph:.1f}" rx="{ph / 2:.1f}" fill="{plate}"/>')
    return '\n  '.join(els)


def svg(size, body, bg=None):
    rect = f'<rect width="{size}" height="{size}" fill="{bg}"/>' if bg else ''
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">\n'
        f'  {rect}\n  {body}\n</svg>\n'
    )


# Full-bleed app icon (iOS, legacy Android, Play Store 512).
(OUT / 'icon.svg').write_text(svg(1024, mark(512, 668, scale=1.1), GRAPHITE))
# Adaptive icon: the launcher masks to a circle/squircle of ~66/108 of the canvas.
(OUT / 'adaptive-foreground.svg').write_text(svg(1024, mark(512, 632, scale=0.7)))
(OUT / 'adaptive-background.svg').write_text(svg(1024, '', GRAPHITE))
(OUT / 'adaptive-monochrome.svg').write_text(svg(1024, mark(512, 632, scale=0.7, mono=True)))
# Splash: the mark alone; app.json sets the graphite background.
(OUT / 'splash.svg').write_text(svg(1024, mark(512, 668, scale=1.1)))
# Rasterize into the places Expo and the Play Store expect.
import subprocess  # noqa: E402

ROOT = OUT.parent
(ROOT / 'store' / 'graphics').mkdir(parents=True, exist_ok=True)
for src, dst, size in [
    ('icon', 'assets/icon.png', 1024),
    ('adaptive-foreground', 'assets/android-icon-foreground.png', 1024),
    ('adaptive-background', 'assets/android-icon-background.png', 1024),
    ('adaptive-monochrome', 'assets/android-icon-monochrome.png', 1024),
    ('splash', 'assets/splash-icon.png', 1024),
    ('icon', 'assets/favicon.png', 48),
    ('icon', 'store/graphics/icon-512.png', 512),
]:
    subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), str(OUT / f'{src}.svg'), '-o', str(ROOT / dst)], check=True)
print('ok')
