# Aurora's stickers

40 static stickers and 8 animated ones, all
512 × 512 transparent WebP with a white die-cut outline and a caption drawn in code. This page is written by
`python3 scripts/looks/build.py sheet --look aurora`: do not edit it by hand. How she looks and why: [`../LOOK.md`](../LOOK.md).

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
| A pack holds 3 to 30 stickers, all static or all animated | [`aurora.wastickers`](aurora.wastickers) holds the 30 marked in the table below, for sticker-maker apps (a zip: `title.txt`, `author.txt`, `tray.png`, the WebP files) |

## The pipeline

1. **Paint** (`gemini.py`): one `gemini-3-pro-image` call per sticker. Image 1 is `docs/aurora/canon/canon-full.webp` on green. The prompt is her canon paragraph, the style, the scene and the rules (flat `#00FF00` background, no green on her, no text). The answer is cached in `tmp/aurora/raw/`.
2. **Key** (`kit.key`): a soft matte from the green spill (G − max(R, B)), green unmixed and clamped near the edge, specks and stray edge bits dropped. A white background (Gemini ignored the colour twice) is flood-filled from the border instead.
3. **Lay out** (`kit.compose`): the art above, the caption across the bottom overlapping her feet by a third of its height, tilted 2 to 5 degrees. Caption: Fredoka Bold (SIL Open Font License, `scripts/looks/font/`), white with a dark-violet edge and a dark-violet extrusion.
4. **Cut** (`kit.die_cut`): fit inside the margin, add the 8 px white outline, scale 1024 → 512.
5. **Encode** (`kit.save_webp`), then the contact sheet, the tray icon, the pack and this page.
6. **Animate** (`animate.py`): the character and the caption as two outlined layers; the body tilts, squashes or hops about her feet and holds each pose for two frames, while hearts, Zs, sparkles, dots and drops drawn in code float around her. `hello` alternates two poses: the second is a Gemini edit ("raise her waving hand higher… change nothing else") spliced in only where it differs.

## The set

Pack = in `aurora.wastickers`.

| | Id | Caption | Tags | | Pack | Size |
|---|---|---|---|---|---|---|
| <img src="../../../packages/web/assets/aurora/stickers/hello.webp" width="72" alt=""> | `hello` | Hi! | greeting |  | yes | 39 KB |
| <img src="../../../packages/web/assets/aurora/stickers/good-morning.webp" width="72" alt=""> | `good-morning` | Good morning! | greeting |  | yes | 49 KB |
| <img src="../../../packages/web/assets/aurora/stickers/good-night.webp" width="72" alt=""> | `good-night` | Good night | greeting, sleep |  | yes | 49 KB |
| <img src="../../../packages/web/assets/aurora/stickers/on-it.webp" width="72" alt=""> | `on-it` | On it! | ack, work |  | yes | 41 KB |
| <img src="../../../packages/web/assets/aurora/stickers/done.webp" width="72" alt=""> | `done` | Done! | done |  | yes | 48 KB |
| <img src="../../../packages/web/assets/aurora/stickers/victory.webp" width="72" alt=""> | `victory` | Victory! | celebrate, done |  | yes | 52 KB |
| <img src="../../../packages/web/assets/aurora/stickers/thinking.webp" width="72" alt=""> | `thinking` | Hmm… | thinking |  | yes | 44 KB |
| <img src="../../../packages/web/assets/aurora/stickers/confused.webp" width="72" alt=""> | `confused` | Huh? | thinking, error |  | yes | 47 KB |
| <img src="../../../packages/web/assets/aurora/stickers/surprised.webp" width="72" alt=""> | `surprised` | Whoa! | emotion |  |  | 49 KB |
| <img src="../../../packages/web/assets/aurora/stickers/love.webp" width="72" alt=""> | `love` | Love it! | love, emotion |  | yes | 39 KB |
| <img src="../../../packages/web/assets/aurora/stickers/thanks.webp" width="72" alt=""> | `thanks` | Thank you! | ack, love |  | yes | 40 KB |
| <img src="../../../packages/web/assets/aurora/stickers/sorry.webp" width="72" alt=""> | `sorry` | Sorry! | error, emotion |  | yes | 46 KB |
| <img src="../../../packages/web/assets/aurora/stickers/crying.webp" width="72" alt=""> | `crying` | Waaah! | emotion, error |  | yes | 45 KB |
| <img src="../../../packages/web/assets/aurora/stickers/pouting.webp" width="72" alt=""> | `pouting` | Hmph! | emotion |  |  | 42 KB |
| <img src="../../../packages/web/assets/aurora/stickers/facepalm.webp" width="72" alt=""> | `facepalm` | Ugh… | error, humor |  | yes | 50 KB |
| <img src="../../../packages/web/assets/aurora/stickers/laughing.webp" width="72" alt=""> | `laughing` | Haha! | emotion, humor |  | yes | 46 KB |
| <img src="../../../packages/web/assets/aurora/stickers/wink.webp" width="72" alt=""> | `wink` | You got this! | love, ack |  | yes | 54 KB |
| <img src="../../../packages/web/assets/aurora/stickers/tea-time.webp" width="72" alt=""> | `tea-time` | Tea time | emotion |  |  | 49 KB |
| <img src="../../../packages/web/assets/aurora/stickers/working.webp" width="72" alt=""> | `working` | Working… | work |  | yes | 47 KB |
| <img src="../../../packages/web/assets/aurora/stickers/commanding.webp" width="72" alt=""> | `commanding` | Fleet, go! | work |  | yes | 50 KB |
| <img src="../../../packages/web/assets/aurora/stickers/got-your-back.webp" width="72" alt=""> | `got-your-back` | Got your back | ack, love |  | yes | 56 KB |
| <img src="../../../packages/web/assets/aurora/stickers/ok.webp" width="72" alt=""> | `ok` | OK! | ack |  | yes | 44 KB |
| <img src="../../../packages/web/assets/aurora/stickers/nope.webp" width="72" alt=""> | `nope` | Nope | error |  | yes | 35 KB |
| <img src="../../../packages/web/assets/aurora/stickers/cheering.webp" width="72" alt=""> | `cheering` | Go go go! | celebrate |  |  | 52 KB |
| <img src="../../../packages/web/assets/aurora/stickers/sleepy.webp" width="72" alt=""> | `sleepy` | So sleepy… | sleep |  | yes | 48 KB |
| <img src="../../../packages/web/assets/aurora/stickers/party.webp" width="72" alt=""> | `party` | Party! | celebrate |  | yes | 50 KB |
| <img src="../../../packages/web/assets/aurora/stickers/shrug.webp" width="72" alt=""> | `shrug` | Who knows? | humor, thinking |  | yes | 43 KB |
| <img src="../../../packages/web/assets/aurora/stickers/peek.webp" width="72" alt=""> | `peek` | Psst… | humor, greeting |  |  | 43 KB |
| <img src="../../../packages/web/assets/aurora/stickers/star-friend.webp" width="72" alt=""> | `star-friend` | Best buddy | love |  |  | 43 KB |
| <img src="../../../packages/web/assets/aurora/stickers/out-of-mana.webp" width="72" alt=""> | `out-of-mana` | Out of mana! | usage, humor |  | yes | 61 KB |
| <img src="../../../packages/web/assets/aurora/stickers/switching.webp" width="72" alt=""> | `switching` | Switching! | usage, work |  | yes | 45 KB |
| <img src="../../../packages/web/assets/aurora/stickers/bug-hunt.webp" width="72" alt=""> | `bug-hunt` | Bug fixed! | work, humor |  | yes | 50 KB |
| <img src="../../../packages/web/assets/aurora/stickers/ship-it.webp" width="72" alt=""> | `ship-it` | Ship it! | work, celebrate |  | yes | 49 KB |
| <img src="../../../packages/web/assets/aurora/stickers/this-is-fine.webp" width="72" alt=""> | `this-is-fine` | This is fine | humor, error |  | yes | 47 KB |
| <img src="../../../packages/web/assets/aurora/stickers/waiting.webp" width="72" alt=""> | `waiting` | Waiting… | work |  |  | 42 KB |
| <img src="../../../packages/web/assets/aurora/stickers/approve.webp" width="72" alt=""> | `approve` | Approved! | done, ack |  | yes | 51 KB |
| <img src="../../../packages/web/assets/aurora/stickers/spell.webp" width="72" alt=""> | `spell` | Magic! | magic |  | yes | 48 KB |
| <img src="../../../packages/web/assets/aurora/stickers/comet.webp" width="72" alt=""> | `comet` | Off I go! | magic, greeting |  |  | 54 KB |
| <img src="../../../packages/web/assets/aurora/stickers/charting.webp" width="72" alt=""> | `charting` | Charting… | magic, work |  |  | 43 KB |
| <img src="../../../packages/web/assets/aurora/stickers/stargazing.webp" width="72" alt=""> | `stargazing` | Stargazing | magic, thinking |  |  | 48 KB |

## Animated

| | Id | Caption | Motion | Size |
|---|---|---|---|---|
| <img src="../../../packages/web/assets/aurora/stickers/animated/hello.webp" width="72" alt=""> | `hello` | Hi! | two-pose wave (a Gemini edit) and a small bounce | 188 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/love.webp" width="72" alt=""> | `love` | Love it! | heartbeat pulse, hearts rising at her sides | 245 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/sleepy.webp" width="72" alt=""> | `sleepy` | So sleepy… | slow breathing, Zs floating up | 269 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/victory.webp" width="72" alt=""> | `victory` | Victory! | a hop with a squash on landing, twinkling sparkles | 279 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/thinking.webp" width="72" alt=""> | `thinking` | Hmm… | a slow sway, thought dots appearing one by one | 219 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/laughing.webp" width="72" alt=""> | `laughing` | Haha! | a fast jiggle, sparkles | 242 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/on-it.webp" width="72" alt=""> | `on-it` | On it! | a hop, then sparkles by the salute | 54 KB |
| <img src="../../../packages/web/assets/aurora/stickers/animated/out-of-mana.webp" width="72" alt=""> | `out-of-mana` | Out of mana! | droop and sway, a sweat drop, mana sparkles fading | 282 KB |
