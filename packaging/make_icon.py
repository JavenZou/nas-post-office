"""Generate the 256x256 UGOS Pro app icon for NAS 小邮局.

Requires Pillow. Draws at 4x resolution and downsamples for clean edges.
"""
from pathlib import Path
import math
from PIL import Image, ImageDraw

SIZE = 1024
OUT = Path(__file__).resolve().parent / "ugos" / "rootfs_common" / "icon.png"
OUT.parent.mkdir(parents=True, exist_ok=True)

img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded dark-green tile
d.rounded_rectangle((20, 20, SIZE - 20, SIZE - 20), radius=220, fill="#173729")

# subtle dashed inner ring
ring = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
rd = ImageDraw.Draw(ring)
cx = cy = SIZE / 2
radius = 390
for i in range(72):
    a0 = i * 5 + 1.4
    a1 = i * 5 + 3.7
    rd.arc(
        (cx - radius, cy - radius, cx + radius, cy + radius),
        start=a0,
        end=a1,
        fill=(234, 223, 202, 130),
        width=8,
    )
img = Image.alpha_composite(img, ring)
d = ImageDraw.Draw(img)

# envelope
env = (176, 286, 848, 748)
d.rounded_rectangle(env, radius=64, fill="#fbf6ea")
# flap and side creases
d.line((214, 334, 512, 566), fill="#c44f32", width=30, joint="curve")
d.line((512, 566, 810, 334), fill="#c44f32", width=30, joint="curve")
d.line((204, 704, 400, 548), fill="#c44f32", width=18)
d.line((820, 704, 624, 548), fill="#c44f32", width=18)

# red stamp with plus
scx, scy, sr = 782, 274, 112
d.ellipse((scx - sr - 16, scy - sr - 16, scx + sr + 16, scy + sr + 16), fill="#173729")
d.ellipse((scx - sr, scy - sr, scx + sr, scy + sr), fill="#c44f32", outline="#fbf6ea", width=14)
d.line((scx - 46, scy, scx + 46, scy), fill="#fbf6ea", width=20)
d.line((scx, scy - 46, scx, scy + 46), fill="#fbf6ea", width=20)

# paper-like edge highlight
d.rounded_rectangle((36, 36, SIZE - 36, SIZE - 36), radius=208, outline=(255, 253, 248, 36), width=6)

icon = img.resize((256, 256), Image.Resampling.LANCZOS)
icon.save(OUT, "PNG")
print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
