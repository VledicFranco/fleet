# Lysica's animated stickers and avatar loops, made in code from the static art: the character layer tilts, squashes and
# bounces about her feet while hearts, Zs, sparkles, dots and drops drawn here float around her; the caption stays put.
# The body holds each pose for two frames so most frames only change the small floating shapes (small files). The
# wave in `hello` is a second pose from one Gemini edit, registered onto the first and spliced in where they differ.
import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

import avatar
import gemini
import kit
from stickers import STICKERS, rot

ANIMATED = ["hello", "love", "sleepy", "victory", "thinking", "laughing", "on-it", "out-of-mana"]
OUT = kit.ASSETS / "stickers" / "animated"
FPS = 12
PINK, GOLD = "#f27aa8", "#ffe08a"
WAVE = ("Edit Image 1. Image 1 is an approved sticker of Lysica, an original chibi night-elf warrior girl, waving. "
        "Lock: everything — her face, expression, hair, ears, war paint, crescent mark, armor, glaive, the other arm, her "
        "legs, the framing, the colours, the outlines and the flat pure green #00FF00 background. Change: her waving hand "
        "is raised higher, the arm straighter and the open palm tilted the other way, as in the next beat of a wave. "
        "Change nothing else.")


# ---------- layers ----------
def layers(art, text, tilt, room_scale=0.9):
    """The static sticker's layout, split in two layers in 512 space: the character (with its white outline) anchored
    at its feet, and the caption (with its own). `room_scale` leaves room for motion inside the margin."""
    room = (512 - 2 * (16 + 8 + 3)) * room_scale
    cap = kit.caption(text, 150, rot=tilt, max_w=room * 2)
    lap = round(cap.height * 0.32)
    k = min(room * 2 / art.width, (room * 2 - cap.height + lap) / art.height)
    art = art.resize((round(art.width * k), round(art.height * k)), Image.LANCZOS)
    w, h = max(art.width, cap.width), art.height + cap.height - lap
    fit = min(1.0, room * 2 / w, room * 2 / h) / 2  # to 512 space
    char = kit.outline(art.resize((round(art.width * fit), round(art.height * fit)), Image.LANCZOS), 8)
    capl = kit.outline(cap.resize((round(cap.width * fit), round(cap.height * fit)), Image.LANCZOS), 8)
    top = (512 - h * fit) / 2
    foot = (256, top + art.height * fit + 12)  # the outline adds 12 px around the layer
    cap_at = (round(256 - capl.width / 2), round(top + (h - cap.height) * fit - 12))
    return char, foot, capl, cap_at


def place(frame, layer, foot, rot=0.0, sx=1.0, sy=1.0, dx=0.0, dy=0.0):
    """Paste `layer` with its bottom-center at `foot`, scaled (sx, sy) and rotated `rot` degrees about that point."""
    w, h = layer.size
    im = layer.resize((max(1, round(w * sx)), max(1, round(h * sy))), Image.BICUBIC) if (sx, sy) != (1, 1) else layer
    if rot:
        big = Image.new("RGBA", (im.width * 2, im.height * 2), (0, 0, 0, 0))
        big.paste(im, (im.width // 2, im.height // 2))
        big = big.rotate(rot, resample=Image.BICUBIC, center=(im.width, im.height * 1.5))
        comp(frame, big, foot[0] - im.width + dx, foot[1] - im.height * 1.5 + dy)
    else:
        comp(frame, im, foot[0] - im.width / 2 + dx, foot[1] - im.height + dy)


def comp(frame, im, x, y):
    """alpha_composite that accepts a position partly outside the frame."""
    layer = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    layer.paste(im, (round(x), round(y)))
    frame.alpha_composite(layer)


# ---------- floating shapes ----------
def _shape(draw_fn, size, fill, alpha=1.0, ss=4):
    """A floating shape drawn `ss` times larger and scaled down (smooth edges), with a thin white outline."""
    pad = 8
    im = Image.new("RGBA", ((size + 2 * pad) * ss, (size + 2 * pad) * ss), (0, 0, 0, 0))
    draw_fn(_Scaled(ImageDraw.Draw(im), ss), pad, size, fill)
    im = kit.outline(im.resize((size + 2 * pad, size + 2 * pad), Image.LANCZOS), 3)
    if alpha < 1:
        im.putalpha(im.getchannel("A").point(lambda v: round(v * alpha)))
    return im


class _Scaled:
    """ImageDraw with every coordinate and line width multiplied by k."""

    def __init__(self, d, k):
        self.d, self.k = d, k

    def _xy(self, xy):
        return [(x * self.k, y * self.k) for x, y in xy] if isinstance(xy[0], tuple) else [v * self.k for v in xy]

    def polygon(self, xy, width=1, **kw):
        self.d.polygon(self._xy(xy), width=width * self.k, **kw)

    def ellipse(self, xy, width=1, **kw):
        self.d.ellipse(self._xy(xy), width=width * self.k, **kw)

    def line(self, xy, width=1, **kw):
        self.d.line(self._xy(xy), width=width * self.k, **kw)


def heart(d, p, s, fill):
    pts = [(p + s / 2 + s * 0.48 * 16 * math.sin(t) ** 3 / 16,
            p + s * 0.45 - s * 0.45 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 16)
           for t in np.linspace(0, 2 * math.pi, 60)]
    d.polygon(pts, fill=fill, outline=kit.INK, width=3)


def sparkle(d, p, s, fill):
    c, r, q = p + s / 2, s / 2, s / 7
    pts = [(c, c - r), (c + q, c - q), (c + r, c), (c + q, c + q), (c, c + r), (c - q, c + q), (c - r, c), (c - q, c - q)]
    d.polygon(pts, fill=fill, outline=kit.INK, width=3)


def drop(d, p, s, fill):
    c = p + s / 2
    d.polygon([(c, p), (c + s * 0.32, p + s * 0.55), (c - s * 0.32, p + s * 0.55)], fill=fill)
    d.ellipse((c - s * 0.34, p + s * 0.3, c + s * 0.34, p + s * 0.98), fill=fill, outline=kit.INK, width=3)
    d.line([(c - s * 0.3, p + s * 0.5), (c, p + 2)], fill=kit.INK, width=3)
    d.line([(c + s * 0.3, p + s * 0.5), (c, p + 2)], fill=kit.INK, width=3)


def dot(d, p, s, fill):
    d.ellipse((p, p, p + s, p + s), fill=fill, outline=kit.INK, width=3)


def glyph(ch, size, fill, alpha=1.0):
    f = kit.font(size)
    sw = max(3, size // 9)
    im = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
    ImageDraw.Draw(im).text((size // 3, size // 4), ch, font=f, fill=fill, stroke_width=sw, stroke_fill=kit.INK)
    im = kit.outline(kit.trim(im), 3)
    if alpha < 1:
        im.putalpha(im.getchannel("A").point(lambda v: round(v * alpha)))
    return im


def put(frame, im, x, y):
    """Paste a floating shape centered at (x, y), kept inside the 16 px margin."""
    x = min(max(x - im.width / 2, 17), 495 - im.width)
    y = min(max(y - im.height / 2, 17), 495 - im.height)
    frame.alpha_composite(im, (round(x), round(y)))


def fade(t):  # 0 → 1 → 0 over t in [0, 1]
    return max(0.0, min(1.0, 4 * t, 4 * (1 - t)))


# ---------- recipes: (n frames, fn(i, n, frame, ctx)) ----------
def _body(ctx, frame, i, **kw):
    pose = ctx["poses"][(i // 4) % len(ctx["poses"])] if len(ctx["poses"]) > 1 else ctx["poses"][0]
    place(frame, pose, ctx["foot"], **kw)


def r_hello(i, n, f, c):
    t = (i // 2) * 2 / n
    _body(c, f, i, dy=-6 * abs(math.sin(2 * math.pi * t)))


def r_love(i, n, f, c):
    t = (i // 2) * 2 / n
    beat = max(0.0, math.sin(4 * math.pi * t)) ** 3
    _body(c, f, i, sx=1 + 0.035 * beat, sy=1 + 0.035 * beat)
    x0, y0 = c["head"]
    for j in range(3):
        u = ((i / n) + j / 3) % 1
        side = -1 if j % 2 else 1
        put(f, _shape(heart, round(30 + 16 * u), PINK, fade(u)), x0 + side * (150 + 14 * math.sin(6 * u + j)), y0 + 60 - 170 * u)


def r_sleepy(i, n, f, c):
    t = (i // 2) * 2 / n
    breath = 0.5 - 0.5 * math.cos(2 * math.pi * t)
    _body(c, f, i, sx=1 + 0.012 * breath, sy=1 + 0.03 * breath)
    x0, y0 = c["head"]
    for j in range(3):
        u = ((i / n) + j / 3) % 1
        put(f, glyph("z" if j % 2 else "Z", round(28 + 22 * u), "#e9e2ff", fade(u)), x0 + 115 + 80 * u, y0 + 10 - 100 * u)


def r_victory(i, n, f, c):
    t = (i // 2) * 2 / n
    hop = max(0.0, math.sin(2 * math.pi * t))
    land = max(0.0, -math.sin(2 * math.pi * t))
    _body(c, f, i, dy=-20 * hop, sx=1 + 0.05 * land, sy=1 - 0.05 * land)
    x0, y0 = c["head"]
    for j, (ox, oy) in enumerate([(-150, -40), (150, -70), (-120, 90), (140, 60)]):
        a = fade(((i / n) * 2 + j / 4) % 1)
        put(f, _shape(sparkle, round(22 + 18 * a), GOLD if j % 2 else kit.TEAL, a), x0 + ox, y0 + oy)


def r_thinking(i, n, f, c):
    t = (i // 2) * 2 / n
    _body(c, f, i, rot=3 * math.sin(2 * math.pi * t))
    x0, y0 = c["head"]
    shown = int(4 * i / n)  # 0..3 dots, then a pause
    for j in range(min(shown, 3)):
        put(f, _shape(dot, 16 + 6 * j, "#ffffff"), x0 + 95 + 34 * j, y0 - 75 - 26 * j)


def r_laughing(i, n, f, c):
    k = (i // 2) * 2  # three jiggles a loop: poses at 0, 1/4, 1/2, 3/4 of each
    _body(c, f, i, rot=4 * math.sin(2 * math.pi * 3 * k / n), dy=-5 * abs(math.sin(2 * math.pi * 3 * k / n)))
    x0, y0 = c["head"]
    for j, (ox, oy) in enumerate([(-140, -50), (140, -30)]):
        a = fade(((i / n) * 3 + j / 2) % 1)
        put(f, _shape(sparkle, round(20 + 14 * a), GOLD, a), x0 + ox, y0 + oy)


def r_on_it(i, n, f, c):
    t = (i // 2) * 2 / n
    hop = max(0.0, math.sin(2 * math.pi * min(1.0, t * 2)))
    _body(c, f, i, dy=-16 * hop if t < 0.5 else 0)
    x0, y0 = c["head"]
    a = fade(min(1.0, max(0.0, (t - 0.3) * 2.5)))
    put(f, _shape(sparkle, round(26 + 20 * a), kit.TEAL, a), x0 + 150, y0 - 70)
    put(f, _shape(sparkle, round(16 + 12 * a), GOLD, a), x0 + 185, y0 - 20)


def r_out_of_mana(i, n, f, c):
    t = (i // 2) * 2 / n
    sag = 0.5 - 0.5 * math.cos(2 * math.pi * t)
    _body(c, f, i, rot=2 * math.sin(2 * math.pi * t), sx=1 + 0.015 * sag, sy=1 - 0.03 * sag)
    x0, y0 = c["head"]
    u = (i / n) % 1
    put(f, _shape(drop, 26, "#9fd8ff", fade(u)), x0 + 110, y0 - 30 + 50 * u)
    for j in range(3):
        v = ((i / n) * 1.5 + j / 3) % 1
        put(f, _shape(sparkle, 16, "#cdbdf5", 0.8 * (1 - v)), x0 - 120 + 40 * j, y0 + 40 - 90 * v)


RECIPES = {"hello": (24, r_hello), "love": (24, r_love), "sleepy": (30, r_sleepy), "victory": (24, r_victory),
           "thinking": (24, r_thinking), "laughing": (24, r_laughing), "on-it": (24, r_on_it),
           "out-of-mana": (24, r_out_of_mana)}
MOTION = {"hello": "two-pose wave (a Gemini edit) and a small bounce", "love": "heartbeat pulse, hearts rising at her sides",
          "sleepy": "slow breathing, Zs floating up", "victory": "a hop with a squash on landing, twinkling sparkles",
          "thinking": "a slow sway, thought dots appearing one by one", "laughing": "a fast jiggle, sparkles",
          "on-it": "a hop, then sparkles by the salute", "out-of-mana": "droop and sway, a sweat drop, mana sparkles fading"}


# ---------- the second pose for hello ----------
def wave_pose(repaint):
    """hello's raw and its edit (the hand raised higher) keyed on the same square, the edit spliced in where it differs."""
    base_raw = gemini.raw_path("stickers", "hello")
    edit_raw = gemini.cached("stickers", "hello-wave", WAVE, [base_raw], repaint)
    base = kit.key(kit.load(base_raw))
    ed = kit.key(kit.load(edit_raw)).resize(base.size, Image.LANCZOS)
    s, dx, dy, _ = avatar.register(base, ed, band=(0.0, 1.0))
    ed = avatar.transform(ed, s, dx, dy)
    a, b = np.asarray(base).astype(np.int16), np.asarray(ed).astype(np.int16)
    diff = (np.abs(a[..., :3] - b[..., :3]).sum(2) * (np.maximum(a[..., 3], b[..., 3]) > 40) + np.abs(a[..., 3] - b[..., 3]) * 3) > 90
    m = Image.fromarray(diff.astype(np.uint8) * 255).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.MaxFilter(31))
    m = m.filter(ImageFilter.GaussianBlur(5))
    two = base.copy()
    two.paste(ed, (0, 0), m)
    box = Image.fromarray(np.maximum(np.asarray(base.getchannel("A")), np.asarray(two.getchannel("A")))).point(
        lambda v: 255 if v > 8 else 0).getbbox()
    return base.crop(box), two.crop(box)


def sticker(sid, repaint=False):
    s = next(x for x in STICKERS if x["id"] == sid)
    if sid == "hello":
        poses = wave_pose(repaint)
    else:
        poses = (kit.trim(kit.key(kit.load(gemini.raw_path("stickers", sid)))),)
    built = [layers(p, s["caption"], rot(sid)) for p in poses]
    char, foot, cap, cap_at = built[0]
    head = (foot[0], foot[1] - char.height * 0.72)
    ctx = {"poses": [b[0] for b in built], "foot": foot, "head": head}
    n, fn = RECIPES[sid]
    frames = []
    for i in range(n):
        f = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fn(i, n, f, ctx)
        f.alpha_composite(cap, cap_at)
        if not kit.margin_ok(f):
            raise RuntimeError(f"{sid} frame {i} breaks the 16 px margin: {f.getchannel('A').getbbox()}")
        frames.append(f)
    return frames


def save_anim(frames, path, limit, fps=FPS, start=70, floor=40, target=300_000):
    """An animated WebP (identical neighbours merge into one longer frame): quality steps down by 10 from `start`
    until the file is under `target` (or `floor` is reached); it must be under `limit` (WhatsApp: 500 KB)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    q = start
    while True:
        frames[0].save(tmp, "WEBP", save_all=True, append_images=frames[1:], duration=round(1000 / fps), loop=0,
                       quality=q, alpha_quality=q, method=6, minimize_size=True)
        if tmp.stat().st_size <= target or q - 10 < floor:
            break
        q -= 10
    return kit._keep(tmp, path, limit), q


# ---------- avatar loops ----------
def avatar_loops():
    src = kit.ASSETS / "avatar"
    base = Image.open(src / "idle.webp").convert("RGBA").resize((512, 512), Image.LANCZOS)
    blink = Image.open(src / "idle-blink.webp").convert("RGBA").resize((512, 512), Image.LANCZOS)
    talk = Image.open(src / "idle-talk.webp").convert("RGBA").resize((512, 512), Image.LANCZOS)
    fps = 12.5

    cache = {}

    def breathe(im, u):
        """Stretch up from the bottom edge by a whole number of px (0 to 4): equal frames merge, so a breath costs
        five pictures, not one per frame."""
        level = round(4 * (0.5 - 0.5 * math.cos(2 * math.pi * u)))
        if (id(im), level) not in cache:
            out = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
            out.alpha_composite(im.resize((512, 512 + level), Image.BICUBIC).crop((0, level, 512, 512 + level)))
            cache[(id(im), level)] = out
        return cache[(id(im), level)]

    n = 45  # 3.6 s: one breath, one blink
    idle = [breathe(blink if i in (30, 31) else base, i / n) for i in range(n)]
    pattern = [1, 1, 0, 1, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 0, 0]
    talking = [breathe(talk if m else base, i / len(pattern)) for i, m in enumerate(pattern)]
    out = src / "animated"
    for name, frames in (("idle", idle), ("talk", talking)):
        size, q = save_anim(frames, out / f"{name}.webp", 600_000, fps=fps, start=80, target=350_000)
        print(f"  avatar/animated/{name}.webp {size // 1000} KB q{q}, {len(frames)} frames")


def build(ids, repaint):
    for sid in [a for a in ANIMATED if not ids or a in ids]:
        frames = sticker(sid, repaint)
        size, q = save_anim(frames, OUT / f"{sid}.webp", 500_000)
        print(f"  animated/{sid:12} {size // 1000:3} KB q{q}, {len(frames)} frames, {len(frames) / FPS:.1f} s")
    if not ids or "avatar" in ids:
        if (kit.ASSETS / "avatar" / "idle-talk.webp").exists():
            avatar_loops()
