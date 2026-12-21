# The avatar for the chat UI: a head-and-shoulders bust in the look's moods, every frame with the same framing so the UI
# can swap them without a jump, plus blink and talk frames. The idle bust is painted from the canon bust; every other
# mood is a one-change Gemini edit of it, registered back onto it (scale and shift found by correlating the head's
# silhouette); a blink or talk frame is an edit of its mood whose changed eyes or mouth alone are pasted onto the base
# (diff mask inside a box, dilated and feathered). Also the hero portrait (painterly, not chibi) and its profile crop.
import numpy as np
from PIL import Image, ImageChops, ImageFilter

import gemini
import kit
from look import L

SIZE = 768  # the frames' side
REG = 256  # registration works on the silhouette at this size
MAX_CUT = 0.12  # of the height (kit.straight_cut): a whole bust has 7% at most, a cut one 22% at least
CANON_BUST = kit.DOCS / "canon" / "canon-bust.webp"
OUT = kit.ASSETS / "avatar"
MOODS, FIX, BLINK, TALK = L.MOODS, L.FIX, L.BLINK, L.TALK

FRAME_EDIT = {
    "blink": "close both of her eyes gently, as in the middle of a blink: each eye becomes a soft downward-curved closed "
             "eyelid line with its lashes, in the same place and at the same width as the open eye",
    "talk": "open her mouth mid-word: a small rounded open mouth with a hint of the inside, in the same place, the rest "
            "of the face unchanged",
}
BOX = {"blink": (0.22, 0.30, 0.78, 0.60), "talk": (0.36, 0.48, 0.64, 0.70)}  # where eyes and mouth can be, as frame fractions


def edit_prompt(change):
    return ("Edit Image 1. Image 1 is the approved avatar of " + L.WHO + ". " + L.LOCK
            + "Change: " + change + ". Change nothing else.")


def paint(ids, repaint):
    """Idle first (the others are edits of it), then the moods, then the blink and talk frames."""
    want = lambda name: not ids or name in ids or name.split("-")[0] in ids  # noqa: E731
    gemini.cached("avatar", "idle", L.IDLE, [layout()], repaint and want("idle"))
    base = gemini.raw_path("avatar", "idle")
    jobs = []
    for mood, change in MOODS.items():
        if change and want(mood):
            refs = [base] + ([_ref(kit.DOCS / "canon" / f"canon-{L.VARIANT_TAG}.webp")] if mood == L.VARIANT_TAG else [])
            jobs.append((gemini.cached, "avatar", mood, edit_prompt(change), refs, repaint))
    _report(gemini.run_all(jobs)[1])
    jobs = []
    for mood, change in FIX.items():
        if want(mood):
            fix = edit_prompt(change).replace("Image 1 is the approved avatar", "Image 2 is her approved idle avatar, for "
                                              "her eyes only. Image 1 is the approved avatar")
            jobs.append((gemini.cached, "avatar", f"{mood}-fix", fix, [gemini.raw_path("avatar", mood), base], repaint))
    _report(gemini.run_all(jobs)[1])
    jobs = []
    for frame, moods in (("blink", BLINK), ("talk", TALK)):
        for mood in moods:
            if want(f"{mood}-{frame}"):
                src = source(mood)
                jobs.append((gemini.cached, "avatar", f"{mood}-{frame}", edit_prompt(FRAME_EDIT[frame]), [src], repaint))
    _report(gemini.run_all(jobs)[1])


def layout():
    """The framing every avatar frame shares, as a reference picture: the head and shoulders cut from the full-body
    canon, placed so her hair top sits at L.HAIR_TOP and her widest part (Lysica's ears) spans L.SPAN of a 1024 square,
    on flat green."""
    out = kit.TMP / "refs" / "avatar-layout.png"
    full = Image.open(kit.DOCS / "canon" / f"{L.LAYOUT_FROM}.webp").convert("RGBA")
    a = np.asarray(full.getchannel("A")) > 128
    rows = np.nonzero(a.any(1))[0]
    top = rows[0]
    head = a[top:top + round(full.height * L.HEAD_PART)]  # hair top to just under the chin: where her widest part is
    cols = np.nonzero(head.any(0))[0]
    span = cols[-1] - cols[0]
    k = 1024 * L.SPAN / span
    small = full.resize((round(full.width * k), round(full.height * k)), Image.LANCZOS)
    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    x = round(512 - (cols[0] + span / 2) * k)
    canvas.paste(small, (x, round(1024 * L.HAIR_TOP - top * k)), small)
    for box in L.LAYOUT_ERASE:  # what she holds beside her head is not the avatar's: cleared, so the redraw leaves it out
        canvas.paste((0, 0, 0, 0), tuple(round(1024 * f) for f in box))
    out.parent.mkdir(parents=True, exist_ok=True)
    kit.on_green(canvas).save(out)
    return out


def _report(errors):
    for e in errors:
        print("FAILED", e)


def _ref(path):
    out = kit.TMP / "refs" / (path.stem + "-av.png")
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True)
        rgba = Image.open(path).convert("RGBA")
        pad = Image.new("RGBA", (rgba.width + 80, rgba.height + 80), (0, 0, 0, 0))
        pad.paste(rgba, (40, 40))
        kit.on_green(pad).save(out)
    return out


# ---------- registration ----------
def _square(rgba, side=1024):
    """A keyed picture on a transparent square of `side`, centered (Gemini answers 1024 squares already)."""
    if rgba.size == (side, side):
        return rgba
    k = side / max(rgba.size)
    rgba = rgba.resize((round(rgba.width * k), round(rgba.height * k)), Image.LANCZOS)
    out = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    out.paste(rgba, ((side - rgba.width) // 2, (side - rgba.height) // 2))
    return out


def _sil(rgba, band):
    """The silhouette (alpha) inside a horizontal band (fractions of the height), small and as floats. The avatar's
    band runs from the ears to the shoulders: below a hat, around the face, where every mood keeps her outline."""
    a = np.asarray(rgba.getchannel("A").resize((REG, REG), Image.BILINEAR)).astype(np.float32) / 255
    a[:round(REG * band[0])] = 0
    a[round(REG * band[1]):] = 0
    return a


def transform(rgba, s, dx, dy):
    """Scale `rgba` by s about its center, then shift by (dx, dy) px."""
    w, h = rgba.size
    cx, cy = w / 2, h / 2
    inv = 1 / s
    return rgba.transform(rgba.size, Image.AFFINE, (inv, 0, cx - inv * (cx + dx), 0, inv, cy - inv * (cy + dy)),
                          resample=Image.BICUBIC)


def register(base, moving, band=(0.3, 0.85), scales=np.arange(0.9, 1.101, 0.01)):
    """The scale and shift that lay `moving`'s silhouette over `base`'s (circular cross-correlation per scale)."""
    b = _sil(base, band)
    fb = np.fft.fft2(b)
    best, same = (-1, 1.0, 0, 0), None
    for s in scales:
        m = _sil(transform(moving, s, 0, 0), band)
        corr = np.fft.ifft2(fb * np.conj(np.fft.fft2(m))).real
        score = corr.max() / (np.sqrt((b * b).sum() * (m * m).sum()) + 1e-6)
        dy, dx = np.unravel_index(corr.argmax(), corr.shape)
        dy, dx = (dy - REG if dy > REG // 2 else dy), (dx - REG if dx > REG // 2 else dx)
        here = (score, 1.0 if abs(s - 1) < 1e-6 else float(s), int(dx), int(dy))
        if abs(s - 1) < 1e-6:
            same = here
        if score > best[0]:
            best = here
    k = base.width / REG
    if same and best[0] - same[0] < 0.01:  # Gemini's edits usually keep the frame: take "unchanged" when it is as good
        best = same
    return best[1], best[2] * k, best[3] * k, best[0]


def refine(base, moving, box, reach=8):
    """A pixel-exact shift of `moving` onto `base` inside `box` (sum of squared differences, ±reach px)."""
    x0, y0, x1, y1 = box
    b = np.asarray(base.convert("RGB").crop(box)).astype(np.float32)
    best = (np.inf, 0, 0)
    for dy in range(-reach, reach + 1, 2):
        for dx in range(-reach, reach + 1, 2):
            m = np.asarray(moving.convert("RGB").crop((x0 - dx, y0 - dy, x1 - dx, y1 - dy))).astype(np.float32)
            err = ((b - m) ** 2).mean()
            if err < best[0]:
                best = (err, dx, dy)
    return best[1], best[2]


def splice(base, edit, frame):
    """The base with only the edit's changed eyes or mouth pasted in: a diff mask inside the frame's box, dilated and
    feathered, so swapping base and frame moves nothing else."""
    w, h = base.size
    fx0, fy0, fx1, fy1 = BOX[frame]
    box = (round(fx0 * w), round(fy0 * h), round(fx1 * w), round(fy1 * h))
    dx, dy = refine(base, edit, box)
    edit = ImageChops.offset(edit, dx, dy)
    diff = np.abs(np.asarray(base.convert("RGB")).astype(np.int16) - np.asarray(edit.convert("RGB")).astype(np.int16)).sum(2)
    mask = np.zeros((h, w), np.uint8)
    x0, y0, x1, y1 = box
    mask[y0:y1, x0:x1] = (diff[y0:y1, x0:x1] > 60) * 255
    m = Image.fromarray(mask).filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.MaxFilter(15))
    m = m.filter(ImageFilter.GaussianBlur(6))
    out = base.copy()
    out.paste(edit, (0, 0), m)
    return out


# ---------- frames ----------
def source(name):
    """The painting a frame is made from: its fix when it has one."""
    fixed = gemini.raw_path("avatar", f"{name}-fix")
    return fixed if fixed.exists() else gemini.raw_path("avatar", name)


def keyed(name):
    return _square(kit.key(kit.load(source(name))))


def frames(ids):
    """Key, register and write every frame that has been painted. Returns {name: 768 RGBA}."""
    idle = keyed("idle")
    done = {}
    bases = {"idle": idle}
    for mood in MOODS:
        if mood == "idle" or not gemini.raw_path("avatar", mood).exists():
            continue
        im = keyed(mood)
        s, dx, dy, score = register(idle, im)
        bases[mood] = transform(im, s, dx, dy)
        print(f"  {mood:11} scale {s:.2f} shift {dx:+.0f},{dy:+.0f} match {score:.3f}")
    for name, im in bases.items():
        done[name] = im
        for frame in ("blink", "talk"):
            raw = gemini.raw_path("avatar", f"{name}-{frame}")
            if raw.exists():
                ed = keyed(f"{name}-{frame}")
                s, dx, dy, _ = register(im, ed)
                done[f"{name}-{frame}"] = splice(im, transform(ed, s, dx, dy), frame)
    out = {}
    for name, im in done.items():
        if ids and name not in ids and name.split("-")[0] not in ids:
            continue
        out[name] = im.resize((SIZE, SIZE), Image.LANCZOS)
    cut = [f"{name} ({c:.0%})" for name, small in out.items() if (c := kit.straight_cut(small)) > MAX_CUT]
    if cut:  # said for all of them, before any frame is replaced
        raise RuntimeError(f"avatar: cut off along a straight line (part of the height): {', '.join(cut)}. Paint them again")
    for name, small in out.items():
        size, q = kit.save_webp(small, OUT / f"{name}.webp", 120_000, start=80)
        print(f"  {name:16} {size // 1000:3} KB q{q}")
    return out


def build(ids, repaint):
    paint(ids, repaint)
    out = frames(ids)
    sheet = Image.new("RGB", (6 * 260, -(-len(out) // 6) * 260), "#1c1733")
    for i, (_name, im) in enumerate(sorted(out.items())):
        sheet.paste(im.resize((256, 256), Image.LANCZOS), ((i % 6) * 260, (i // 6) * 260), im.resize((256, 256), Image.LANCZOS))
    (kit.TMP / "review").mkdir(parents=True, exist_ok=True)
    sheet.save(kit.TMP / "review" / "avatar.png")


# ---------- hero ----------
def hero(repaint):
    refs = [_ref(CANON_BUST)] + ([kit.TMP / "refs" / "reference.png"] if L.HERO_WITH_REFERENCE else [])
    raw = gemini.cached("hero", "hero", L.HERO, refs, repaint, aspect="16:9", size="2K")
    im = kit.load(raw)
    w, h = im.size
    ch = round(w / 1.6) if w / h < 1.6 else h  # crop to 16:10, keeping the top (her head)
    cw = round(ch * 1.6)
    crop = im.crop(((w - cw) // 2, 0, (w - cw) // 2 + cw, ch)) if ch <= h else im
    big = crop.resize((1600, 1000), Image.LANCZOS)
    size, q = kit.save_webp(big, kit.ASSETS / "hero.webp", 350_000, start=86, floor=50)
    print(f"  hero.webp {size // 1000} KB q{q}")
    face = L.PROFILE_BOX  # her face, as fractions of the source picture (set after looking at it)
    box = (round(face[0] * w), round(face[1] * h), round(face[2] * w), round(face[3] * h))
    prof = im.crop(box).resize((640, 640), Image.LANCZOS)
    size, q = kit.save_webp(prof, kit.ASSETS / "profile.webp", 120_000, start=88, floor=50)
    print(f"  profile.webp {size // 1000} KB q{q}")
