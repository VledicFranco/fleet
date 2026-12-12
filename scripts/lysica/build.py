# Lysica's build: paints (Gemini, cached) and renders her stickers, animated stickers, avatar frames, hero portrait, the
# contact sheet, the WhatsApp pack and the manifest the web UI reads.
#
#   python3 scripts/lysica/build.py [canon|stickers|animated|avatar|hero|sheet|all] [ids…] [--repaint] [--from DIR]
#
# `ids` limits a step to those stickers or moods; --repaint paints them again (it spends Gemini calls); --from DIR
# imports canon-full.png and canon-bust.png from DIR into docs/lysica/canon/ (the witch canon is painted from them).
# Outputs: packages/web/assets/lysica/ (served) and docs/lysica/ (references and the contact sheet).
import json
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

sys.dont_write_bytecode = True  # keeps scripts/lysica/ free of __pycache__ (set before the local imports below)
import gemini  # noqa: E402
import kit  # noqa: E402
from stickers import PACK, STICKERS, prompt, rot  # noqa: E402

CANON = kit.DOCS / "canon"
REFS = kit.TMP / "refs"
STK = kit.ASSETS / "stickers"

WITCH_CANON = (
    "Edit Image 1. Image 1 is the approved character reference of Lysica, an original chibi night-elf warrior girl. "
    "Lock: her face, big pale-silver sparkling eyes, the two thin violet war-paint stripes over her right eye and cheek, "
    "the small teal crescent-moon mark under her left eye, her long flowing silky snow-white hair in soft wavy strands "
    "that falls past her waist (keep it long and flowing, never puffy), her very long pointed ears, her lavender skin, "
    "her moon-silver armor, teal collar gem, dark indigo skirt, silver boots, crescent glaive, pose, proportions, outline "
    "weight and kawaii cel-shaded style. Change: she now wears a big floppy dark indigo #2b2366 witch hat with a wide "
    "brim and a tall cone whose tip bends over to one side, a silver crescent-moon charm hanging from the tip and a "
    "band of tiny gold stars around the hat; the hat sits on top of her head, both long ears poke out below the brim, "
    "and her hair falls from under it exactly as before. Amount: the hat is about as wide as her hair. Framing: zoom out so the whole figure, the whole "
    "hat with its tip and charm, and her glaive fit inside the picture with clear empty green space above the hat and on "
    "every side. Constraints: "
    "background perfectly flat solid pure green #00FF00, no floor, no shadow; no green anywhere on her; no text. "
    "Change nothing else."
)


def ref(name, top=0.05, side=0.05, tag=""):
    """A canon picture on flat green, as Gemini's reference image, with room around it (`top`, `side`: fractions of
    its height and width), since an edit keeps its reference's framing."""
    src, out = CANON / f"{name}.webp", REFS / f"{name}{tag}.png"
    if not out.exists() or out.stat().st_mtime < src.stat().st_mtime:
        REFS.mkdir(parents=True, exist_ok=True)
        rgba = Image.open(src).convert("RGBA")
        t, s, b = round(rgba.height * top), round(rgba.width * side), round(rgba.height * 0.05)
        pad = Image.new("RGBA", (rgba.width + 2 * s, rgba.height + t + b), (0, 0, 0, 0))
        pad.paste(rgba, (s, t))
        kit.on_green(pad).save(out)
    return out


def keyed(kind, name):
    return kit.trim(kit.key(kit.load(gemini.raw_path(kind, name))))


def canon(src, repaint):
    CANON.mkdir(parents=True, exist_ok=True)
    for name in ("canon-full", "canon-bust"):
        if src and (Path(src) / f"{name}.png").exists():
            kit.save_webp(kit.trim(kit.key(kit.load(Path(src) / f"{name}.png"))), CANON / f"{name}.webp", 150_000, start=90)
    gemini.cached("canon", "canon-witch", WITCH_CANON, [ref("canon-full", 0.42, 0.15, "-headroom")], repaint, aspect="2:3")
    kit.save_webp(keyed("canon", "canon-witch"), CANON / "canon-witch.webp", 150_000, start=90)
    print("canon: docs/lysica/canon/ canon-full, canon-bust, canon-witch")


def paint_stickers(todo, repaint):
    jobs = []
    for s in todo:
        refs = [ref("canon-full")] + ([ref("canon-witch")] if s["witch"] else [])
        jobs.append((gemini.cached, "stickers", s["id"], prompt(s["scene"], s["witch"]), refs, repaint))
    _, errors = gemini.run_all(jobs)
    for e in errors:
        print("FAILED", e)


def render_sticker(s):
    im = kit.die_cut(kit.compose(keyed("stickers", s["id"]), s["caption"], rot=rot(s["id"])))
    if not kit.margin_ok(im):
        raise RuntimeError(f"{s['id']} breaks the 16 px margin")
    size, q = kit.save_webp(im, STK / f"{s['id']}.webp", 100_000)
    return s["id"], im, size, q


def stickers(ids, repaint):
    todo = [s for s in STICKERS if not ids or s["id"] in ids]
    paint_stickers(todo, repaint)
    done = [render_sticker(s) for s in todo if gemini.raw_path("stickers", s["id"]).exists()]
    for sid, _im, size, q in done:
        print(f"  {sid:14} {size // 1000:3} KB  q{q}")
    review = kit.TMP / "review"
    review.mkdir(parents=True, exist_ok=True)
    if ids and done:
        row = Image.new("RGB", (len(done) * 520, 1040), kit.LIGHT)
        row.paste(kit.DARK, (0, 520, row.width, 1040))
        for j, (_sid, im, _s, _q) in enumerate(done):
            row.paste(im, (j * 520 + 4, 4), im)
            row.paste(im, (j * 520 + 4, 524), im)
        row.save(review / "stickers.png")
    return {sid: im for sid, im, _s, _q in done}


def sticker_images():
    return {s["id"]: Image.open(STK / f"{s['id']}.webp").convert("RGBA") for s in STICKERS if (STK / f"{s['id']}.webp").exists()}


def sheet():
    """The contact sheet (docs/lysica/stickers/contact-sheet.png), the tray icon and the WhatsApp pack."""
    images = sticker_images()
    cols, cell, pad, label, top = 8, 224, 24, 42, 130
    rows = -(-len(images) // cols)
    width = cols * cell + 2 * pad
    height = top + rows * (cell + label) + 230
    out = Image.new("RGB", (width, height), kit.LIGHT)
    d = ImageDraw.Draw(out)
    d.text((pad, 26), "Lysica · stickers", font=kit.font(54), fill=kit.INK)
    d.text((pad + 2, 88), f"{len(images)} stickers · 512 × 512 WebP, transparent, white die-cut · captions in Fredoka",
           font=kit.font(22, 500), fill="#5a4a7a")
    for i, s in enumerate(s for s in STICKERS if s["id"] in images):
        x, y = pad + (i % cols) * cell, top + (i // cols) * (cell + label)
        small = images[s["id"]].resize((cell - 16, cell - 16), Image.LANCZOS)
        out.paste(small, (x + 8, y), small)
        d.text((x + cell // 2, y + cell - 6), s["id"] + (" · witch" if s["witch"] else ""), font=kit.font(19, 600),
               fill=kit.INK, anchor="ma")
    y = top + rows * (cell + label) + 10
    d.rectangle((0, y, width, height), fill=kit.DARK)
    d.text((pad, y + 16), "Dark mode, at chat size", font=kit.font(24, 600), fill="#d9ccff")
    picks = ["hello", "on-it", "done", "thinking", "love", "out-of-mana", "switching", "ship-it", "spell", "good-night"]
    step = (width - 2 * pad) / len(picks)
    for i, sid in enumerate(p for p in picks if p in images):
        small = images[sid].resize((140, 140), Image.LANCZOS)
        out.paste(small, (round(pad + i * step + (step - 140) / 2), y + 60), small)
    docs = kit.DOCS / "stickers"
    size = kit.save_png(out, docs / "contact-sheet.png", 1_500_000, colors=256)
    tray = images["hello"].resize((96, 96), Image.LANCZOS)
    tray_size = kit.save_png(tray, STK / "tray.png", 50_000)
    print(f"sheet: contact-sheet.png {size // 1000} KB, tray.png {tray_size // 1000} KB")
    return images


def pack(limit=3_000_000):
    """docs/lysica/stickers/lysica.wastickers: the zip sticker-maker apps import (title, author, tray, ≤30 stickers)."""
    out = kit.DOCS / "stickers" / "lysica.wastickers"
    tmp = out.with_name(out.name + ".tmp")
    def put(z, name, data):  # a fixed date, so the same stickers always make the same pack
        z.writestr(zipfile.ZipInfo(name, date_time=(2026, 12, 12, 0, 0, 0)), data)

    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
        put(z, "title.txt", "Lysica")
        put(z, "author.txt", "Fleet")
        put(z, "tray.png", (STK / "tray.png").read_bytes())
        for sid in PACK:
            put(z, f"{sid}.webp", (STK / f"{sid}.webp").read_bytes())
    size = kit._keep(tmp, out, limit, " (WhatsApp's limit for a pack)")
    print(f"pack: lysica.wastickers {size // 1000} KB, {len(PACK)} stickers")


def catalogue():
    """docs/lysica/stickers/STICKERS.md: the rules, the pipeline and the table, written from this table (not by hand)."""
    import animate
    art = "../../../packages/web/assets/lysica/stickers"
    size = lambda p: f"{p.stat().st_size // 1000} KB" if p.exists() else "missing"  # noqa: E731
    witch = sum(s["witch"] for s in STICKERS)
    out = ["# Lysica's stickers", "",
           f"{len(STICKERS)} static stickers ({witch} with the witch hat) and {len(animate.ANIMATED)} animated ones, all",
           "512 × 512 transparent WebP with a white die-cut outline and a caption drawn in code. This page is written by",
           "`python3 scripts/lysica/build.py sheet`: do not edit it by hand. How she looks and why: [`../LOOK.md`](../LOOK.md).", "",
           "![Every sticker on WhatsApp's wallpapers](contact-sheet.png)", "",
           "## WhatsApp's rules, and how the build keeps them", "",
           "From WhatsApp's sticker guidelines (github.com/WhatsApp/stickers); `build.py` fails when a file breaks one.", "",
           "| Rule | Here |", "|---|---|",
           "| Static sticker: 512 × 512 WebP, transparent, under 100 KB | quality starts at 92 and steps down by 6 (never below 60) "
           "until the file fits; all fit at 92 |",
           "| 16 px margin around the art | `kit.die_cut` fits art, caption and outline inside it; `kit.margin_ok` asserts it on every "
           "sticker and every animated frame |",
           "| A white outline (house style: 8 px) | `kit.dilate` grows the art's silhouette with a round brush; `kit.fill_holes` closes "
           "small pockets as a die-cut would |",
           "| Tray icon: 96 × 96 PNG under 50 KB | `stickers/tray.png`, from `hello` |",
           "| Animated sticker: 512 × 512 WebP under 500 KB, at most 10 s | 2 to 2.5 s loops at 12 fps; quality (colour and "
           "alpha) steps down by 10 from 70 toward a 300 KB target, never past the 500 KB cap |",
           "| A pack holds 3 to 30 stickers, all static or all animated | [`lysica.wastickers`](lysica.wastickers) holds the 30 marked "
           "in the table below, for sticker-maker apps (a zip: `title.txt`, `author.txt`, `tray.png`, the WebP files) |", "",
           "## The pipeline", "",
           "1. **Paint** (`gemini.py`): one `gemini-3-pro-image` call per sticker. Image 1 is `docs/lysica/canon/canon-full.webp`"
           " on green; witch stickers add `canon-witch.webp` as Image 2. The prompt is her canon paragraph, the style, the scene "
           "and the rules (flat `#00FF00` background, no green on her, no text). The answer is cached in `tmp/lysica/raw/`.",
           "2. **Key** (`kit.key`): a soft matte from the green spill (G − max(R, B)), green unmixed and clamped near the edge, "
           "specks and stray edge bits dropped. A white background (Gemini ignored the colour twice) is flood-filled from the "
           "border instead.",
           "3. **Lay out** (`kit.compose`): the art above, the caption across the bottom overlapping her feet by a third of its "
           "height, tilted 2 to 5 degrees. Caption: Fredoka Bold (SIL Open Font License, `scripts/lysica/font/`), white with a "
           "dark-violet edge and a dark-violet extrusion.",
           "4. **Cut** (`kit.die_cut`): fit inside the margin, add the 8 px white outline, scale 1024 → 512.",
           "5. **Encode** (`kit.save_webp`), then the contact sheet, the tray icon, the pack and this page.",
           "6. **Animate** (`animate.py`): the character and the caption as two outlined layers; the body tilts, squashes or hops "
           "about her feet and holds each pose for two frames, while hearts, Zs, sparkles, dots and drops drawn in code float "
           "around her. `hello` alternates two poses: the second is a Gemini edit (\"raise her waving hand higher… change "
           "nothing else\") spliced in only where it differs.", "",
           "## The set", "", "✦ = witch hat. Pack = in `lysica.wastickers`.", "",
           "| | Id | Caption | Tags | | Pack | Size |", "|---|---|---|---|---|---|---|"]
    for s in STICKERS:
        out.append(f'| <img src="{art}/{s["id"]}.webp" width="72" alt=""> | `{s["id"]}` | {s["caption"]} | '
                   f'{", ".join(s["tags"])} | {"✦" if s["witch"] else ""} | {"yes" if s["id"] in PACK else ""} | '
                   f'{size(STK / (s["id"] + ".webp"))} |')
    out += ["", "## Animated", "", "| | Id | Caption | Motion | Size |", "|---|---|---|---|---|"]
    for a in animate.ANIMATED:
        cap = next(s["caption"] for s in STICKERS if s["id"] == a)
        out.append(f'| <img src="{art}/animated/{a}.webp" width="72" alt=""> | `{a}` | {cap} | {animate.MOTION[a]} | '
                   f'{size(STK / "animated" / (a + ".webp"))} |')
    (kit.DOCS / "stickers" / "STICKERS.md").write_text("\n".join(out) + "\n", encoding="utf-8")


def manifest():
    """packages/web/assets/lysica/manifest.json: every file the UI and the hub may use, by what it is for."""
    import animate
    import avatar
    rel = lambda p: p.relative_to(kit.ASSETS).as_posix()  # noqa: E731
    moods = {}
    for mood in avatar.MOODS:
        frames = {"base": kit.ASSETS / "avatar" / f"{mood}.webp"}
        for frame in ("blink", "talk"):
            frames[frame] = kit.ASSETS / "avatar" / f"{mood}-{frame}.webp"
        moods[mood] = {k: rel(p) for k, p in frames.items() if p.exists()}
    anim_av = {k: rel(kit.ASSETS / "avatar" / "animated" / f"{k}.webp") for k in ("idle", "talk")
               if (kit.ASSETS / "avatar" / "animated" / f"{k}.webp").exists()}
    data = {
        "avatar": {"size": avatar.SIZE, "moods": {m: f for m, f in moods.items() if "base" in f}, "animated": anim_av},
        "stickers": [{"id": s["id"], "file": f"stickers/{s['id']}.webp", "caption": s["caption"], "tags": s["tags"],
                      "witch": s["witch"]} for s in STICKERS if (STK / f"{s['id']}.webp").exists()],
        "animated": [{"id": f"{a}-animated", "file": f"stickers/animated/{a}.webp", "caption": next(s["caption"] for s in STICKERS if s["id"] == a)}
                     for a in animate.ANIMATED if (STK / "animated" / f"{a}.webp").exists()],
        "hero": "hero.webp", "profile": "profile.webp", "tray": "stickers/tray.png",
    }
    (kit.ASSETS / "manifest.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"manifest: {len(data['stickers'])} stickers, {len(data['animated'])} animated, {len(data['avatar']['moods'])} moods")


STEPS = ("all", "canon", "stickers", "avatar", "hero", "animated", "sheet", "manifest")


def main():
    args = sys.argv[1:]
    repaint = "--repaint" in args
    gemini.ALLOW_PAINT = "--paint" in args or repaint
    if "--from" in args and args.index("--from") + 1 >= len(args):
        sys.exit("--from needs a folder")
    src = args[args.index("--from") + 1] if "--from" in args else None
    unknown = [a for a in args if a.startswith("--") and a not in ("--paint", "--repaint", "--from")]
    words = [a for a in args if not a.startswith("--") and a != src]
    step, ids = (words[0], words[1:]) if words else ("all", [])
    if unknown or step not in STEPS:
        sys.exit(f"unknown {'option ' + unknown[0] if unknown else 'step ' + step}; steps: {', '.join(STEPS)} (see README.md)")
    if step == "canon":
        canon(src, repaint)
    if step in ("stickers", "all"):
        stickers(ids, repaint)
    if step in ("avatar", "all"):
        import avatar
        avatar.build(ids, repaint)
    if step in ("hero", "all"):
        import avatar
        avatar.hero(repaint)
    if step in ("animated", "all"):
        import animate
        animate.build(ids, repaint)
    if step in ("sheet", "all") or (step == "stickers" and not ids):
        sheet()
        pack()
        catalogue()
    if step in ("all", "sheet", "stickers", "avatar", "animated", "hero", "manifest"):
        manifest()
    print(f"Gemini calls so far: {gemini.calls_made()}")
    if gemini.ERRORS:
        sys.exit(f"{len(gemini.ERRORS)} picture(s) failed (see FAILED above)")


if __name__ == "__main__":
    main()
