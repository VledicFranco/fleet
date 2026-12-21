# scripts/looks: the commander's picture pipeline

This folder paints each look of Fleet's commander, one per built-in persona (Lysica, Aurora), with Gemini and
finishes every picture in code: her WhatsApp stickers (static and animated), the avatar frames the chat UI swaps, the
hero portrait, the contact sheet and the manifest the web UI reads. One pipeline, one module of text per look:
`look_lysica.py` and `look_aurora.py` hold who she is in pictures (the canon paragraph, the palette, the sticker
scenes, the avatar moods, the hero), `look.py` picks one with `--look NAME` (default `lysica`), and every other file
is the same for all. Each look, and why: [`docs/lysica/LOOK.md`](../../docs/lysica/LOOK.md),
[`docs/aurora/LOOK.md`](../../docs/aurora/LOOK.md). The sticker sets and WhatsApp's rules:
[`docs/lysica/stickers/STICKERS.md`](../../docs/lysica/stickers/STICKERS.md).

```bash
python3 scripts/looks/build.py all                       # Lysica, from the cached paintings (no Gemini call)
python3 scripts/looks/build.py all --look aurora         # Aurora, the same way
python3 scripts/looks/build.py all --paint               # also paint what is not cached yet (spends Gemini credit)
python3 scripts/looks/build.py manifest                  # only manifest.json, from the files in assets/<look>/
python3 scripts/looks/build.py stickers [ids…]           # stickers (all: also the sheet, the pack, STICKERS.md)
python3 scripts/looks/build.py avatar [moods…]           # avatar frames
python3 scripts/looks/build.py animated [ids…|avatar]    # animated stickers; "avatar": the two avatar loops
python3 scripts/looks/build.py hero                      # hero.webp and profile.webp
python3 scripts/looks/build.py sheet                     # contact sheet, tray icon, pack, STICKERS.md, manifest
python3 scripts/looks/build.py stickers spell --repaint  # paint one again (spends one Gemini call)
python3 scripts/looks/build.py canon --from DIR          # Lysica: import canon-full.png and canon-bust.png, paint the witch canon
python3 scripts/looks/build.py canon --look aurora --reference PICTURE --paint   # Aurora: paint her canon from a reference
```

A look whose `CANON_FROM` is `"import"` (Lysica) takes its two canon pictures from a folder; one whose `CANON_FROM` is
`"reference"` (Aurora) has them painted from a picture the owner gives (`--reference`, copied to
`tmp/<look>/refs/reference.png`, never committed): `canon-full` the whole girl, `canon-bust` an edit of it.

Needs Python 3 with Pillow and numpy (nothing else). Painting needs `GEMINI_API_KEY`, from the environment or from
`.env.local` at the repository root (gitignored); the key is never printed or written anywhere else. `LYSICA_MODEL`
overrides the model (default `gemini-3-pro-image`). Gemini is called only when the command says so: `--paint` paints
what is not cached yet, `--repaint` paints the named pictures again; without either, a missing painting stops the
build with its name. Paintings are cached in `tmp/<look>/raw/` (gitignored, about 38 MB a look, not in the repository): a
fresh clone has none, so keep a copy of that folder if you want to rebuild these exact pictures. Every call is logged
in `tmp/<look>/calls.jsonl`. A picture over its limit fails the build and leaves the committed file as it was.

## Files

| File | What it does |
|---|---|
| `gemini.py` | The REST client: reference images first, then the prompt; retries 429 and 5xx with backoff; four at a time; caches answers; logs calls. |
| `kit.py` | Chroma key (soft matte + despill, white-background fallback), trim, caption in Fredoka, layout, die-cut outline, WebP encoder that steps quality down to a size limit. |
| `look.py` | Reads `--look` and gives every other file the look's module and folders (`assets/<look>/`, `docs/<look>/`, `tmp/<look>/`). |
| `look_lysica.py`, `look_aurora.py` | One look each: its canon, variant (Lysica's witch hat), style and rules text, palette, sticker table and pack, avatar moods and boxes, hero prompt and profile crop. |
| `stickers.py` | The sticker prompt, built from the look's canon, variant, style and rules text, and the sticker table's checks. |
| `avatar.py` | Avatar moods, blink and talk frames (edit, register, splice), and the hero portrait with its profile crop. |
| `animate.py` | Animated stickers (layers, motion, floating shapes) and the avatar's idle and talk loops. |
| `build.py` | The command line; the contact sheet, the tray icon, the `.wastickers` pack, `STICKERS.md` and `manifest.json`. |
| `font/` | Fredoka (SIL Open Font License 1.1, `font/OFL.txt`), the captions' typeface. |

## Outputs

| Where | What | Limit |
|---|---|---|
| `packages/web/assets/<look>/stickers/<id>.webp` | static stickers, 512 × 512 | 100 KB each |
| `packages/web/assets/<look>/stickers/animated/<id>.webp` | animated stickers, 512 × 512 | 500 KB each |
| `packages/web/assets/<look>/stickers/tray.png` | WhatsApp tray icon, 96 × 96 | 50 KB |
| `packages/web/assets/<look>/avatar/<mood>[-blink\|-talk].webp` | avatar frames, 768 × 768, one framing | 120 KB each |
| `packages/web/assets/<look>/avatar/animated/{idle,talk}.webp` | avatar loops, 512 × 512 | 600 KB each |
| `packages/web/assets/<look>/hero.webp`, `profile.webp` | hero 1600 × 1000, profile 640 × 640 | 350 KB, 120 KB |
| `packages/web/assets/<look>/manifest.json` | every file above by purpose; its keys are stable | |
| `docs/<look>/canon/` | the canon pictures every prompt starts from | |
| `docs/<look>/stickers/` | contact sheet, `STICKERS.md`, `<look>.wastickers` | sheet 1.5 MB, pack 3 MB |

Every limit is checked when the file is written: a picture that breaks one fails the build (non-zero exit) and the
committed file stays as it was. An unknown step or option is refused.

## How a sticker is made

1. `stickers.prompt()` builds the prompt; `gemini.cached()` paints it with `canon-full` (and the variant's canon, Lysica's `canon-witch`) as
   reference images, on a flat `#00FF00` background.
2. `kit.key()` cuts the green out; `kit.compose()` puts the caption under her; `kit.die_cut()` fits both inside
   WhatsApp's 16 px margin with an 8 px white outline; `kit.save_webp()` writes it under 100 KB.
3. Off-model paintings (wrong hair, a missing or moved marking, extra limbs, text in the picture, green on her) are
   painted again with `--repaint`; nothing else is.

## How an avatar frame is made

The idle frame is redrawn from a layout cut from `canon-full` (Gemini keeps a reference's framing, it ignores
percentages); a look names the part of it that is her head (`HEAD_PART`) and what to erase first (`LAYOUT_ERASE`:
Aurora's armillary sphere; the erased box leaves a straight edge, so her idle prompt asks for the arm it cut away). A frame
with edge pixels along more than 12% of its height in one column was cut off by a vertical line, and the build stops
before it replaces any frame (`kit.straight_cut()`; a tilted cut is for your eyes).
Every other mood is a one-change edit of idle; `avatar.register()` finds the scale and shift that lay its
silhouette (the band from the ears to the shoulders, below any hat) over idle's. A blink or talk frame is an edit of
its mood; `avatar.splice()` pastes in only the pixels that changed inside the eye or mouth box (dilated, feathered), so
swapping frames moves nothing else.
