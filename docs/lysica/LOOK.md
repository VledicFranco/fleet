# Lysica: how she looks

Lysica is Fleet's commander agent: an original chibi night-elf warrior girl who runs the owner's fleet of Claude Code
sessions. She is cute, confident and kind, a little playful. She is a warrior first and sometimes a witch: the witch
hat appears in about a quarter of her stickers and in one avatar mood. Every picture of her is painted by Gemini
(`gemini-3-pro-image`) from the canon pictures below and finished in code by [`scripts/lysica/`](../../scripts/lysica/README.md).

| Canon | |
|---|---|
| ![Full body, the canon](canon/canon-full.webp) | **[`canon-full.webp`](canon/canon-full.webp)**: the canon. Image 1 of every sticker prompt. |
| ![Head and shoulders](canon/canon-bust.webp) | **[`canon-bust.webp`](canon/canon-bust.webp)**: the face up close. Image 1 of the hero portrait. |
| ![With the witch hat](canon/canon-witch.webp) | **[`canon-witch.webp`](canon/canon-witch.webp)**: the canon with her witch hat, painted as a one-change edit of `canon-full`. Image 2 of every witch sticker and of the `witch` avatar mood. |

## Her look

- **Hair:** long, flowing, silky snow-white, falling past her waist in soft wavy strands with glossy highlights.
  Never short, never puffy or cloud-like (an early witch sketch had cloud hair; the canon hair wins).
- **Face:** lavender skin; big glowing pale-silver eyes with white star sparkles, set low on a big forehead; soft pink
  blush; a tiny mouth; no nose detail.
- **Ears:** very long, pointed, upswept, exaggerated to match the big head.
- **Markings:** two thin violet war-paint stripes running down over her **right** eye and cheek (the viewer's left);
  a small teal crescent-moon mark under her **left** eye (the viewer's right), never on her forehead.
- **Armor:** moon-silver with crescent filigree, a teal gem at the collar, a dark indigo skirt with silver trim, silver
  boots. Her weapon is a small crescent glaive: a short silver staff topped with a crescent-moon blade.
- **Witch variant:** a big floppy dark indigo witch hat with a wide brim and a bent tip, a silver crescent-moon charm
  hanging from the tip, and a band of tiny gold stars. Her ears poke out below the brim; her hair is unchanged.
- **Companion:** a small round snow-white owl with amber eyes (`owl-friend`).

### Palette

| Role | Hex in the prompts | As painted (sampled from `canon-full`) |
|---|---|---|
| Outline (ink) | `#2a1846` dark violet | `#342455`, `#48286f` |
| Skin | `#b9a3e3` lavender | `#b491d5` shade, `#d9b3ec` light |
| Hair | `#f4f1ff` snow white | `#f3f1fe`, `#fdfbfe` highlight |
| Armor | `#d8dbea` moon silver | `#c6c6eb`, `#bdbde9` |
| Skirt, witch hat | `#2b2366` dark indigo | `#342455` |
| Accent: gem, crescent mark, magic | `#5ef2d6` teal | as asked |
| War paint | `#8b5cd6` violet | as asked |
| Blush | `#f2a7c3` pink | as asked |
| Warm extras: stars, moon, sun | `#ffe08a` pale gold | as asked |

The palette is restrained: lavender, white, silver and indigo carry 90% of every picture; teal is the one cool accent
and pale gold the one warm one. **Green never appears on her**: it is the colour keyed out of every background.

### Proportions and style

- Chibi, about **2.5 heads tall** (between 2 and 3): a big head, big eyes, big hair and ears; small, simplified hands
  and torso.
- Eyes take a third to a half of the face, placed low, with big white shimmer highlights.
- Hair drawn as big simple masses, but always her long flowing strands.
- Bold dark-violet outlines, flat cel shading with glossy highlights, pastel rounded shapes: kawaii sticker art.
- The hero portrait is the one exception: the same character painted semi-realistically, by moonlight.

### Do and don't

| Do | Don't |
|---|---|
| Keep the war paint on her right side and the crescent under her left eye, in every picture. | Move the crescent to her forehead or mirror the markings. |
| Let the expression carry the sticker: catch the moment just before the action (the bonk about to land, the wave mid-air). | Add text inside the picture: captions are drawn in code, in Fredoka. |
| Use teal for magic and gems, pale gold for stars and moons. | Put green anywhere on her or her props. |
| Keep the hat's look exactly as in `canon-witch`. | Puff up her hair under the hat. |
| Describe her as an original night elf. | Name or imitate any existing game, franchise or character in a prompt or a doc. |

## How consistency is kept

1. **Canon pictures as Image 1.** Every sticker prompt sends `canon-full` first and names its role ("Image 1 is the
   character reference of Lysica… Draw HER, exactly as in Image 1"); witch stickers add `canon-witch` as Image 2,
   "only for the hat". The same canon paragraph, with every hex, opens every prompt (`scripts/lysica/stickers.py`).
2. **One change per edit, with locks.** The witch canon, every avatar mood, and every blink, talk or wave frame is
   an edit of an approved picture: *Lock* (what stays: framing, hair, markings, colours, style) → *Change* (one
   thing) → "Change nothing else."
3. **Framing by reference, not by numbers.** Gemini ignores "the chin at 62%" but keeps its reference's framing, so the
   avatar's idle frame is redrawn from a layout cut from `canon-full` (hair top at 16%, ears across 78% of the width),
   and every other mood is an edit of that frame. The code then registers each mood onto idle (scale and shift that
   best lay the head's silhouette over idle's) and pastes blink and talk frames in only where the eyes or the mouth
   changed, so frames swap without a jump.
4. **Look before batching.** Three pilot stickers were painted and checked before the rest; a sticker is painted again
   only when it is off-model (wrong hair, a missing or moved marking, extra limbs, text, green on her). Two were:
   `switching` and `stargazing` (crescent on the forehead, older face). Among the avatar moods, `listening` was
   painted again (the first read as a wave) and `celebrate` got one more edit (`avatar.FIX`) that turned its teal eyes
   back to pale silver.
5. **Flat green, keyed in code.** Gemini paints on `#00FF00`; `kit.key` cuts it with a soft matte and removes the
   green fringe; when Gemini ignores the colour and paints white (it did twice), a flood fill from the border cuts it,
   stopped by her bold outline.

## Research notes

What makes a chibi read as cute, and a sticker set work, from the sources below:

- **Chibi bodies are 2 to 3 heads tall.** Exaggerate the head, the eyes and the hair; simplify the hands and the torso;
  leave out nose detail ([CLIP STUDIO TIPS: chibi][cs-chibi], [Clip Studio: how to draw chibi][cs-howto],
  [Adobe: how to draw chibi][adobe-chibi]).
- **Eyes are a third to a half of the face,** placed low under a big forehead, with big white shimmer highlights
  ([CLIP STUDIO TIPS][cs-chibi], [Clip Studio][cs-howto]).
- **Hair in big simple lumps,** exaggerated like the head; for Lysica it keeps her flowing strands. Long pointed ears
  are exaggerated to match the big head ([Clip Studio][cs-howto]).
- **A restrained palette, pastel and rounded shapes, soft shading** read as friendly at chat size
  ([Adobe: sticker ideas][adobe-stickers]).
- **Expressions carry the cuteness,** and a set needs one consistent character across every sticker; catch the moment
  just before the action ([Oakgen: sticker and emoji expression sets][oakgen], [Adobe: sticker ideas][adobe-stickers]).
- **WhatsApp's limits:** each sticker under 100 KB, the 96 × 96 tray icon under 50 KB
  ([CLIP STUDIO TIPS: WhatsApp stickers][cs-whatsapp]); the full rules are in
  [`stickers/STICKERS.md`](stickers/STICKERS.md).

[cs-chibi]: https://tips.clip-studio.com/en-us/articles/4863
[cs-howto]: https://www.clipstudio.net/how-to-draw/archives/155423
[adobe-chibi]: https://www.adobe.com/uk/products/firefly/discover/how-to-draw-chibi.html
[adobe-stickers]: https://www.adobe.com/uk/products/firefly/discover/sticker-ideas.html
[oakgen]: https://oakgen.ai/blog/sticker-emoji-expression-set
[cs-whatsapp]: https://tips.clip-studio.com/ja-jp/articles/2907?org=1

## Regenerating her

```bash
python3 scripts/lysica/build.py all                 # everything from the cached paintings: no Gemini call
python3 scripts/lysica/build.py all --paint         # also paint what is not cached (spends credit)
python3 scripts/lysica/build.py stickers spell      # one sticker
python3 scripts/lysica/build.py stickers spell --repaint   # paint it again (one Gemini call)
```

Needs Python 3 with Pillow and numpy, and `GEMINI_API_KEY` (in the environment or in the gitignored `.env.local`) only
to paint. The paintings are cached in `tmp/lysica/raw/` (gitignored): a fresh clone has none, so `build.py all` there
stops at the first missing painting, and `build.py all --paint` paints everything again (64 calls: the witch canon, 40 stickers, the wave, 12 moods, one fix, 8 blink and talk
frames, the hero) and the result differs in the details. The canon pictures in `canon/` are
the anchor that keeps her the same. Steps, files and limits: [`scripts/lysica/README.md`](../../scripts/lysica/README.md).
