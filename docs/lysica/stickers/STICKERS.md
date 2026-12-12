# Lysica's stickers

40 static stickers (10 with the witch hat) and 8 animated ones, all
512 × 512 transparent WebP with a white die-cut outline and a caption drawn in code. This page is written by
`python3 scripts/lysica/build.py sheet`: do not edit it by hand. How she looks and why: [`../LOOK.md`](../LOOK.md).

![Every sticker on WhatsApp's wallpapers](contact-sheet.png)

## WhatsApp's rules, and how the build keeps them

From WhatsApp's sticker guidelines (github.com/WhatsApp/stickers); `build.py` fails when a file breaks one.

| Rule | Here |
|---|---|
| Static sticker: 512 × 512 WebP, transparent, under 100 KB | quality starts at 92 and steps down by 6 (never below 60) until the file fits; all fit at 92 |
| 16 px margin around the art | `kit.die_cut` fits art, caption and outline inside it; `kit.margin_ok` asserts it on every sticker and every animated frame |
| A white outline (house style: 8 px) | `kit.dilate` grows the art's silhouette with a round brush; `kit.fill_holes` closes small pockets as a die-cut would |
| Tray icon: 96 × 96 PNG under 50 KB | `stickers/tray.png`, from `hello` |
| Animated sticker: 512 × 512 WebP under 500 KB, at most 10 s | 2 to 2.5 s loops at 12 fps; quality (colour and alpha) steps down by 10 from 70 toward a 300 KB target, never past the 500 KB cap |
| A pack holds 3 to 30 stickers, all static or all animated | [`lysica.wastickers`](lysica.wastickers) holds the 30 marked in the table below, for sticker-maker apps (a zip: `title.txt`, `author.txt`, `tray.png`, the WebP files) |

## The pipeline

1. **Paint** (`gemini.py`): one `gemini-3-pro-image` call per sticker. Image 1 is `docs/lysica/canon/canon-full.webp` on green; witch stickers add `canon-witch.webp` as Image 2. The prompt is her canon paragraph, the style, the scene and the rules (flat `#00FF00` background, no green on her, no text). The answer is cached in `tmp/lysica/raw/`.
2. **Key** (`kit.key`): a soft matte from the green spill (G − max(R, B)), green unmixed and clamped near the edge, specks and stray edge bits dropped. A white background (Gemini ignored the colour twice) is flood-filled from the border instead.
3. **Lay out** (`kit.compose`): the art above, the caption across the bottom overlapping her feet by a third of its height, tilted 2 to 5 degrees. Caption: Fredoka Bold (SIL Open Font License, `scripts/lysica/font/`), white with a dark-violet edge and a dark-violet extrusion.
4. **Cut** (`kit.die_cut`): fit inside the margin, add the 8 px white outline, scale 1024 → 512.
5. **Encode** (`kit.save_webp`), then the contact sheet, the tray icon, the pack and this page.
6. **Animate** (`animate.py`): the character and the caption as two outlined layers; the body tilts, squashes or hops about her feet and holds each pose for two frames, while hearts, Zs, sparkles, dots and drops drawn in code float around her. `hello` alternates two poses: the second is a Gemini edit ("raise her waving hand higher… change nothing else") spliced in only where it differs.

## The set

✦ = witch hat. Pack = in `lysica.wastickers`.

| | Id | Caption | Tags | | Pack | Size |
|---|---|---|---|---|---|---|
| <img src="../../../packages/web/assets/lysica/stickers/hello.webp" width="72" alt=""> | `hello` | Hi! | greeting |  | yes | 41 KB |
| <img src="../../../packages/web/assets/lysica/stickers/good-morning.webp" width="72" alt=""> | `good-morning` | Good morning! | greeting |  | yes | 50 KB |
| <img src="../../../packages/web/assets/lysica/stickers/good-night.webp" width="72" alt=""> | `good-night` | Good night | greeting, sleep |  | yes | 49 KB |
| <img src="../../../packages/web/assets/lysica/stickers/on-it.webp" width="72" alt=""> | `on-it` | On it! | ack, work |  | yes | 44 KB |
| <img src="../../../packages/web/assets/lysica/stickers/done.webp" width="72" alt=""> | `done` | Done! | done |  | yes | 43 KB |
| <img src="../../../packages/web/assets/lysica/stickers/victory.webp" width="72" alt=""> | `victory` | Victory! | celebrate, done |  | yes | 53 KB |
| <img src="../../../packages/web/assets/lysica/stickers/thinking.webp" width="72" alt=""> | `thinking` | Hmm… | thinking |  | yes | 44 KB |
| <img src="../../../packages/web/assets/lysica/stickers/confused.webp" width="72" alt=""> | `confused` | Huh? | thinking, error |  | yes | 41 KB |
| <img src="../../../packages/web/assets/lysica/stickers/surprised.webp" width="72" alt=""> | `surprised` | Whoa! | emotion |  |  | 45 KB |
| <img src="../../../packages/web/assets/lysica/stickers/love.webp" width="72" alt=""> | `love` | Love it! | love, emotion |  | yes | 45 KB |
| <img src="../../../packages/web/assets/lysica/stickers/thanks.webp" width="72" alt=""> | `thanks` | Thank you! | ack, love |  | yes | 44 KB |
| <img src="../../../packages/web/assets/lysica/stickers/sorry.webp" width="72" alt=""> | `sorry` | Sorry! | error, emotion |  | yes | 40 KB |
| <img src="../../../packages/web/assets/lysica/stickers/crying.webp" width="72" alt=""> | `crying` | Waaah! | emotion, error |  | yes | 45 KB |
| <img src="../../../packages/web/assets/lysica/stickers/pouting.webp" width="72" alt=""> | `pouting` | Hmph! | emotion |  |  | 42 KB |
| <img src="../../../packages/web/assets/lysica/stickers/facepalm.webp" width="72" alt=""> | `facepalm` | Ugh… | error, humor |  | yes | 45 KB |
| <img src="../../../packages/web/assets/lysica/stickers/laughing.webp" width="72" alt=""> | `laughing` | Haha! | emotion, humor |  | yes | 43 KB |
| <img src="../../../packages/web/assets/lysica/stickers/wink.webp" width="72" alt=""> | `wink` | You got this! | love, ack | ✦ | yes | 46 KB |
| <img src="../../../packages/web/assets/lysica/stickers/tea-time.webp" width="72" alt=""> | `tea-time` | Tea time | emotion | ✦ |  | 39 KB |
| <img src="../../../packages/web/assets/lysica/stickers/working.webp" width="72" alt=""> | `working` | Working… | work |  | yes | 46 KB |
| <img src="../../../packages/web/assets/lysica/stickers/commanding.webp" width="72" alt=""> | `commanding` | Fleet, go! | work |  | yes | 48 KB |
| <img src="../../../packages/web/assets/lysica/stickers/got-your-back.webp" width="72" alt=""> | `got-your-back` | Got your back | ack, love |  | yes | 52 KB |
| <img src="../../../packages/web/assets/lysica/stickers/ok.webp" width="72" alt=""> | `ok` | OK! | ack |  | yes | 39 KB |
| <img src="../../../packages/web/assets/lysica/stickers/nope.webp" width="72" alt=""> | `nope` | Nope | error |  | yes | 39 KB |
| <img src="../../../packages/web/assets/lysica/stickers/cheering.webp" width="72" alt=""> | `cheering` | Go go go! | celebrate |  |  | 50 KB |
| <img src="../../../packages/web/assets/lysica/stickers/sleepy.webp" width="72" alt=""> | `sleepy` | So sleepy… | sleep |  | yes | 47 KB |
| <img src="../../../packages/web/assets/lysica/stickers/party.webp" width="72" alt=""> | `party` | Party! | celebrate |  | yes | 55 KB |
| <img src="../../../packages/web/assets/lysica/stickers/shrug.webp" width="72" alt=""> | `shrug` | Who knows? | humor, thinking |  | yes | 50 KB |
| <img src="../../../packages/web/assets/lysica/stickers/peek.webp" width="72" alt=""> | `peek` | Psst… | humor, greeting | ✦ |  | 41 KB |
| <img src="../../../packages/web/assets/lysica/stickers/owl-friend.webp" width="72" alt=""> | `owl-friend` | Best buddy | love | ✦ |  | 40 KB |
| <img src="../../../packages/web/assets/lysica/stickers/out-of-mana.webp" width="72" alt=""> | `out-of-mana` | Out of mana! | usage, humor | ✦ | yes | 47 KB |
| <img src="../../../packages/web/assets/lysica/stickers/switching.webp" width="72" alt=""> | `switching` | Switching! | usage, work | ✦ | yes | 44 KB |
| <img src="../../../packages/web/assets/lysica/stickers/bug-hunt.webp" width="72" alt=""> | `bug-hunt` | Bug fixed! | work, humor |  | yes | 48 KB |
| <img src="../../../packages/web/assets/lysica/stickers/ship-it.webp" width="72" alt=""> | `ship-it` | Ship it! | work, celebrate |  | yes | 50 KB |
| <img src="../../../packages/web/assets/lysica/stickers/this-is-fine.webp" width="72" alt=""> | `this-is-fine` | This is fine | humor, error |  | yes | 50 KB |
| <img src="../../../packages/web/assets/lysica/stickers/waiting.webp" width="72" alt=""> | `waiting` | Waiting… | work |  |  | 44 KB |
| <img src="../../../packages/web/assets/lysica/stickers/approve.webp" width="72" alt=""> | `approve` | Approved! | done, ack |  | yes | 48 KB |
| <img src="../../../packages/web/assets/lysica/stickers/spell.webp" width="72" alt=""> | `spell` | Magic! | witch | ✦ | yes | 42 KB |
| <img src="../../../packages/web/assets/lysica/stickers/broom.webp" width="72" alt=""> | `broom` | Off I go! | witch, greeting | ✦ |  | 49 KB |
| <img src="../../../packages/web/assets/lysica/stickers/potion.webp" width="72" alt=""> | `potion` | Brewing… | witch, work | ✦ |  | 40 KB |
| <img src="../../../packages/web/assets/lysica/stickers/stargazing.webp" width="72" alt=""> | `stargazing` | Stargazing | witch, thinking | ✦ |  | 48 KB |

## Animated

| | Id | Caption | Motion | Size |
|---|---|---|---|---|
| <img src="../../../packages/web/assets/lysica/stickers/animated/hello.webp" width="72" alt=""> | `hello` | Hi! | two-pose wave (a Gemini edit) and a small bounce | 208 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/love.webp" width="72" alt=""> | `love` | Love it! | heartbeat pulse, hearts rising at her sides | 249 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/sleepy.webp" width="72" alt=""> | `sleepy` | So sleepy… | slow breathing, Zs floating up | 258 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/victory.webp" width="72" alt=""> | `victory` | Victory! | a hop with a squash on landing, twinkling sparkles | 272 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/thinking.webp" width="72" alt=""> | `thinking` | Hmm… | a slow sway, thought dots appearing one by one | 212 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/laughing.webp" width="72" alt=""> | `laughing` | Haha! | a fast jiggle, sparkles | 216 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/on-it.webp" width="72" alt=""> | `on-it` | On it! | a hop, then sparkles by the salute | 57 KB |
| <img src="../../../packages/web/assets/lysica/stickers/animated/out-of-mana.webp" width="72" alt=""> | `out-of-mana` | Out of mana! | droop and sway, a sweat drop, mana sparkles fading | 237 KB |
