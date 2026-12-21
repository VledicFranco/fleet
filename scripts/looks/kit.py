# The looks' image kit: chroma key for Gemini's flat #00FF00 backgrounds (soft matte + despill), trimming, the sticker
# layout (art plus a caption in Fredoka), the die-cut white outline inside WhatsApp's 16 px margin, and the WebP encoder
# that steps quality down until a file fits its size limit. Pillow and numpy only. The die-cut (dilate, fill_holes,
# die_cut) follows the house technique of the owner's earlier sticker kits.
import os
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

import look

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ASSETS, DOCS, TMP = look.ASSETS, look.DOCS, look.TMP
FONT = HERE / "font" / "Fredoka.ttf"

# The look's ink: her outline, and the edge and extrusion of every caption.
INK, ACCENT = look.L.INK, look.L.ACCENT  # ACCENT: the sparkles the animations draw
WHITE = "#ffffff"
LIGHT, DARK = "#efeae2", "#0b141a"  # WhatsApp's chat wallpapers, for the contact sheet

KEY_LO, KEY_HI = 50, 235  # green spill (G - max(R, B)) where the matte starts to fade, and where it is fully clear


# ---------- keying ----------
def load(path):
    im = Image.open(path)
    im.load()
    return im.convert("RGB")


def background(rgb, bottom=True):
    """What Gemini painted behind her, read from the picture's border: "green" (as asked), "white" (it sometimes
    ignores the colour), or "other". `bottom=False` leaves the bottom edge out: a bust is cut there by her shoulders."""
    a = np.asarray(rgb.convert("RGB")).astype(np.int16)
    edge = np.concatenate([a[:4].reshape(-1, 3)] + ([a[-4:].reshape(-1, 3)] if bottom else [])
                          + [a[:, :4].reshape(-1, 3), a[:, -4:].reshape(-1, 3)])
    if np.mean(edge[:, 1] - np.maximum(edge[:, 0], edge[:, 2]) > 150) > 0.8:
        return "green"
    if np.mean(edge.min(1) > 232) > 0.8:
        return "white"
    return "other"


def key(rgb, lo=KEY_LO, hi=KEY_HI, bottom=True):
    """Cut the flat green background out: a soft matte from the green spill, then the green unmixed from the edge
    pixels and clamped to max(R, B) near the edge, so no green fringe is left for the die-cut to frame. A white
    background is cut by a flood fill from the border instead (her bold outline stops it)."""
    kind = background(rgb, bottom)
    if kind == "white":
        return key_white(rgb)
    if kind != "green":
        raise ValueError("the background is neither flat green nor white: paint it again")
    a = np.asarray(rgb.convert("RGB")).astype(np.float32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    spill = g - np.maximum(r, b)
    alpha = np.clip((hi - spill) / (hi - lo), 0.0, 1.0)
    alpha[alpha < 0.1] = 0.0
    alpha[:3], alpha[-3:], alpha[:, :3], alpha[:, -3:] = 0, 0, 0, 0  # JPEG noise gathers on the picture's edge
    # unmix: C = aF + (1 - a)K with K = pure green, solved for F's green where the pixel is part background
    soft = (alpha > 0) & (alpha < 1)
    g2 = g.copy()
    g2[soft] = (g[soft] - (1 - alpha[soft]) * 255.0) / np.maximum(alpha[soft], 0.15)
    near = np.asarray(Image.fromarray((alpha < 0.999).astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(7))) > 0
    cap = np.maximum(r, b)
    g2 = np.where(near, np.minimum(g2, cap), g2)
    out = np.dstack([r, np.clip(g2, 0, 255), b, alpha * 255.0]).round().astype(np.uint8)
    im = Image.fromarray(out)
    return drop_specks(im)


def key_white(rgb, level=236):
    """The fallback for a white background: every near-white pixel connected to the border is background."""
    a = np.asarray(rgb.convert("RGB"))
    light = Image.fromarray(((a.min(2) > level) * 255).astype(np.uint8))
    pad = Image.new("L", (light.width + 2, light.height + 2), 255)
    pad.paste(light, (1, 1))
    ImageDraw.floodfill(pad, (0, 0), 128)
    bg = np.asarray(pad)[1:-1, 1:-1] == 128
    alpha = Image.fromarray(((~bg) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))
    im = rgb.convert("RGBA")
    im.putalpha(alpha)
    return drop_specks(im)


def _components(mask_small):
    """Connected components of a small binary L image (255 = on): a list of (area, bbox, touches_border, pixels)."""
    work = mask_small.copy()
    arr = np.asarray(work)
    found = []
    ys, xs = np.nonzero(arr == 255)
    for y, x in zip(ys.tolist(), xs.tolist()):
        if work.getpixel((x, y)) != 255:
            continue
        ImageDraw.floodfill(work, (x, y), 128)
        comp = np.asarray(work) == 128
        cy, cx = np.nonzero(comp)
        box = (cx.min(), cy.min(), cx.max() + 1, cy.max() + 1)
        border = box[0] == 0 or box[1] == 0 or box[2] >= work.width or box[3] >= work.height
        found.append((int(comp.sum()), box, border, comp))
        work = Image.fromarray(np.where(comp, 60, np.asarray(work)).astype(np.uint8)).copy()  # copy: writable
    return found


def drop_specks(im, q=4, speck=0.0004, stray=0.04):
    """Remove what is not the drawing: JPEG specks, and stray bits cut off at the picture's edge (a neighbour from a
    sheet). A small separate shape away from the edge (a sparkle, a heart) stays."""
    a = im.getchannel("A")
    small = a.resize((a.width // q, a.height // q), Image.BILINEAR).point(lambda v: 255 if v > 30 else 0)
    comps = _components(small)
    if not comps:
        return im
    biggest = max(c[0] for c in comps)
    total = small.width * small.height
    drop = np.zeros((small.height, small.width), bool)
    for area, _box, border, pix in comps:
        if area < speck * total or (border and area < stray * biggest):
            drop |= pix
    # keep what is solid and not dropped, plus a few px around it: a faint haze far from the drawing goes too
    keep = (np.asarray(small) == 255) & ~drop
    keep = Image.fromarray(keep.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(3)).resize(a.size, Image.NEAREST)
    im = im.copy()
    im.putalpha(ImageChops.multiply(a, keep))
    return im


def trim(im, threshold=8):
    box = im.getchannel("A").point(lambda v: 255 if v > threshold else 0).getbbox()
    return im.crop(box) if box else im


def on_green(rgba):
    """A keyed picture back on flat green, for use as a clean reference image."""
    bg = Image.new("RGBA", rgba.size, (0, 255, 0, 255))
    return Image.alpha_composite(bg, rgba).convert("RGB")


# ---------- the die-cut ----------
def _shift(a, dx, dy):
    out = np.zeros_like(a)
    h, w = a.shape
    xs, xd = (slice(0, w - dx), slice(dx, w)) if dx >= 0 else (slice(-dx, w), slice(0, w + dx))
    ys, yd = (slice(0, h - dy), slice(dy, h)) if dy >= 0 else (slice(-dy, h), slice(0, h + dy))
    out[yd, xd] = a[ys, xs]
    return out


def dilate(alpha, radius):
    """The mask grown by `radius` px with a round brush: the union of the mask moved around three rings."""
    a = np.asarray(alpha)
    out = a.copy()
    for rr, steps in ((radius, 48), (radius * 0.66, 32), (radius * 0.33, 16)):
        for i in range(steps):
            t = 2 * math.pi * i / steps
            out = np.maximum(out, _shift(a, round(rr * math.cos(t)), round(rr * math.sin(t))))
    return Image.fromarray(out)


def fill_holes(mask, limit=1500):
    """A small transparent pocket the outline closes off (a gap by a hand, a letter's counter) turns white, as a
    die-cut would leave it. `limit` is the largest pocket filled, in px² of the finished 512 sticker."""
    q = 4
    small = mask.resize((mask.width // q, mask.height // q), Image.BILINEAR).point(lambda v: 255 if v > 40 else 0)
    ImageDraw.floodfill(small, (0, 0), 128)
    per = (512 / small.width) ** 2
    holes = np.zeros((small.height, small.width), bool)
    for area, _box, _border, pix in _components(small.point(lambda v: 255 if v == 0 else 0)):
        if area * per <= limit:
            holes |= pix
    fill = Image.fromarray(holes.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(3)).resize(mask.size, Image.BILINEAR)
    return ImageChops.lighter(mask, fill)


def die_cut(art, scale=2, margin=16, stroke=8, grow=1.12, size=512, shadow=False):
    """Fit the art inside the margin of a `size` square, add the white outline, and return the finished picture."""
    cut = trim(art)
    room = (size - 2 * (margin + stroke + 3)) * scale  # 3 px spare: resampling softens the edge outward
    k = min(room / cut.width, room / cut.height, grow)
    cut = cut.resize((max(1, round(cut.width * k)), max(1, round(cut.height * k))), Image.LANCZOS)
    full = Image.new("RGBA", (size * scale, size * scale), (0, 0, 0, 0))
    full.paste(cut, ((full.width - cut.width) // 2, (full.height - cut.height) // 2))
    edge = fill_holes(dilate(full.getchannel("A"), stroke * scale))
    white = Image.new("RGBA", full.size, (255, 255, 255, 0))
    white.putalpha(edge)
    base = white
    if shadow:  # optional: a soft ink shadow under the white, 3 px down (off for WhatsApp stickers)
        sh = Image.new("RGBA", full.size, (42, 24, 70, 0))
        sh.putalpha(edge.filter(ImageFilter.GaussianBlur(3 * scale)).point(lambda v: round(v * 0.28)))
        base = Image.alpha_composite(_offset(sh, 0, 3 * scale), white)
    out = Image.alpha_composite(base, full).resize((size, size), Image.LANCZOS)
    out.putalpha(out.getchannel("A").point(lambda v: 0 if v < 8 else v))  # drop the resampling's faint halo
    return out


def _offset(im, dx, dy):
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.paste(im, (dx, dy))
    return out


def outline(im, stroke=8):
    """A white die-cut outline around any RGBA picture at its own scale (for the animated stickers' layers)."""
    pad = stroke + 4
    big = Image.new("RGBA", (im.width + 2 * pad, im.height + 2 * pad), (0, 0, 0, 0))
    big.paste(im, (pad, pad))
    white = Image.new("RGBA", big.size, (255, 255, 255, 0))
    white.putalpha(dilate(big.getchannel("A"), stroke))
    return Image.alpha_composite(white, big)


def straight_cut(im, reach=3):
    """The most edge pixels of a cutout in one column, as a fraction of its height. Hair, sleeves and hands curve: many in
    one column are where a picture was cut off (a painting copies the edge of a reference that was cropped or erased).
    Only a vertical cut shows: one tilted by 2 degrees or more does not."""
    a = np.asarray(im.convert("RGBA").getchannel("A"))
    solid, clear = a > 200, a < 20
    return max((solid[:, :-reach] & clear[:, reach:]).sum(0).max(), (solid[:, reach:] & clear[:, :-reach]).sum(0).max()) / a.shape[0]


def margin_ok(im, margin=16):
    box = im.getchannel("A").getbbox()
    return bool(box) and box[0] >= margin and box[1] >= margin and box[2] <= im.width - margin and box[3] <= im.height - margin


# ---------- lettering ----------
def font(size, weight=700):
    f = ImageFont.truetype(str(FONT), size)
    try:
        f.set_variation_by_axes([weight, 100])
    except OSError:
        pass
    return f


def caption(text, size=150, fill=WHITE, rot=0, max_w=900, depth=0.09):
    """The caption: Fredoka bold, white with a thick ink edge and an ink extrusion underneath, tilted `rot` degrees."""
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    while size > 70 and probe.textlength(text, font=font(size)) + size * 0.4 > max_w:
        size -= 4
    f = font(size)
    sw = max(8, round(size * 0.15))
    w = round(probe.textlength(text, font=f)) + 4 * sw
    h = round(size * 1.5) + 4 * sw
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x, y = 2 * sw, sw
    d.text((x, y + round(size * depth)), text, font=f, fill=INK, stroke_width=sw, stroke_fill=INK)
    d.text((x, y), text, font=f, fill=fill, stroke_width=sw, stroke_fill=INK)
    if rot:
        im = im.rotate(rot, resample=Image.BICUBIC, expand=True)
    return trim(im)


def compose(art, text, rot=0, scale=2, margin=16, stroke=8, cap_size=150, overlap=0.32, fill=WHITE):
    """Art above, caption across the bottom (overlapping her feet a little), laid out at `scale` in the room the
    die-cut leaves, so die_cut keeps the caption at its intended size."""
    room = (512 - 2 * (margin + stroke + 3)) * scale
    art = trim(art)
    if not text:
        return art
    cap = caption(text, cap_size, fill=fill, rot=rot, max_w=room)
    lap = round(cap.height * overlap)
    k = min(room / art.width, (room - cap.height + lap) / art.height)
    art = art.resize((round(art.width * k), round(art.height * k)), Image.LANCZOS)
    w, h = max(art.width, cap.width), art.height + cap.height - lap
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    canvas.alpha_composite(art, ((w - art.width) // 2, 0))
    canvas.alpha_composite(cap, ((w - cap.width) // 2, h - cap.height))
    return canvas


# ---------- files ----------
def save_webp(im, path, limit, start=92, floor=60, step=6, **kw):
    """Write a WebP at the highest quality (from `start`, down by `step`, never below `floor`) that fits `limit` bytes."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    q = start
    while True:
        im.save(tmp, "WEBP", quality=q, method=6, **kw)
        if tmp.stat().st_size <= limit or q - step < floor:
            break
        q -= step
    return _keep(tmp, path, limit, f" even at quality {q}"), q


def _keep(tmp, path, limit, why=""):
    """Moves a freshly written file over the committed one only if it is within its limit; otherwise the old one stays."""
    size = tmp.stat().st_size
    if limit and size > limit:
        tmp.unlink()
        raise RuntimeError(f"{path.name}: {size} bytes, over the {limit} limit{why}; the old file was kept")
    os.replace(tmp, path)
    return size


def save_png(im, path, limit=None, colors=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if colors:
        im = im.quantize(colors=colors, method=Image.Quantize.FASTOCTREE if im.mode == "RGBA" else Image.Quantize.MEDIANCUT,
                         dither=Image.Dither.NONE)
    tmp = path.with_name(path.name + ".tmp")
    im.save(tmp, format="PNG", optimize=True)
    return _keep(tmp, path, limit)
