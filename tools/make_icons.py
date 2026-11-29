#!/usr/bin/env python3
"""Generate launcher, adaptive and splash artwork from the project's favicon.

The web app's favicon:
  blue gradient rounded square (#2f6fed -> #6f9dff) with a white lightning bolt.
We redraw that exact artwork at high resolution with PIL (no SVG renderer needed),
then derive all Android icon sizes from it.

Outputs:
  tools/assets/logo.png                          source art (used by this script)
  res/mipmap-{mdpi..xxxhdpi}/ic_launcher.png     legacy launcher icons
  res/drawable-xxxhdpi/ic_launcher_foreground.png adaptive foreground (108dp @4x)
  res/drawable-xxhdpi/splash_logo.png             splash / loading artwork
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(BASE, "res")
LOGO = os.path.join(BASE, "tools", "assets", "logo.png")

CANVAS = 432            # adaptive icon layer = 108 dp at 4x
MASK_R = CANVAS / 3.0   # launcher mask radius = 36 dp


def draw_favicon(size=512):
    """Redraw favicon.svg: diagonal blue gradient, rounded square, white bolt."""
    S = size * 2                      # supersample for clean edges
    grad = Image.new("RGB", (S, S))
    px = grad.load()
    c0 = (0x2F, 0x6F, 0xED)
    c1 = (0x6F, 0x9D, 0xFF)
    for y in range(S):
        for x in range(S):
            t = (x + y) / (2.0 * (S - 1))
            px[x, y] = (
                int(c0[0] + (c1[0] - c0[0]) * t),
                int(c0[1] + (c1[1] - c0[1]) * t),
                int(c0[2] + (c1[2] - c0[2]) * t),
            )

    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, S - 1, S - 1), radius=int(S * 14 / 64), fill=255)

    art = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    art.paste(grad, (0, 0), mask)

    k = S / 64.0
    bolt = [(35, 8), (18, 34), (29, 34), (26, 56),
            (47, 26), (35, 26), (38, 8)]
    ImageDraw.Draw(art).polygon([(x * k, y * k) for x, y in bolt],
                                fill=(255, 255, 255, 255))
    return art.resize((size, size), Image.LANCZOS)


def load_logo():
    # Always regenerate from the project's favicon.svg artwork.
    draw_favicon().save(LOGO, optimize=True)
    return Image.open(LOGO).convert("RGBA")


def art_radius(im):
    """Largest distance from the centre, in logo pixels, of the white artwork."""
    w, h = im.size
    px = im.load()
    cx, cy = w / 2.0, h / 2.0
    best = 0.0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 200 and r > 190 and g > 190 and b > 190:
                d = math.hypot(x - cx, y - cy)
                if d > best:
                    best = d
    return best


def adaptive_foreground():
    """Logo scaled so the bolt fits the mask while the blue body covers it."""
    logo = load_logo()
    r = art_radius(logo)
    size_art = int(MASK_R * 0.93 * logo.size[0] / r)
    size_cover = int(2 * MASK_R + 10)
    size = max(size_cover, min(size_art, int(CANVAS * 0.78)))
    size = min(size, CANVAS)
    art = logo.resize((size, size), Image.LANCZOS)
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    off = (CANVAS - size) // 2
    canvas.alpha_composite(art, (off, off))
    return canvas


def splash_logo(size=768):
    src = load_logo().resize((size, size), Image.LANCZOS)
    return src.filter(ImageFilter.UnsharpMask(radius=size / 256.0 * 2.0,
                                              percent=120,
                                              threshold=1))


def put(path, image):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    image.save(path, optimize=True)
    print("   wrote", os.path.relpath(path, BASE))


os.makedirs(os.path.dirname(LOGO), exist_ok=True)
print("[icons] drawing project favicon artwork")
print("[icons] reading", os.path.relpath(LOGO, BASE))
logo = load_logo()

for folder, px in [
    ("mipmap-mdpi", 48),
    ("mipmap-hdpi", 72),
    ("mipmap-xhdpi", 96),
    ("mipmap-xxhdpi", 144),
    ("mipmap-xxxhdpi", 192),
]:
    put(os.path.join(RES, folder, "ic_launcher.png"),
        logo.resize((px, px), Image.LANCZOS))

put(os.path.join(RES, "drawable-xxxhdpi", "ic_launcher_foreground.png"),
    adaptive_foreground())
put(os.path.join(RES, "drawable-xxhdpi", "splash_logo.png"),
    splash_logo())
print("[icons] done")
