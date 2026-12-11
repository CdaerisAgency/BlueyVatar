"""Anti-aliased circle mask for the logo scripts (make-favicons.py, make-wporg-assets.py).

Both scripts run under `python3 -I`, which keeps this folder off sys.path, so each adds it before importing.
"""
from PIL import Image, ImageDraw

SS = 4  # supersampling factor for a smooth circle edge


def circle_mask(side: int) -> Image.Image:
    big = side * SS
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, big - 1, big - 1), fill=255)
    return mask.resize((side, side), Image.LANCZOS)
