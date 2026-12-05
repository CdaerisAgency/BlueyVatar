#!/usr/bin/env python3
"""Generate the wordpress.org directory icons and banners from apps/web/public/logo.jpg.

Run from the repo root: python3 -I tools/make-wporg-assets.py

Outputs (file names and sizes come from the wordpress.org plugin assets guide,
https://developer.wordpress.org/plugins/wordpress-org/plugin-assets/):
  integrations/wordpress/.wordpress-org/icon-128x128.png
  integrations/wordpress/.wordpress-org/icon-256x256.png
  integrations/wordpress/.wordpress-org/banner-772x250.png
  integrations/wordpress/.wordpress-org/banner-1544x500.png

The logo is only ever scaled down, never up. The banner background is sampled
from the logo's own corner so the logo blends into it. Colors for the accent and
text come from apps/web/app/tokens.css. The title font is the first one found in
FONT_CANDIDATES; Pillow's built-in font is the last resort.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "apps/web/public/logo.jpg"
OUT = ROOT / "integrations/wordpress/.wordpress-org"

ORANGE = (0xF2, 0x8C, 0x28)  # --color-bv-orange
CREAM = (0xFF, 0xFB, 0xF4)  # --color-bv-cream

TITLE = "BlueyVatar Avatars"
TAGLINE = "Avatars for WordPress. Emails stay on your server."

FONT_CANDIDATES = [
    "C:/Windows/Fonts/georgiab.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
    "/Library/Fonts/Georgia Bold.ttf",
]
TAG_FONT_CANDIDATES = [
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/Library/Fonts/Arial.ttf",
]


def font(candidates: list[str], size: int) -> ImageFont.ImageFont:
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


def icon(src: Image.Image, side: int) -> None:
    if side > src.width:
        raise SystemExit(f"logo is {src.width}px, too small for a {side}px icon")
    src.resize((side, side), Image.LANCZOS).save(OUT / f"icon-{side}x{side}.png", optimize=True)


def banner(src: Image.Image, w: int, h: int) -> None:
    bg = src.getpixel((2, 2))
    img = Image.new("RGB", (w, h), bg)
    draw = ImageDraw.Draw(img)

    pad = h // 10
    logo_side = h - 2 * pad
    if logo_side > src.width:
        raise SystemExit(f"logo is {src.width}px, too small for a {logo_side}px banner logo")
    # Circle-mask the logo (as tools/make-favicons.py does) so its square edge does not show.
    big = logo_side * 4
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, big - 1, big - 1), fill=255)
    mask = mask.resize((logo_side, logo_side), Image.LANCZOS)
    img.paste(src.resize((logo_side, logo_side), Image.LANCZOS), (pad, pad), mask)

    text_x = pad * 2 + logo_side
    title_font = font(FONT_CANDIDATES, h // 6)
    tag_font = font(TAG_FONT_CANDIDATES, h // 14)
    title_box = draw.textbbox((0, 0), TITLE, font=title_font)
    tag_box = draw.textbbox((0, 0), TAGLINE, font=tag_font)
    gap = h // 20
    bar = max(2, h // 60)
    block = (title_box[3] - title_box[1]) + gap + bar + gap + (tag_box[3] - tag_box[1])
    y = (h - block) // 2

    draw.text((text_x, y - title_box[1]), TITLE, font=title_font, fill=CREAM)
    y += (title_box[3] - title_box[1]) + gap
    draw.rectangle((text_x, y, text_x + w // 8, y + bar), fill=ORANGE)
    y += bar + gap
    draw.text((text_x, y - tag_box[1]), TAGLINE, font=tag_font, fill=CREAM)

    if text_x + max(title_box[2], tag_box[2]) > w - pad // 2:
        raise SystemExit(f"text does not fit the {w}x{h} banner")
    img.save(OUT / f"banner-{w}x{h}.png", optimize=True)


def main() -> None:
    src = Image.open(SRC).convert("RGB")
    if src.width != src.height:
        raise SystemExit(f"logo must be square, got {src.size}")
    OUT.mkdir(parents=True, exist_ok=True)
    for side in (128, 256):
        icon(src, side)
    banner(src, 772, 250)
    banner(src, 1544, 500)
    for f in sorted(OUT.glob("*.png")):
        print(f.name, Image.open(f).size)


if __name__ == "__main__":
    main()
