#!/usr/bin/env python3
"""Generate the circle-masked favicon set from apps/web/public/logo.jpg.

Run by hand from the repo root: python3 -I tools/make-favicons.py. No script or CI job calls it; its outputs are committed.

Outputs (Next.js app router file conventions):
  apps/web/app/favicon.ico      multi-size ICO
  apps/web/app/icon.png         PNG icon
  apps/web/app/apple-icon.png   larger PNG for Apple touch icons

Every size is a fraction of the source side, so nothing is stretched and no
dimension is hardcoded. The source must be square. Corners are transparent.
"""
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python3 -I leaves tools/ off sys.path
from circle_mask import circle_mask

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "apps/web/public/logo.jpg"
APP = ROOT / "apps/web/app"


def circle(img: Image.Image, side: int) -> Image.Image:
    out = img.convert("RGBA").resize((side, side), Image.LANCZOS)
    out.putalpha(circle_mask(side))
    return out


def main() -> None:
    src = Image.open(SRC)
    w, h = src.size
    if w != h:
        raise SystemExit(f"logo must be square, got {w}x{h}")
    s = w
    circle(src, s).save(APP / "apple-icon.png", optimize=True)
    circle(src, s // 2).save(APP / "icon.png", optimize=True)
    sizes = [s // 16, s // 8, s // 4]
    base = circle(src, s // 4)
    base.save(APP / "favicon.ico", format="ICO", sizes=[(n, n) for n in sizes])
    print("source", (w, h), "ico frames", sizes, "icon", s // 2, "apple", s)


if __name__ == "__main__":
    main()
