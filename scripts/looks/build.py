# The looks' build: paints (Gemini, cached) and renders a built-in look's stickers, animated stickers, avatar frames, hero
# portrait, the contact sheet, the WhatsApp pack and the manifest the web UI reads.
#
#   python3 scripts/looks/build.py [canon|stickers|animated|avatar|hero|sheet|all] [ids…] [--look NAME] [--paint]
#                                  [--repaint] [--from DIR] [--reference FILE]
#
# --look picks the look (look.py; default lysica). `ids` limits a step to those stickers or moods; --repaint paints them
# again (it spends Gemini calls). The canon: a look with CANON_FROM "import" takes canon-full.png and canon-bust.png from
# --from DIR; one with "reference" has them painted from --reference FILE (any picture of her). Its variant's canon, if
# it has one, is painted from canon-full. Outputs: packages/web/assets/<look>/ (served) and docs/<look>/ (canon, sheet).
import json
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

sys.dont_write_bytecode = True  # keeps scripts/looks/ free of __pycache__ (set before the local imports below)
import gemini  # noqa: E402
import kit  # noqa: E402
import look  # noqa: E402
from look import L  # noqa: E402
from stickers import PACK, STICKERS, prompt, rot  # noqa: E402

CANON = kit.DOCS / "canon"
REFS = kit.TMP / "refs"
STK = kit.ASSETS / "stickers"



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


def keyed(kind, name, bottom=True):
    return kit.trim(kit.key(kit.load(gemini.raw_path(kind, name)), bottom=bottom))


def reference_picture(src):
    """The picture a look's canon is painted from, kept in tmp/<look>/refs/ so a repaint needs no --reference again."""
    out = REFS / "reference.png"
    if src:
        REFS.mkdir(parents=True, exist_ok=True)
        Image.open(src).convert("RGB").save(out)
    if not out.exists():
        sys.exit(f"{L.NAME}'s canon is painted from a picture of her: give it with --reference FILE")
    return out


def canon(src, reference, ids, repaint):
    CANON.mkdir(parents=True, exist_ok=True)
    want = lambda name: not ids or name in ids  # noqa: E731
    if L.CANON_FROM == "import":
        for name in ("canon-full", "canon-bust"):
            if src and (Path(src) / f"{name}.png").exists():
                kit.save_webp(kit.trim(kit.key(kit.load(Path(src) / f"{name}.png"))), CANON / f"{name}.webp", 150_000, start=90)
    else:
        if want("canon-full"):
            gemini.cached("canon", "canon-full", L.CANON_FULL, [reference_picture(reference)], repaint, aspect="3:4")
            kit.save_webp(keyed("canon", "canon-full"), CANON / "canon-full.webp", 150_000, start=90)
        if want("canon-bust"):
            gemini.cached("canon", "canon-bust", L.CANON_BUST, [ref("canon-full")], repaint, aspect="1:1")
            kit.save_webp(keyed("canon", "canon-bust", bottom=False), CANON / "canon-bust.webp", 150_000, start=90)
    names = ["canon-full", "canon-bust"]
    if L.VARIANT_CANON and want(f"canon-{L.VARIANT_TAG}"):
        name = f"canon-{L.VARIANT_TAG}"
        gemini.cached("canon", name, L.VARIANT_CANON, [ref("canon-full", 0.42, 0.15, "-headroom")], repaint, aspect="2:3")
        kit.save_webp(keyed("canon", name), CANON / f"{name}.webp", 150_000, start=90)
        names.append(name)
    print(f"canon: docs/{look.NAME}/canon/ {', '.join(names)}")


def paint_stickers(todo, repaint):
    jobs = []
    for s in todo:
        refs = [ref("canon-full")] + ([ref(f"canon-{L.VARIANT_TAG}")] if s["witch"] else [])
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
    """The contact sheet (docs/<look>/stickers/contact-sheet.png), the tray icon and the WhatsApp pack."""
    images = sticker_images()
    cols, cell, pad, label, top = 8, 224, 24, 42, 130
    rows = -(-len(images) // cols)
    width = cols * cell + 2 * pad
    height = top + rows * (cell + label) + 230
    out = Image.new("RGB", (width, height), kit.LIGHT)
    d = ImageDraw.Draw(out)
    d.text((pad, 26), f"{L.NAME} · stickers", font=kit.font(54), fill=kit.INK)
    d.text((pad + 2, 88), f"{len(images)} stickers · 512 × 512 WebP, transparent, white die-cut · captions in Fredoka",
           font=kit.font(22, 500), fill=L.SHEET_TINT)
    for i, s in enumerate(s for s in STICKERS if s["id"] in images):
        x, y = pad + (i % cols) * cell, top + (i // cols) * (cell + label)
        small = images[s["id"]].resize((cell - 16, cell - 16), Image.LANCZOS)
        out.paste(small, (x + 8, y), small)
        d.text((x + cell // 2, y + cell - 6), s["id"] + (f" · {L.VARIANT_TAG}" if s["witch"] else ""), font=kit.font(19, 600),
               fill=kit.INK, anchor="ma")
    y = top + rows * (cell + label) + 10
    d.rectangle((0, y, width, height), fill=kit.DARK)
    d.text((pad, y + 16), "Dark mode, at chat size", font=kit.font(24, 600), fill=L.SHEET_DARK_TEXT)
    picks = L.SHEET_PICKS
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
    """docs/<look>/stickers/<look>.wastickers: the zip sticker-maker apps import (title, author, tray, ≤30 stickers)."""
    out = kit.DOCS / "stickers" / f"{look.NAME}.wastickers"
    tmp = out.with_name(out.name + ".tmp")
    def put(z, name, data):  # a fixed date, so the same stickers always make the same pack
        z.writestr(zipfile.ZipInfo(name, date_time=(2026, 12, 12, 0, 0, 0)), data)

    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
        put(z, "title.txt", L.NAME)
        put(z, "author.txt", "Fleet")
        put(z, "tray.png", (STK / "tray.png").read_bytes())
        for sid in PACK:
            put(z, f"{sid}.webp", (STK / f"{sid}.webp").read_bytes())
    size = kit._keep(tmp, out, limit, " (WhatsApp's limit for a pack)")
    print(f"pack: {look.NAME}.wastickers {size // 1000} KB, {len(PACK)} stickers")


def catalogue():
    """docs/<look>/stickers/STICKERS.md: the rules, the pipeline and the table, written from this table (not by hand)."""
    import animate
    art = f"../../../packages/web/assets/{look.NAME}/stickers"
    size = lambda p: f"{p.stat().st_size // 1000} KB" if p.exists() else "missing"  # noqa: E731
    witch = sum(s["witch"] for s in STICKERS)
    variant = f" ({witch} with the {L.VARIANT_NAME})" if L.VARIANT else ""
    pack_name = f"{look.NAME}.wastickers"
    cmd = "python3 scripts/looks/build.py sheet" + ("" if look.NAME == "lysica" else f" --look {look.NAME}")
    out = [f"# {L.NAME}'s stickers", "",
           f"{len(STICKERS)} static stickers{variant} and {len(animate.ANIMATED)} animated ones, all",
           "512 × 512 transparent WebP with a white die-cut outline and a caption drawn in code. This page is written by",
           f"`{cmd}`: do not edit it by hand. How she looks and why: [`../LOOK.md`](../LOOK.md).", "",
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
           f"| A pack holds 3 to 30 stickers, all static or all animated | [`{pack_name}`]({pack_name}) holds the 30 marked "
           "in the table below, for sticker-maker apps (a zip: `title.txt`, `author.txt`, `tray.png`, the WebP files) |", "",
           "## The pipeline", "",
           f"1. **Paint** (`gemini.py`): one `gemini-3-pro-image` call per sticker. Image 1 is `docs/{look.NAME}/canon/canon-full.webp`"
           + (f" on green; {L.VARIANT_TAG} stickers add `canon-{L.VARIANT_TAG}.webp` as Image 2." if L.VARIANT else " on green.")
           + " The prompt is her canon paragraph, the style, the scene "
           f"and the rules (flat `#00FF00` background, no green on her, no text). The answer is cached in `tmp/{look.NAME}/raw/`.",
           "2. **Key** (`kit.key`): a soft matte from the green spill (G − max(R, B)), green unmixed and clamped near the edge, "
           "specks and stray edge bits dropped. A white background (Gemini ignored the colour twice) is flood-filled from the "
           "border instead.",
           "3. **Lay out** (`kit.compose`): the art above, the caption across the bottom overlapping her feet by a third of its "
           "height, tilted 2 to 5 degrees. Caption: Fredoka Bold (SIL Open Font License, `scripts/looks/font/`), white with a "
           "dark-violet edge and a dark-violet extrusion.",
           "4. **Cut** (`kit.die_cut`): fit inside the margin, add the 8 px white outline, scale 1024 → 512.",
           "5. **Encode** (`kit.save_webp`), then the contact sheet, the tray icon, the pack and this page.",
           "6. **Animate** (`animate.py`): the character and the caption as two outlined layers; the body tilts, squashes or hops "
           "about her feet and holds each pose for two frames, while hearts, Zs, sparkles, dots and drops drawn in code float "
           "around her. `hello` alternates two poses: the second is a Gemini edit (\"raise her waving hand higher… change "
           "nothing else\") spliced in only where it differs.", "",
           "## The set", "", (f"✦ = {L.VARIANT_NAME}. " if L.VARIANT else "") + f"Pack = in `{pack_name}`.", "",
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
    """packages/web/assets/<look>/manifest.json: every file the UI and the hub may use, by what it is for."""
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
    valued = {"--from": None, "--reference": None, "--look": None}  # options that take a value
    for opt in valued:
        if opt in args:
            if args.index(opt) + 1 >= len(args):
                sys.exit(f"{opt} needs a value")
            valued[opt] = args[args.index(opt) + 1]
    src, reference = valued["--from"], valued["--reference"]
    unknown = [a for a in args if a.startswith("--") and a not in ("--paint", "--repaint", *valued)]
    words = [a for a in args if not a.startswith("--") and a not in valued.values()]
    step, ids = (words[0], words[1:]) if words else ("all", [])
    if unknown or step not in STEPS:
        sys.exit(f"unknown {'option ' + unknown[0] if unknown else 'step ' + step}; steps: {', '.join(STEPS)} (see README.md)")
    if step == "canon":
        canon(src, reference, ids, repaint)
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
    print(f"{L.NAME}: Gemini calls so far: {gemini.calls_made()}")
    if gemini.ERRORS:
        sys.exit(f"{len(gemini.ERRORS)} picture(s) failed (see FAILED above)")


if __name__ == "__main__":
    main()
