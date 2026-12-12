# scripts/lysica: Lysica's picture pipeline

This folder paints Lysica, Fleet's commander agent, with Gemini and finishes every picture in code: her WhatsApp
stickers (static and animated), the avatar frames the chat UI swaps, the hero portrait, the contact sheet and the
manifest the web UI reads. Her look, and why: [`docs/lysica/LOOK.md`](../../docs/lysica/LOOK.md). The sticker set and
WhatsApp's rules: [`docs/lysica/stickers/STICKERS.md`](../../docs/lysica/stickers/STICKERS.md).

```bash
python3 scripts/lysica/build.py all                       # everything, from the cached paintings (no Gemini call)
python3 scripts/lysica/build.py all --paint               # also paint what is not cached yet (spends Gemini credit)
python3 scripts/lysica/build.py manifest                  # only manifest.json, from the files in assets/lysica/
python3 scripts/lysica/build.py stickers [ids…]           # stickers (all: also the sheet, the pack, STICKERS.md)
python3 scripts/lysica/build.py avatar [moods…]           # avatar frames
python3 scripts/lysica/build.py animated [ids…|avatar]    # animated stickers; "avatar": the two avatar loops
python3 scripts/lysica/build.py hero                      # hero.webp and profile.webp
python3 scripts/lysica/build.py sheet                     # contact sheet, tray icon, pack, STICKERS.md, manifest
python3 scripts/lysica/build.py stickers spell --repaint  # paint one again (spends one Gemini call)
python3 scripts/lysica/build.py canon --from DIR          # import canon-full.png and canon-bust.png, paint the witch canon
```

Needs Python 3 with Pillow and numpy (nothing else). Painting needs `GEMINI_API_KEY`, from the environment or from
`.env.local` at the repository root (gitignored); the key is never printed or written anywhere else. `LYSICA_MODEL`
overrides the model (default `gemini-3-pro-image`). Gemini is called only when the command says so: `--paint` paints
what is not cached yet, `--repaint` paints the named pictures again; without either, a missing painting stops the
build with its name. Paintings are cached in `tmp/lysica/raw/` (gitignored, about 38 MB, not in the repository): a
fresh clone has none, so keep a copy of that folder if you want to rebuild these exact pictures. Every call is logged
in `tmp/lysica/calls.jsonl`. A picture over its limit fails the build and leaves the committed file as it was.

## Files

| File | What it does |
|---|---|
| `gemini.py` | The REST client: reference images first, then the prompt; retries 429 and 5xx with backoff; four at a time; caches answers; logs calls. |
| `kit.py` | Chroma key (soft matte + despill, white-background fallback), trim, caption in Fredoka, layout, die-cut outline, WebP encoder that steps quality down to a size limit. |
| `stickers.py` | The sticker table (id, caption, tags, witch, scene) and the canon, witch, style and rules text every prompt is built from. |
| `avatar.py` | Avatar moods, blink and talk frames (edit, register, splice), and the hero portrait with its profile crop. |
| `animate.py` | Animated stickers (layers, motion, floating shapes) and the avatar's idle and talk loops. |
| `build.py` | The command line; the contact sheet, the tray icon, the `.wastickers` pack, `STICKERS.md` and `manifest.json`. |
| `font/` | Fredoka (SIL Open Font License 1.1, `font/OFL.txt`), the captions' typeface. |

## Outputs

| Where | What | Limit |
|---|---|---|
| `packages/web/assets/lysica/stickers/<id>.webp` | static stickers, 512 × 512 | 100 KB each |
| `packages/web/assets/lysica/stickers/animated/<id>.webp` | animated stickers, 512 × 512 | 500 KB each |
| `packages/web/assets/lysica/stickers/tray.png` | WhatsApp tray icon, 96 × 96 | 50 KB |
| `packages/web/assets/lysica/avatar/<mood>[-blink\|-talk].webp` | avatar frames, 768 × 768, one framing | 120 KB each |
| `packages/web/assets/lysica/avatar/animated/{idle,talk}.webp` | avatar loops, 512 × 512 | 600 KB each |
| `packages/web/assets/lysica/hero.webp`, `profile.webp` | hero 1600 × 1000, profile 640 × 640 | 350 KB, 120 KB |
| `packages/web/assets/lysica/manifest.json` | every file above by purpose; its keys are stable | |
| `docs/lysica/canon/` | the canon pictures every prompt starts from | |
| `docs/lysica/stickers/` | contact sheet, `STICKERS.md`, `lysica.wastickers` | sheet 1.5 MB, pack 3 MB |

Every limit is checked when the file is written: a picture that breaks one fails the build (non-zero exit) and the
committed file stays as it was. An unknown step or option is refused.

## How a sticker is made

1. `stickers.prompt()` builds the prompt; `gemini.cached()` paints it with `canon-full` (and `canon-witch`) as
   reference images, on a flat `#00FF00` background.
2. `kit.key()` cuts the green out; `kit.compose()` puts the caption under her; `kit.die_cut()` fits both inside
   WhatsApp's 16 px margin with an 8 px white outline; `kit.save_webp()` writes it under 100 KB.
3. Off-model paintings (wrong hair, a missing or moved marking, extra limbs, text in the picture, green on her) are
   painted again with `--repaint`; nothing else is.

## How an avatar frame is made

The idle frame is redrawn from a layout cut from `canon-full` (Gemini keeps a reference's framing, it ignores
percentages). Every other mood is a one-change edit of idle; `avatar.register()` finds the scale and shift that lay its
silhouette (the band from the ears to the shoulders, below any hat) over idle's. A blink or talk frame is an edit of
its mood; `avatar.splice()` pastes in only the pixels that changed inside the eye or mouth box (dilated, feathered), so
swapping frames moves nothing else.
