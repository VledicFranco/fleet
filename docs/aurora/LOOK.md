# Aurora: how she looks

Aurora is Fleet's second built-in persona of the commander: an original chibi celestial astronomer girl, keeper of a
moonlit observatory, who charts the owner's work the way she charts the stars. She is calm, graceful and kind, quietly
confident, with a gentle sense of wonder. Every picture of her is painted by Gemini (`gemini-3-pro-image`) from the canon
pictures below and finished in code by [`scripts/looks/`](../../scripts/looks/README.md), the pipeline Lysica's pictures
come from too ([`docs/lysica/LOOK.md`](../lysica/LOOK.md)).

| Canon | |
|---|---|
| ![Full body, the canon](canon/canon-full.webp) | **[`canon-full.webp`](canon/canon-full.webp)**: the canon. Image 1 of every sticker prompt. Painted by Gemini as a chibi from a reference picture the owner gave (not in the repository). |
| ![Head and shoulders](canon/canon-bust.webp) | **[`canon-bust.webp`](canon/canon-bust.webp)**: the face up close, a one-change edit of `canon-full`. Image 1 of the hero portrait. |

## Her look

- **Hair:** long, flowing, silky silver-white with a soft lavender sheen, past her waist in loose soft waves; side-swept
  bangs. Never short, never puffy.
- **Hair ornament:** a small silver-and-gold star-flower on the **right** side of her head (the viewer's left), with a
  thin braid beside it.
- **Face:** fair skin; big gentle lavender-violet eyes with white star-shaped highlights; soft pink blush; a tiny mouth;
  no nose detail; small human ears mostly hidden by her hair.
- **Clothes:** a midnight-navy tailcoat with a high collar, gold trim and fine gold constellation embroidery; one gold
  epaulette on her right shoulder (the viewer's left); a pale silver-grey waistcoat with gold buttons; a white ruffled
  cravat with a small gold brooch; black gloves; a short pleated navy skirt, dark brown tights, navy ankle boots. Her
  coat's tails and short shoulder cape carry gold constellations and a compass-rose motif.
- **Her thing:** a small brass armillary sphere (thin gold rings around a tiny glowing star). Her companion in
  `star-friend` is a small round living star.
- **No variant:** she has one look in every sticker and avatar mood (Lysica's witch hat has no counterpart).

### Palette

| Role | Hex in the prompts |
|---|---|
| Outline (ink), caption edge | `#1b1f3b` deep navy |
| Skin | `#f7e6dc` fair |
| Hair | `#eef0fa` silver-white |
| Eyes | `#a58bd9` lavender-violet |
| Coat, skirt | `#1f2550` midnight navy |
| Trim, embroidery, sphere: the warm accent | `#d8b25e` gold |
| Waistcoat | `#c9cdd9` pale silver-grey |
| Starlight, magic, the animations' sparkles: the cool accent | `#bfe4ff` ice blue |

Navy, silver-white and gold carry almost every picture. **Green never appears on her**: it is the colour keyed out of
every background.

### Do and don't

| Do | Don't |
|---|---|
| Keep the star-flower and the epaulette on her right side (the viewer's left). | Mirror them, or move the ornament to the top of her head. |
| Give her the armillary sphere, a telescope or a star chart as props. | Give her a weapon: she commands by knowing where everything is. |
| Use ice blue for magic and starlight, gold for metal and embroidery. | Put green anywhere on her or her props. |
| Describe her as an original celestial astronomer. | Name or imitate any existing game, franchise or character in a prompt or a doc. |

## How she was made

1. **Canon from a reference.** `build.py canon --look aurora --reference PICTURE --paint` copies the owner's picture to
   `tmp/aurora/refs/` (gitignored) and paints `canon-full` from it: only the girl, as a chibi on flat green, with none
   of the picture's background. `canon-bust` is a zoomed-out head-and-shoulders edit of `canon-full`, keyed without its
   bottom edge (a bust is cut there).
2. **The same pipeline as Lysica's.** Sticker prompts open with `canon-full` and the canon paragraph with every hex
   (`scripts/looks/look_aurora.py`); avatar moods, blinks and talk frames are one-change edits of the idle frame; the
   hero portrait sends `canon-bust` and the reference picture.
3. **Her avatar layout skips the sphere.** The idle frame is redrawn from the top 22% of `canon-full`
   (`HEAD_PART`), with the sphere she holds out and the hand holding it erased first (`LAYOUT_ERASE`): left in, it read
   as part of her head and shrank her. The erased box leaves a straight edge through her arm, and Gemini copies it: the
   idle prompt says to paint the arm it cut away, and the build refuses an avatar frame with a long straight edge.
4. **Look before batching.** Three pilots (`hello`, `spell`, `out-of-mana`) were checked on light and dark backgrounds
   before the rest. `crying` was painted twice more: its first two paintings cut off her legs, so its scene now asks for
   her whole figure. Every avatar frame was painted twice: in the first set her arm was cut off in seven moods, and
   four had white gloves or none, so those prompts now name the black glove. 81 Gemini calls in all.

## Regenerating her

```bash
python3 scripts/looks/build.py all --look aurora           # everything from the cached paintings: no Gemini call
python3 scripts/looks/build.py all --look aurora --paint   # also paint what is not cached (spends credit)
python3 scripts/looks/build.py stickers spell --look aurora --repaint   # paint one again (one Gemini call)
```

The paintings are cached in `tmp/aurora/raw/` (gitignored), and the reference picture in `tmp/aurora/refs/`. A fresh
clone has neither: `canon/` is the anchor, and painting the canon again needs a reference.
