#!/usr/bin/env python3
"""Generate polished Hub Amp-Temp launcher, adaptive and splash artwork."""
import math
import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(BASE, "res")
SUPER = 4  # draw at 4x, then downsample for smooth edges


def rgb(c):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def mix(c1, c2, t):
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(3))


def gradient(size, top, bottom, diagonal=False):
    img = Image.new("RGB", (size, size))
    px = img.load()
    top, bottom = rgb(top), rgb(bottom)
    for y in range(size):
        for x in range(size):
            t = (x + y) / float(2 * (size - 1)) if diagonal else y / float(size - 1)
            px[x, y] = mix(top, bottom, t)
    return img


def ray_points(cx, cy, angle, r1, r2, w1, w2):
    ux, uy = math.cos(angle), math.sin(angle)
    px, py = -uy, ux
    return [
        (cx + ux * r1 + px * w1, cy + uy * r1 + py * w1),
        (cx + ux * r2 + px * w2, cy + uy * r2 + py * w2),
        (cx + ux * r2 - px * w2, cy + uy * r2 - py * w2),
        (cx + ux * r1 - px * w1, cy + uy * r1 - py * w1),
    ]


def draw_sun(d, cx, cy, core, r1, r2, rays=12, color="#FFB13C"):
    col = rgb(color)
    for i in range(rays):
        a = i * 2 * math.pi / rays
        d.polygon(ray_points(cx, cy, a, r1, r2, core * 0.11, core * 0.045), fill=col)
    outer, inner = rgb("#FF8A3D"), rgb("#FFE9A8")
    r = int(core)
    while r > 0:
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=mix(inner, outer, r / float(core)))
        r -= 1
    # small glossy highlight
    h = core * 0.42
    d.ellipse((cx - core * 0.45, cy - core * 0.52,
               cx - core * 0.45 + h, cy - core * 0.52 + h),
              fill=(255, 247, 214))


def draw_panel(d, cx, cy, w, h):
    skew = h * 0.22
    pts = [
        (cx - w / 2 + skew, cy - h / 2),
        (cx + w / 2 + skew, cy - h / 2),
        (cx + w / 2 - skew, cy + h / 2),
        (cx - w / 2 - skew, cy + h / 2),
    ]
    d.polygon(pts, fill=rgb("#1B5A8C"))
    line = rgb("#7BB4DC")
    width = max(1, int(h * 0.045))
    for i in (1, 2):
        x = cx - w / 2 + i * w / 3
        d.line((x + skew, cy - h / 2, x - skew, cy + h / 2), fill=line, width=width)
    d.line((cx - w / 2 + skew * 0.34, cy, cx + w / 2 - skew * 0.34, cy),
           fill=line, width=width)
    d.line(pts + [pts[0]], fill=rgb("#FFC93C"), width=max(1, int(h * 0.06)))


def with_shadow(base, body_fn, blur, offset):
    hi = base.width
    shadow = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    body_fn(ImageDraw.Draw(shadow), shadow=True)
    shadow = shadow.filter(ImageFilter.GaussianBlur(hi * blur))
    shadow = ImageChops.offset(shadow, 0, int(hi * offset))
    return Image.alpha_composite(base, shadow)


def body(d, hi, shadow=False):
    cx, cy = hi * 0.5, hi * 0.40
    core, r1, r2 = hi * 0.145, hi * 0.205, hi * 0.30
    panel_y, panel_w, panel_h = hi * 0.77, hi * 0.42, hi * 0.145
    if shadow:
        draw_sun(d, cx, cy, core, r1, r2, color="#000000")
        draw_panel(d, hi * 0.5, panel_y, panel_w, panel_h)
        return
    draw_sun(d, cx, cy, core, r1, r2)
    draw_panel(d, hi * 0.5, panel_y, panel_w, panel_h)


def legacy_icon(size):
    hi = size * SUPER
    img = gradient(hi, "#103C66", "#041324", diagonal=True).convert("RGBA")

    glow = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = hi * 0.5, hi * 0.40
    g = hi * 0.30
    gd.ellipse((cx - g, cy - g, cx + g, cy + g), fill=(255, 201, 60, 40))
    glow = glow.filter(ImageFilter.GaussianBlur(hi * 0.055))
    img = Image.alpha_composite(img, glow)

    img = with_shadow(img, lambda d, shadow: body(d, hi, shadow), 0.014, 0.014)
    d = ImageDraw.Draw(img)
    body(d, hi)

    # subtle inner rim
    d.rounded_rectangle((hi * 0.012, hi * 0.012, hi * 0.988, hi * 0.988),
                        radius=hi * 0.16, outline=(70, 130, 180, 90),
                        width=max(1, int(hi * 0.008)))
    return img.resize((size, size), Image.LANCZOS).convert("RGB")


def splash_logo(size=512):
    hi = size * SUPER
    img = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    glow = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = hi * 0.5, hi * 0.38
    g = hi * 0.36
    gd.ellipse((cx - g, cy - g, cx + g, cy + g), fill=(255, 201, 60, 26))
    img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(hi * 0.05)))

    def logo_body(d, shadow=False):
        draw_sun(d, hi * 0.5, hi * 0.38, hi * 0.16, hi * 0.225, hi * 0.33,
                 color="#000000" if shadow else "#FFB13C")
        draw_panel(d, hi * 0.5, hi * 0.76, hi * 0.44, hi * 0.15)

    img = with_shadow(img, lambda d, shadow: logo_body(d, shadow), 0.016, 0.018)
    logo_body(ImageDraw.Draw(img))
    return img.resize((size, size), Image.LANCZOS)


def adaptive_foreground(size=432):
    hi = size * SUPER
    img = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    draw_sun(d, hi * 0.5, hi * 0.455, hi * 0.135, hi * 0.19, hi * 0.255)
    draw_panel(d, hi * 0.5, hi * 0.70, hi * 0.34, hi * 0.11)
    return img.resize((size, size), Image.LANCZOS)


for folder, px in [
    ("mipmap-mdpi", 48),
    ("mipmap-hdpi", 72),
    ("mipmap-xhdpi", 96),
    ("mipmap-xxhdpi", 144),
    ("mipmap-xxxhdpi", 192),
]:
    path = os.path.join(RES, folder, "ic_launcher.png")
    legacy_icon(px).save(path, optimize=True)
    print("wrote", path)

splash_logo().save(os.path.join(RES, "drawable", "splash_logo.png"), optimize=True)
adaptive_foreground().save(os.path.join(RES, "drawable", "ic_launcher_foreground.png"),
                           optimize=True)
print("wrote splash_logo.png and ic_launcher_foreground.png")
