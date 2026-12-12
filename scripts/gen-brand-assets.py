#!/usr/bin/env python3
"""Generate SeavxRouter brand assets (favicon, app icons, OG image).

The mark is the Geist SemiBold capital "S" (the admin panel's own typeface)
in off-white on the ink square from the admin design tokens. The outline is
baked in below so this script does not depend on Geist being installed;
regenerate it with fontTools if the mark ever changes.

Outputs (all under web/public/):
  favicon.svg                  transparent S, currentColor (browser tab)
  favicon.ico                  ink square, 16/32/48 multi-size
  icon.svg                     ink square 512 (manifest, any purpose)
  icon-192.png                 ink square 192 (manifest)
  icon-512.png                 ink square 512 (manifest)
  icon-maskable-512.png        ink square, S inside the 80% safe zone
  apple-touch-icon.png         ink square 180, no transparency
  og-image.png                 1200x630 Open Graph / Twitter card
  site.webmanifest             PWA manifest consumed by index.html

Usage: python3 scripts/gen-brand-assets.py
Requires: Pillow. The OG text prefers Geist; point SEAVX_GEN_FONT at a Geist
.ttf/.otf to use it, otherwise the first installed sans-serif is used.
"""

from __future__ import annotations

import io
import json
import os
import re
import struct
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "public"

# Admin design tokens (web/src/index.css): ink surface, off-white glyph.
INK = "#171717"
GLYPH = "#fafafa"
MUTED = "#a3a3a3"

# Geist SemiBold "S" (UPM 1000), quadratic outline as SVG path data.
S_PATH = (
    "M348.4 -16 Q260 -16 195.8 15 Q131.6 46 95.1 101.5 Q58.6 157 53 231.4 "
    "L185 238.6 Q191.2 192.8 211.6 160.8 Q232 128.8 266.5 112.4 Q301 96 350.4 96 "
    "Q392.4 96 421.8 106.4 Q451.2 116.8 466.7 137.4 Q482.2 158 482.2 188 "
    "Q482.2 215.4 469.1 236.5 Q456 257.6 418.9 275.1 Q381.8 292.6 309.2 309.6 "
    "Q221.2 330.2 168.1 355.8 Q115 381.4 91.1 419.8 Q67.2 458.2 67.2 516 "
    "Q67.2 578.4 97.9 625.7 Q128.6 673 186 699.5 Q243.4 726 323.2 726 "
    "Q408 726 467.2 695.5 Q526.4 665 560.4 612 Q594.4 559 602 490.4 "
    "L470.8 483.6 Q466.4 522.6 447.9 551.9 Q429.4 581.2 397.8 597.6 "
    "Q366.2 614 321.2 614 Q264.8 614 232.2 588.3 Q199.6 562.6 199.6 520.8 "
    "Q199.6 492.2 213.5 473.3 Q227.4 454.4 262 440.5 Q296.6 426.6 360 412 "
    "Q455.4 391.6 511.3 360.9 Q567.2 330.2 590.9 289 Q614.6 247.8 614.6 194.8 "
    "Q614.6 130 581.6 82.5 Q548.6 35 488.8 9.5 Q429 -16 348.4 -16 Z"
)

# Glyph metrics: horizontal and vertical bounds of S_PATH in font units.
GLYPH_X0, GLYPH_X1 = 53.0, 614.6
GLYPH_Y0, GLYPH_Y1 = -16.0, 726.0

# Font files tried for the OG text, in order.
FONT_CANDIDATES = (
    os.environ.get("SEAVX_GEN_FONT", ""),
    "/usr/share/fonts/Adwaita/AdwaitaSans-Regular.ttf",
    "/usr/share/fonts/gnu-free/FreeSans.otf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)


def s_contours(samples: int = 16) -> list[list[tuple[float, float]]]:
    """Flatten S_PATH into polygon contours (the S is one closed contour)."""
    tokens = re.findall(r"[MLQZ]|-?\d+(?:\.\d+)?", S_PATH)
    contours: list[list[tuple[float, float]]] = []
    pts: list[tuple[float, float]] = []
    cmd = ""
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok in "MLQZ":
            cmd = tok
            i += 1
            if cmd == "Z" and pts:
                contours.append(pts)
                pts = []
            continue
        x, y = float(tokens[i]), float(tokens[i + 1])
        i += 2
        if cmd == "M":
            if pts:
                contours.append(pts)
            pts = [(x, y)]
            cmd = "L"
        elif cmd == "L":
            pts.append((x, y))
        elif cmd == "Q":
            ox, oy = float(tokens[i]), float(tokens[i + 1])
            i += 2
            x0, y0 = pts[-1]
            for step in range(1, samples + 1):
                u = step / samples
                pts.append(
                    (
                        (1 - u) ** 2 * x0 + 2 * (1 - u) * u * x + u * u * ox,
                        (1 - u) ** 2 * y0 + 2 * (1 - u) * u * y + u * u * oy,
                    )
                )
    if pts:
        contours.append(pts)
    return contours


CONTOURS = s_contours()


def draw_mark(
    size: int,
    *,
    glyph_ratio: float = 0.56,
    background: str | None = INK,
    glyph: str = GLYPH,
    supersample: int = 4,
) -> Image.Image:
    """Render the S mark at size x size.

    glyph_ratio is the glyph height relative to the canvas: maskable icons
    keep it inside the 80% safe zone, plain icons can be larger. A None
    background renders transparent (the .ico keeps its square instead).
    """
    big = size * supersample
    fill = (0, 0, 0, 0) if background is None else background
    img = Image.new("RGBA", (big, big), fill)
    draw = ImageDraw.Draw(img)
    gw = GLYPH_X1 - GLYPH_X0
    gh = GLYPH_Y1 - GLYPH_Y0
    scale = (big * glyph_ratio) / gh
    cx = cy = big / 2

    def tx(p: tuple[float, float]) -> tuple[float, float]:
        return (
            cx + (p[0] - (GLYPH_X0 + gw / 2)) * scale,
            cy - (p[1] - (GLYPH_Y0 + gh / 2)) * scale,
        )

    for contour in CONTOURS:
        draw.polygon([tx(p) for p in contour], fill=glyph)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def ico_bytes(frames: list[tuple[int, Image.Image]]) -> bytes:
    """Multi-size ICO with PNG-compressed entries (each size rendered on its
    own, so the 16px icon is not a downscale of the 48px one)."""
    header = struct.pack("<HHH", 0, 1, len(frames))
    payloads = [(size, png_bytes(img)) for size, img in frames]
    offset = len(header) + 16 * len(frames)
    entries = b""
    data = b""
    for size, payload in payloads:
        entries += struct.pack(
            "<BBBBHHII",
            size if size < 256 else 0,
            size if size < 256 else 0,
            0,  # palette size
            0,  # reserved
            1,  # color planes
            32,  # bits per pixel
            len(payload),
            offset,
        )
        data += payload
        offset += len(payload)
    return header + entries + data


def write(name: str, data: bytes) -> None:
    (OUT / name).write_bytes(data)
    print(f"  {name:<28} {len(data):>7} bytes")


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """First available font from FONT_CANDIDATES at the requested size."""
    for candidate in FONT_CANDIDATES:
        if candidate and Path(candidate).is_file():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default(size)


def draw_og(width: int = 1200, height: int = 630) -> Image.Image:
    """OG card: ink field, big S mark, wordmark, one-line pitch.

    The mark and the text stack are measured (PIL text bounding boxes) and
    their centers aligned, then the whole lockup is centered in the frame,
    so the composition does not depend on font metrics.
    """
    img = Image.new("RGB", (width, height), INK)
    draw = ImageDraw.Draw(img)

    # Hairline frame, inset on the 4px grid.
    draw.rectangle([48, 48, width - 49, height - 49], outline="#262626", width=2)

    mark_size = 232
    # Transparent mark on the ink field: getbbox then measures the S ink,
    # not an opaque square that would center as a full canvas.
    mark = draw_mark(mark_size, background=None, supersample=3)

    wordmark = load_font(64)
    pitch = load_font(30)
    meta = load_font(22)
    lines = [
        ("SeavxRouter", wordmark, GLYPH, 24),
        ("One API in front of every", pitch, MUTED, 6),
        ("AI provider you already use.", pitch, MUTED, 40),
        ("self-hosted AI gateway", meta, "#737373", 0),
    ]

    # Text stack drawn on its own transparent layer, then cropped to the
    # actual ink so placement is exact for any font. Each line is offset by
    # its ink top, so `gap` is the visible space between ink, not metrics.
    layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    ldraw = ImageDraw.Draw(layer)
    y = 0
    for text, font, fill, gap in lines:
        bbox = font.getbbox(text)
        ldraw.text((0, y - bbox[1]), text, font=font, fill=fill)
        y += (bbox[3] - bbox[1]) + gap
    text_ink = layer.getbbox()
    text_img = layer.crop(text_ink)

    # The S ink inside the mark canvas is narrower than the canvas, so the
    # lockup is laid out and centered on ink bounds, not canvas bounds.
    mark_ink = mark.getbbox()
    mark_img = mark.crop(mark_ink)

    gutter = 48
    lockup_w = mark_img.width + gutter + text_img.width
    left = (width - lockup_w) // 2
    center_y = height // 2

    img.paste(mark_img, (left, center_y - mark_img.height // 2), mark_img)
    img.paste(
        text_img,
        (left + mark_img.width + gutter, center_y - text_img.height // 2),
        text_img,
    )
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)

    # Transparent S for the tab: inherits currentColor in the browser UI.
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="71 20 526 670" '
        'role="img" aria-label="SeavxRouter">\n'
        "  <title>SeavxRouter</title>\n"
        f'  <path fill="currentColor" d="{S_PATH}" />\n'
        "</svg>\n"
    )
    write("favicon.svg", svg.encode())

    # Square mark for the manifest.
    square_svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" '
        'role="img" aria-label="SeavxRouter">\n'
        "  <title>SeavxRouter</title>\n"
        f'  <rect width="512" height="512" fill="{INK}" />\n'
        '  <g transform="translate(256 256) scale(0.394) translate(-333.8 -355)">\n'
        f'    <path fill="{GLYPH}" d="{S_PATH}" />\n'
        "  </g>\n"
        "</svg>\n"
    )
    write("icon.svg", square_svg.encode())

    ico_sizes = (16, 32, 48)
    write("favicon.ico", ico_bytes([(s, draw_mark(s)) for s in ico_sizes]))

    for size in (192, 512):
        write(f"icon-{size}.png", png_bytes(draw_mark(size)))

    # Maskable: the platform may crop to a circle, so keep the S small.
    write("icon-maskable-512.png", png_bytes(draw_mark(512, glyph_ratio=0.42)))

    # apple-touch-icon must be opaque; iOS applies its own corner mask.
    write("apple-touch-icon.png", png_bytes(draw_mark(180, glyph_ratio=0.5).convert("RGB")))

    write("og-image.png", png_bytes(draw_og()))

    manifest = {
        "name": "SeavxRouter Admin",
        "short_name": "Seavx",
        "description": "Admin panel for the SeavxRouter AI gateway.",
        "start_url": "/admin/",
        "scope": "/admin/",
        "display": "standalone",
        "background_color": INK,
        "theme_color": INK,
        "icons": [
            {"src": "icon.svg", "sizes": "any", "type": "image/svg+xml"},
            {"src": "icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"},
            {
                "src": "icon-maskable-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "maskable",
            },
        ],
    }
    write("site.webmanifest", (json.dumps(manifest, indent=2) + "\n").encode())


if __name__ == "__main__":
    main()
