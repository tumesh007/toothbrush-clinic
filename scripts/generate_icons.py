#!/usr/bin/env python3
"""
generate_icons.py - Procedural Toothbrush Clinic launcher & store icons.

Generates:
  - fastlane/metadata/android/en-US/images/icon.png (512x512 RGBA PNG)
  - Android adaptive icon foreground & background XML + mipmap PNGs
    (only written when android/app/src/main/res exists)

Requires: Pillow (PIL).
License: MIT (Toothbrush Clinic project).
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SIZE = 2048  # 4x supersampling for crisp anti-aliased edges


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def make_gradient_bg(size: int) -> Image.Image:
    """Diagonal calm cerulean-to-teal gradient with soft center radial glow."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 255))
    # Build small gradient and scale smoothly with bicubic for speed & smoothness
    g = 256
    small = Image.new("RGBA", (g, g))
    px = small.load()
    c1 = (11, 99, 206)   # deep calm blue (#0B63CE)
    c2 = (14, 184, 166)  # fresh dental teal (#0EB8A6)
    glow_color = (120, 240, 232)
    for y in range(g):
        for x in range(g):
            t = max(0.0, min(1.0, (x * 0.45 + y * 0.55) / (g - 1)))
            r = lerp(c1[0], c2[0], t)
            gr = lerp(c1[1], c2[1], t)
            b = lerp(c1[2], c2[2], t)
            dx = (x - g * 0.46) / (g * 0.55)
            dy = (y - g * 0.40) / (g * 0.55)
            dist = math.sqrt(dx * dx + dy * dy)
            glow = max(0.0, 1.0 - dist) ** 2.2 * 0.30
            r = lerp(r, glow_color[0], glow)
            gr = lerp(gr, glow_color[1], glow)
            b = lerp(b, glow_color[2], glow)
            px[x, y] = (int(r), int(gr), int(b), 255)
    img.paste(small.resize((size, size), Image.Resampling.BICUBIC))
    return img


def catmull_rom_chain(points, samples_per_seg=24):
    """Evaluate a closed smooth Catmull-Rom spline."""
    pts = list(points)
    n = len(pts)
    out = []
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            x = 0.5 * (
                (2 * p1[0])
                + (-p0[0] + p2[0]) * t
                + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
            )
            y = 0.5 * (
                (2 * p1[1])
                + (-p0[1] + p2[1]) * t
                + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
            )
            out.append((x, y))
    return out


def draw_sparkle(draw: ImageDraw.ImageDraw, cx: float, cy: float, r_outer: float, r_inner: float, fill):
    """Draw a crisp 4-pointed sparkle star."""
    pts = []
    for i in range(8):
        angle = i * math.pi / 4.0 - math.pi / 2.0
        r = r_outer if i % 2 == 0 else r_inner
        pts.append((cx + math.cos(angle) * r, cy + math.sin(angle) * r))
    draw.polygon(pts, fill=fill)


def build_tooth_foreground(size: int, scale: float = 1.0) -> Image.Image:
    """Render the transparent foreground layer (tooth + smile + sparkles)."""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    cx, cy = size * 0.5, size * 0.51
    u = size * 0.255 * scale  # half-width reference unit

    # Symmetrical anatomical smiling molar silhouette
    raw_pts = [
        (0.00, -0.78),   # crown center dip
        (-0.32, -0.96),  # left cusp peak
        (-0.78, -0.84),  # left shoulder
        (-0.98, -0.34),  # left buccal bulge
        (-0.82, 0.16),   # left waist
        (-0.68, 0.72),   # left root outer
        (-0.46, 1.04),   # left root tip
        (-0.24, 0.90),   # left root inner
        (-0.11, 0.44),   # furcation left
        (0.00, 0.36),    # furcation center
        (0.11, 0.44),    # furcation right
        (0.24, 0.90),    # right root inner
        (0.46, 1.04),    # right root tip
        (0.68, 0.72),    # right root outer
        (0.82, 0.16),    # right waist
        (0.98, -0.34),   # right buccal bulge
        (0.78, -0.84),   # right shoulder
        (0.32, -0.96),   # right cusp peak
    ]
    tooth_poly = [(cx + x * u, cy + y * u) for x, y in raw_pts]
    smooth_poly = catmull_rom_chain(tooth_poly, samples_per_seg=22)

    # Soft drop shadow
    shadow = Image.new("RGBA", (size, size), (6, 48, 88, 0))
    sd = ImageDraw.Draw(shadow)
    offset_y = int(size * 0.022)
    sd.polygon([(x, y + offset_y) for x, y in smooth_poly], fill=(6, 48, 88, 90))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=size * 0.026))
    layer = Image.alpha_composite(layer, shadow)

    # Base white tooth mask
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.polygon(smooth_poly, fill=255)

    # Smooth subtle vertical/diagonal pearlescent gradient (no hard ellipse edge)
    g = 128
    tooth_small = Image.new("RGBA", (g, g), (255, 255, 255, 255))
    tpx = tooth_small.load()
    c_top = (255, 255, 255)
    c_bot = (218, 236, 246)
    for y in range(g):
        for x in range(g):
            t = max(0.0, min(1.0, (x * 0.25 + y * 0.75) / (g - 1)))
            t = t * t * (3.0 - 2.0 * t)  # smoothstep
            r = int(lerp(c_top[0], c_bot[0], t))
            gr = int(lerp(c_top[1], c_bot[1], t))
            b = int(lerp(c_top[2], c_bot[2], t))
            tpx[x, y] = (r, gr, b, 255)
    tooth_img = tooth_small.resize((size, size), Image.Resampling.BICUBIC)
    td = ImageDraw.Draw(tooth_img)

    # Crisp clean enamel specular pill on upper-left cusp (no gray blur halo!)
    hl = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    hld = ImageDraw.Draw(hl)
    hl_box = [cx - u * 0.74, cy - u * 0.78, cx - u * 0.06, cy - u * 0.10]
    hl_w = max(2, int(u * 0.115))
    hld.arc(hl_box, start=192, end=258, fill=(255, 255, 255, 235), width=hl_w)
    for ang_deg in (192, 258):
        rad = math.radians(ang_deg)
        rx = (hl_box[2] - hl_box[0]) * 0.5 - hl_w * 0.5
        ry = (hl_box[3] - hl_box[1]) * 0.5 - hl_w * 0.5
        hcx = (hl_box[0] + hl_box[2]) * 0.5
        hcy = (hl_box[1] + hl_box[3]) * 0.5
        ex = hcx + math.cos(rad) * rx
        ey = hcy + math.sin(rad) * ry
        r = hl_w * 0.48
        hld.ellipse([ex - r, ey - r, ex + r, ey + r], fill=(255, 255, 255, 235))
    tooth_img = Image.alpha_composite(tooth_img, hl)
    td = ImageDraw.Draw(tooth_img)

    # Soft rosy cheek blushes
    blush_layer = Image.new("RGBA", (size, size), (255, 160, 178, 0))
    bd = ImageDraw.Draw(blush_layer)
    for sx in (-1, 1):
        bx = cx + sx * u * 0.47
        by = cy - u * 0.08
        bd.ellipse([bx - u * 0.13, by - u * 0.075, bx + u * 0.13, by + u * 0.075], fill=(255, 148, 168, 110))
    blush_layer = blush_layer.filter(ImageFilter.GaussianBlur(radius=size * 0.012))
    tooth_img = Image.alpha_composite(tooth_img, blush_layer)
    td = ImageDraw.Draw(tooth_img)

    # Friendly smile arc on crown face
    smile_color = (14, 116, 144, 240)
    smile_w = max(2, int(u * 0.068))
    smile_box = [cx - u * 0.34, cy - u * 0.36, cx + u * 0.34, cy + u * 0.08]
    td.arc(smile_box, start=20, end=160, fill=smile_color, width=smile_w)
    # Round end caps aligned with stroke centerline
    for ang_deg in (20, 160):
        rad = math.radians(ang_deg)
        rx = (smile_box[2] - smile_box[0]) * 0.5 - smile_w * 0.5
        ry = (smile_box[3] - smile_box[1]) * 0.5 - smile_w * 0.5
        scx = (smile_box[0] + smile_box[2]) * 0.5
        scy = (smile_box[1] + smile_box[3]) * 0.5
        ex = scx + math.cos(rad) * rx
        ey = scy + math.sin(rad) * ry
        r = smile_w * 0.49
        td.ellipse([ex - r, ey - r, ex + r, ey + r], fill=smile_color)

    # Happy dot eyes
    eye_r = u * 0.090
    eye_y = cy - u * 0.28
    for sx in (-1, 1):
        ex = cx + sx * u * 0.30
        td.ellipse([ex - eye_r, eye_y - eye_r, ex + eye_r, eye_y + eye_r], fill=smile_color)
        gr = eye_r * 0.34
        td.ellipse([ex - gr * 1.35, eye_y - gr * 1.55, ex + gr * 0.65, eye_y + gr * 0.45], fill=(255, 255, 255, 245))

    # Composite masked tooth onto layer
    clipped = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    clipped.paste(tooth_img, (0, 0), mask)
    layer = Image.alpha_composite(layer, clipped)

    # Crisp sparkles around the tooth (clear of the tooth silhouette)
    sp_draw = ImageDraw.Draw(layer)
    draw_sparkle(sp_draw, cx + u * 1.18, cy - u * 0.86, u * 0.33, u * 0.095, (255, 222, 74, 255))
    draw_sparkle(sp_draw, cx - u * 1.18, cy - u * 0.68, u * 0.20, u * 0.058, (255, 255, 255, 248))
    draw_sparkle(sp_draw, cx - u * 1.08, cy + u * 0.50, u * 0.16, u * 0.048, (220, 255, 248, 245))

    return layer


def make_round_mask(size: int) -> Image.Image:
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).ellipse([0, 0, size - 1, size - 1], fill=255)
    return m


def make_squircle_mask(size: int, radius_frac: float = 0.22) -> Image.Image:
    m = Image.new("L", (size, size), 0)
    r = int(size * radius_frac)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=255)
    return m


def main():
    bg_master = make_gradient_bg(SIZE)
    fg_store = build_tooth_foreground(SIZE, scale=1.08)
    store_master = Image.alpha_composite(bg_master, fg_store)

    # 1. Store / Fastlane 512x512 icon (opaque square PNG)
    icon_out = ROOT / "fastlane" / "metadata" / "android" / "en-US" / "images" / "icon.png"
    icon_out.parent.mkdir(parents=True, exist_ok=True)
    store_master.resize((512, 512), Image.Resampling.LANCZOS).convert("RGB").save(icon_out, "PNG", optimize=True)
    print(f"Wrote {icon_out}")

    # 2. Android launcher mipmaps (only if android/app/src/main/res exists)
    res_dir = ROOT / "android" / "app" / "src" / "main" / "res"
    if not res_dir.exists():
        print("Skipping Android res icons (android/app/src/main/res not present)")
        return

    # Adaptive icon foreground (scaled down into the 66% safe zone)
    fg_adaptive = build_tooth_foreground(SIZE, scale=0.72)

    legacy_sizes = {
        "mipmap-mdpi": (48, 108),
        "mipmap-hdpi": (72, 162),
        "mipmap-xhdpi": (96, 216),
        "mipmap-xxhdpi": (144, 324),
        "mipmap-xxxhdpi": (192, 432),
    }

    squircle_master = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    squircle_master.paste(store_master, (0, 0), make_squircle_mask(SIZE, 0.22))

    round_master = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    round_master.paste(store_master, (0, 0), make_round_mask(SIZE))

    for folder, (legacy_px, adaptive_px) in legacy_sizes.items():
        d = res_dir / folder
        d.mkdir(parents=True, exist_ok=True)
        squircle_master.resize((legacy_px, legacy_px), Image.Resampling.LANCZOS).save(d / "ic_launcher.png", "PNG", optimize=True)
        round_master.resize((legacy_px, legacy_px), Image.Resampling.LANCZOS).save(d / "ic_launcher_round.png", "PNG", optimize=True)
        fg_adaptive.resize((adaptive_px, adaptive_px), Image.Resampling.LANCZOS).save(d / "ic_launcher_foreground.png", "PNG", optimize=True)
        print(f"Wrote {folder} ({legacy_px}px / {adaptive_px}px)")

    # Write matching adaptive gradient background drawable + solid fallback color
    bg_drawable = res_dir / "drawable" / "ic_launcher_background.xml"
    bg_drawable.parent.mkdir(parents=True, exist_ok=True)
    bg_drawable.write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient
                android:startX="0"
                android:startY="0"
                android:endX="108"
                android:endY="108"
                android:type="linear">
                <item android:offset="0" android:color="#FF0B63CE" />
                <item android:offset="1" android:color="#FF0EB8A6" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
""",
        encoding="utf-8",
    )

    bg_color_xml = res_dir / "values" / "ic_launcher_background.xml"
    bg_color_xml.parent.mkdir(parents=True, exist_ok=True)
    bg_color_xml.write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0C84BA</color>
</resources>
""",
        encoding="utf-8",
    )

    # Ensure adaptive icon XML references drawable/ic_launcher_background & mipmap/ic_launcher_foreground
    for name in ("ic_launcher.xml", "ic_launcher_round.xml"):
        p = res_dir / "mipmap-anydpi-v26" / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(
            """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
""",
            encoding="utf-8",
        )
    print("Updated adaptive icon XMLs.")


if __name__ == "__main__":
    main()
