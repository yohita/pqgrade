"""Render public/og.png (1200x630 social preview). Run: python3 scripts/og.py  (needs Pillow, macOS fonts)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
BG, FG, MUTED, ACCENT = "#121316", "#ececee", "#9ba1ab", "#7c95ff"
GOOD, WARN, BAD = "#51cf66", "#fcc419", "#ff6b6b"
SANS = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
BODY = "/System/Library/Fonts/Supplemental/Arial.ttf"
MONO = "/System/Library/Fonts/SFNSMono.ttf"

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)
f = lambda path, size: ImageFont.truetype(path, size)

# wordmark
d.text((80, 70), "pq", font=f(SANS, 96), fill=FG)
d.text((80 + d.textlength("pq", font=f(SANS, 96)), 70), "grade", font=f(SANS, 96), fill=ACCENT)
d.text((80, 200), "Is your server post-quantum ready?", font=f(SANS, 54), fill=FG)
d.text((80, 275), "One TLS handshake. A grade. A fix. Five seconds.", font=f(BODY, 34), fill=MUTED)

# sample grade rows
rows = [("A", GOOD, "X25519MLKEM768", "post-quantum hybrid"), ("C", WARN, "X25519", "classical: harvest now, decrypt later")]
y = 380
for letter, color, group, note in rows:
    d.rounded_rectangle((80, y, 1120, y + 92), radius=18, fill="#1b1c20", outline="#2c2e34", width=2)
    d.text((112, y + 12), letter, font=f(SANS, 64), fill=color)
    d.text((200, y + 18), group, font=f(MONO, 34), fill=FG)
    d.text((200 + d.textlength(group, font=f(MONO, 34)) + 24, y + 24), note, font=f(BODY, 28), fill=MUTED)
    y += 112

out = Path(__file__).resolve().parent.parent / "public" / "og.png"
img.save(out, optimize=True)
print(out)
