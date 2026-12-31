# Spike: what makes a tool a pleasure to touch and talk to (S-19, #331)

Limits, not a spec. Written on 2026-12-31 at commit `9cde270b`. Every source was opened that day. It is marked **read** (the page or the paper
itself) or **abstract** (its summary only, from the public record of Crossref or OpenAlex: the paper is behind a wall). What is ours is called ours. Others cite «S-19 rule 6»: a
number is never given to another rule.

## Answer
- **A press shows within 100 ms of the finger going down, and Fleet's own share of that is 50.** Today most controls show nothing.
- **A decision is felt within 50 ms of the click that takes it,** on Android in Chrome or a browser built on it. On an iPhone a page has no such pulse.
- **Her first sound comes within 2 s,** or one sentence by then says what she is doing. A touch makes no sound (our own choice).
- **What moves by itself and tells nothing rests after 5 s;** what runs once ends within 400 ms, what comes in
  within 300, and only sparks take up to 1.5 s (ours).
- **AC-2 is open: no phone was tried.** What one does under a finger is read here, not felt. V-16 can be built from this page, and H-18 but
  for its AC-4, which leans on numbers nobody has felt (rules 18 and 19). `try.mjs` asks the phone in a minute.

## The rules
«2nd frame» is two `requestAnimationFrame` after the event: a test counts frames and not a clock, because CI is busy.

| # | Kind | Rule | From | To | Limit | Source | How a test sees it | For |
|---|---|---|---|---|---|---|---|---|
| 1 | seen | A press looks pressed | the finger touches the glass | the look is lit | 100 ms, 85 aimed at | [Kaaresoja 2014](https://doi.org/10.1145/2611387) (abstract: advises 30 to 85 ms; quality falls between 100 and 150), [NN/g](https://www.nngroup.com/articles/response-times-3-important-limits/) (read: 0.1 s feels direct) | not from the page, which does not know the phone's share: only a [fast camera](https://theses.gla.ac.uk/7075/) does. A test holds rule 2 | H-18 AC-1 |
| 2 | seen | The page's share of rule 1. The look comes with no transition and is a change of fill, never of size (ours) | `pointerdown` | the fill it has while held | 50 ms: by the 2nd frame | [RAIL](https://web.dev/articles/rail) (read: handle input within 50 ms to answer within 100) | at the 2nd frame the computed fill is the one it has after 500 ms of holding, and not the one just before the press (hovered, for a mouse) | H-18 AC-1, AC-3 |
| 3 | seen | The look goes when the press ends, however it ends | `pointerup`, `pointercancel`, or the finger leaves | letting go begins | 50 ms: by the 2nd frame | [RAIL](https://web.dev/articles/rail) (read), as rule 2 | a scroll begun on the control, and a press slid off it, leave it at rest | H-18 AC-1 |
| 4 | seen | What the press does (busy, opened, switched) shows before the hub replied | the `click` | the new state stands | 100 ms | [NN/g](https://www.nngroup.com/articles/response-times-3-important-limits/) (read: 0.1 s from selecting a column to its highlight), RAIL (read) | hold the hub's reply: the new state stands by the 2nd frame | H-18 AC-1 |
| 5 | seen | A wait shows that it is one; a long one says what it does and lets the owner leave | the `click` | the sign; the words and the way out | 1 s; 10 s | [NN/g](https://www.nngroup.com/articles/response-times-3-important-limits/) (read: past 10 s, a signposted way to interrupt) | hold the reply past each | no task yet |
| 6 | felt | The pulse of a decision. Never at `pointerdown`: that press may be slid off or be a scroll | the `click` that takes it | the call of `navigator.vibrate` | 50 ms | Kaaresoja (abstract: advises 5 to 50 ms from the touch; quality falls between 70 and 100). A finger's `pointerdown` does not yet [count as a gesture](https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event), and [the call needs one](https://w3c.github.io/vibration/) (both read). To start at the click is ours | a spy: called inside the click's handler, before any `await`; silent on `pointerdown`, on a press slid off, on a tap that does not count | H-18 AC-4 |
| 7 | felt | Only a decision on a card and its refusal are felt: no switch, scroll, letter, page or toast | a decision | its pulse | 1 for each | [Android](https://developer.android.com/develop/ui/views/haptics/haptics-principles) (read: «less is more»; «given the choice of buzzy haptics or no haptics … choose no haptics»), [Apple](https://developer.apple.com/design/human-interface-guidelines/playing-haptics) (read: fine now and then, «tiresome when it plays frequently») | the spy is silent through a journey but for its decisions | H-18 AC-4 |
| 8 | heard | A sound that answers a touch, if there ever is one, comes in time | the finger touches the glass | the sound | 70 ms | [Kaaresoja 2014](https://doi.org/10.1145/2611387) (abstract: advises 20 to 70 ms; quality falls between 70 and 100) | its audio node starts in the handler of `pointerdown`; as in rule 1, the page does not know the phone's share | no task yet |
| 9 | heard | What sounds longer than this can be stopped where it is heard | the sound starts | a control that ends it stands | 3 s | [WCAG 1.4.2](https://www.w3.org/WAI/WCAG22/Understanding/audio-control.html) (read; it speaks of sound that starts by itself) | «Hush» stands while she speaks, as it does today (`lysica/LysicaView.tsx:180`, `:195`) | no task yet |
| 10 | motion | What runs once is short | its start | its end | a press let go: 100 to 150 ms; what opens or comes in: 150 to 300 ms; what closes or goes: no longer; nothing over 400 ms but sparks, gone within 1.5 s. What moves by itself has the 5 s of rule 11 instead. A scroll glides over 500 of the screen's dots at most (500 px divided by `devicePixelRatio`) and jumps to what lies further | [NN/g](https://www.nngroup.com/articles/animation-duration/) (read: feedback about 100, a modal 200 to 300, leaving shorter than coming, 400 very slow, 500 «a real drag»). The 150s are Fleet's own today; the 1.5 s and the jump are ours, reasons [below](#over-400-ms-and-run-once) | the computed durations of transitions, and of animations with a finite count, times that count; those of rule 11 are left out by name and held to its 5 s (`orbit`, `drift`, `lys-breathe`, `lys-halo`, `lys-twinkle`, `lys-spark`, `lys-heart`, `lys-z`). Two things have no such duration and are timed by what is drawn. Sparks are on a canvas: with the background at rest (rule 11), the picture 1.5 s after the burst is the one before it, on a clock the test sets (Playwright's `page.clock`): frames slower than 48 ms make them live longer. A scroll: what lies further than it may glide is in its place by the 2nd frame | no task yet: H-18 has motion in its title only |
| 11 | motion | What moves by itself and tells no state comes to rest, and a touch does not start it again | the page is opened or shown again, or what moves comes in | nothing moves | 5 s | [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) (read: longer needs a way to stop it), [Primer](https://primer.style/accessibility/design-guidance/motion-and-animation/) (read: stop after five seconds and hold still). To rest and not to offer a button is ours | after 6 s five pictures 0.3 s apart are the same, of the background and of her conversation with a moving sticker in it (`getAnimations()` sees neither a canvas nor a moving picture, and two pictures can hit the same frame: a sticker's turn takes about 2 s), and no endless animation runs but one that tells a state | no task yet |
| 12 | motion | Who asks for less motion gets every answer all the same, as a change of fill | the press | the look | nothing moves | [WCAG 2.3.3](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) (read; level AAA) | rule 2 again with reduced motion, and `transform` is the same as at rest | H-18 AC-3 |
| 13 | talk | Her first sound | the recorder is stopped (its button, Space let go, «Send»), or Enter for typed words | the first audio source starts | 1 s aimed at, 2 s | [Shiwa 2008](https://doi.org/10.1145/1349822.1349843) (abstract: liked best at 1 s, liking levels off at 2) | slow stand-ins for the voice and for Claude; the start of the first sound | V-16 AC-1 |
| 14 | talk | When rule 13 cannot be kept, one sentence says what she is doing: one in a wait. It does not wait for her turn, which is what is slow | as rule 13 | that sentence's first sound | 2 s | Shiwa (abstract: a filler softened a long wait), [Maslych 2025](https://arxiv.org/html/2507.22352v1) (read: 54 people in virtual reality, waits of 1.5, 4 and 6.5 s; a spoken filler with a gesture helped, an icon with a sound did not) | the stand-in answers after 6 s: one sentence by 2 s, and one only | V-16 AC-1 |
| 15 | talk | No silence with nothing on the page either | as rule 13 | the page says what she does | 4 s | [Maslych 2025](https://arxiv.org/html/2507.22352v1) (read: «less bearable beyond 4 seconds»), [Funk 2020](https://doi.org/10.1145/3409120.3410651) (abstract: a long silence is taken for a fault) | with her voice off, the words stand by then | V-16 AC-1 |

**The one exception to rules 1 and 2:** what just came or moved takes no tap for 450 ms (UX.md, rules 1 and 2). Such a tap counts for nothing, so it
shows no press and gives no pulse.

## Numbers to start from, no rule
Something has to be built first, so here is a number for it; the section on thin evidence says what is missing. In `UX.md` each stands with «our own choice».

| # | Kind | What | From | To | Start with | Source | How a test sees it | For |
|---|---|---|---|---|---|---|---|---|
| 16 | seen | A refusal takes the new state back and says why beside it | the hub's reply | the old state and the reason stand | 100 ms | ours, after rule 4 | answer 409 | H-18 AC-2 |
| 17 | seen | A press on what also scrolls shows at once, and goes at `pointercancel` | `pointerdown` | the look | 0 ms of waiting | ours, against [a Chromium engineer](https://bugs.webkit.org/show_bug.cgi?id=138816) (read, 2014: Chromium waits a little, and a phone's own apps show nothing while scrolling) | rules 2 and 3 | H-18 AC-1 |
| 18 | felt | How long: one pulse for a decision; two for a refusal | the motor starts | it stops | 20 ms; 20, 60 of pause, 20 | ours. [Android](https://developer.android.com/develop/ui/views/haptics/haptics-principles) (read) gives a good key click 10 to 20 ms and then says to **avoid** exactly what a page can send, a bare duration: the motor may ring 20 to 50 ms longer | the spy's argument | H-18 AC-4 |
| 19 | felt | The pulse of a refusal | the hub's reply | the call of `navigator.vibrate` | 50 ms | ours, after rule 6 | the spy, after a 409 | H-18 AC-4 |
| 20 | talk | She falls silent when the owner presses to speak | the press on the microphone, or Space | her sound ends | 100 ms | ours, after rule 1 | her sound ends though the microphone is not open yet | V-16 AC-1 |
| 21 | talk | Unasked she says nothing aloud. What needs the owner is a card; the rest waits for a pause and comes together | what can wait came | she tells it | 3 times a day at most | ours, after [Fitz 2019](https://doi.org/10.1016/j.chb.2019.07.016) (read: 237 people, two weeks; three batches a day did good, hourly ones as good as nothing, none at all made people anxious) and [Iqbal and Bailey 2008](https://doi.org/10.1145/1357054.1357070) (abstract: at a pause, less frustration than at once) | a day of events on a set clock: how often she speaks | V-16 AC-2 |
| 22 | heard | A touch makes no sound | a press | nothing | no sound at all | ours | no audio node starts on a press | no task yet |

## What a page can make a phone do
| System | Browser | What is read | Tried |
|---|---|---|---|
| Android | Chrome | [`navigator.vibrate`](https://github.com/mdn/browser-compat-data/blob/main/api/Navigator.json) since version 32, after a gesture. A page chooses how long, never how strong. The same data gives Samsung Internet and Opera the call too | not tried: whether 10 or 20 ms is felt or buzzes, and whether a pulse 2 s after the tap comes |
| Android | Firefox | the call answers `true` and [nothing moves](https://github.com/mdn/browser-compat-data/blob/main/api/Navigator.json), since version 79 | not tried: no rule leans on it |
| iPhone | Safari | no `navigator.vibrate` in any version (same data). A real `<input type="checkbox" switch>` [ticks under the finger](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/) since iOS 18 | not tried: whether the tick stays when the switch is drawn by Fleet. Safari 27 [changed](https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes) how a switch follows `appearance` (read) |

- **`true` proves nothing, in any browser:** the [specification](https://w3c.github.io/vibration/) answers it also where a device cannot vibrate. A page can ask whether the call
  is there, never whether it was felt. So the page says nothing about vibration, and no decision hangs on it.
- **A switch pressed by script no longer ticks on an iPhone, and WebKit closed that on purpose, twice:** in January 2025 it asked for
  [a gesture](https://bugs.webkit.org/show_bug.cgi?id=285120), and in 2026 for [a real press](https://github.com/WebKit/WebKit/commit/fc1ef83eae10068fe468587d959e868041ddfe03), also through its label. Apple's notes for Safari 26.5 to 27.3 do not
  mention it (read). That 26.5 brought the second is what [others report](https://github.com/lochie/web-haptics/issues/41), and fits the branch it landed on.
- **So H-18 AC-4 («where the device can vibrate») means Chrome on Android, and browsers built on it.** An iPhone gives at most the tick of a real switch; Fleet's are plain
  check boxes with `appearance: none` (`kit/controls.css:107`), without that attribute.
- **The minute on the phone:** `node docs/spikes/touch-and-talk/try.mjs --host <the computer's address in the VPN>`, that address on the phone, in Chrome on
  Android and in Safari on an iPhone (a browser that names itself beside one of them is written down as `other`): four buttons on Android, three on an iPhone. The version is typed from the phone's settings, for a browser no longer tells it: Chrome always says
  [Android 10](https://privacysandbox.google.com/blog/user-agent-reduction-android-model-and-version), Safari [iPhone OS 18_6](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/).

## How Fleet does today
`press.mjs` prints 1 to 3, and of 7 all but the sparks: the page's real sheets in headless Chromium 160 and WebKit 27.2 on Windows, a control held with the mouse against the same one
hovered. Paths are in `packages/web/src/`.
1. **Most controls show nothing while pressed.** `.icon-btn`, `.pill`, `.link-btn`, `.choice` and a link are the same to the pixel, in both engines, with and without reduced
   motion. No other control has an `:active` rule of its own than `.btn` and `.switch`, and `app.css:17` turns the browser's own tap mark off. (A check box gets
   its focus line in Chromium: that is focus, not a press.)
2. **`.btn` changes its size alone, over 120 ms** (`kit/controls.css:6`, `:11`): at the 2nd frame it is still on its way, and a short tap ends before it is done. With
   reduced motion it still shrinks. `.switch` changes its fill, over 200 ms. Against rules 2 and 12.
3. **`:active` marks a press late, and no test here sees it while the finger is down.** On a phone Chromium waits a little before it sets it
   ([its engineer](https://bugs.webkit.org/show_bug.cgi?id=138816), read, 2014). An emulated finger held for 800 ms did not set it, though `pointerdown` came; it was set only once that finger was lifted.
   Safari sets it [only where the page listens for touches](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/AdjustingtheTextSize/AdjustingtheTextSize.html) (read), which Fleet's page does: React 18 listens for `touchstart` on its root (read in its code).
   No phone was tried. So H-18 marks the press from `pointerdown` (rule 17), which a test can see. A scroll begun on a button gives `pointerdown`, then `pointercancel`.
4. **A press on the microphone shows nothing, and she goes on talking, until the browser has opened it:** `lysica/voice.ts:168` sets `opening` and tells
   nobody; `lysica/talk.ts:12` hushes her once it records. Read in the code, not timed. Against rules 2 and 20.
5. **She is heard only once her whole reply is there** (`useSaid`, `lysica/talk.ts:78`): before it come the transcription, her whole turn and the fetch of the
   speech. The sentence of rule 14 cannot come that way. No setting for «busy» or «asleep», which V-16 AC-2 speaks of, was found: V-16 makes one.
6. **On an iPhone with the ringer off she may not be heard,** and the page does not say so: Web Audio [follows the ringer](https://bugs.webkit.org/show_bug.cgi?id=237322) unless a page asks for
   `playback` (read), and Fleet's does not. For S-13, which needs the same phones.
7. **Fifteen things run once for longer than rule 10 allows,** two of them for under 400 ms. The next section has them all, each with what becomes of it.

## Over 400 ms, and run once
Every sheet of the page, the libraries' too, and whatever its scripts move, draw or scroll was looked through for it; what the map moves by script takes 320 at most
(`mission/Canvas.tsx:163`, `:177`). With reduced motion there are no sparks, no glide and no fade. **Whoever pastes the words on motion into `UX.md` first makes each «shorter» true,**
and brings two more to 300 ms, for what comes in counts as what opens: an account's row (350, `app.css:216`) and each line of her conversation (340, `lysica/lysica.css:160`).

| What | Today | Where | By rule 10 |
|---|---|---|---|
| Sparks | 520 to 1420 ms (read in the code) | `kit/particles.tsx:113` | exception: 1.5 s (ours). They are rare by the words below, lie behind everything and take no tap (`app.css:45`), so nobody waits for them |
| The glide of her conversation | the browser chooses. Chromium: 417 ms over 600 px, 918 over 3000; where the screen has three dots to a px, as many phones have, 667 and 1466. WebKit: about 200 over any way | `lysica/reading.tsx:120` | shorter: over 500 of the screen's dots (384 ms, or 333 with three to a px) it goes there with `instant`, as it does already with reduced motion |
| Her hop, twice | 1800 ms | `lysica/lysica.css:90` | shorter: once, and that within 400 ms |
| The green flash of a browser that opens | 1100 ms | `browser/browser.css:78` | shorter: 400 ms |
| The sheen of a button pointed at | 800 ms | `kit/controls.css:25` | shorter: 400 ms |
| The terminal's scroll bar as it goes | 800 ms | `@xterm/xterm/css/xterm.css:252` | shorter: 300 ms, by a line in `session/terminal.css`: that sheet is the library's |
| A meter that fills | 700 ms | `app.css:221` | shorter: 400 ms |
| The background's fade | 600 ms | `app.css:45` | shorter: 400 ms |
| Her halo | 600 ms | `lysica/lysica.css:78` | shorter: 400 ms |
| A sticker | 550 ms | `lysica/lysica.css:192` | shorter: 300 ms |
| The mark that pops up beside her | 500 ms | `lysica/lysica.css:136` | shorter: 300 ms |
| A card that comes | 420 ms | `app.css:68` | shorter: 300 ms |
| A change of her face | 420 ms | `lysica/lysica.css:92` | shorter: 400 ms, and with it the timer that takes the old face away (`lysica/Avatar.tsx:38`) |

## Held against UX.md
`packages/web/UX.md` at `9cde270b`: the eight points of «Motion and effects», the two of «Sizes», and the wait in its rule 1. It is not changed here: it says how Fleet
**is**, and these words are untrue until somebody builds them.

| Today | Verdict | The new words |
|---|---|---|
| «On the canvas one thing moves by itself: the arc of «working»» … «the mark in the top bar turns slowly» | changed | the arc, the tie and her dot tell a state and stay. The mark tells none: «Over the canvas, the mark in the top bar turns for 5 s after the page is opened or shown again (our own choice).» |
| «No blur on the canvas's cards» | kept | about speed, not touch |
| «UI transitions run 150–300 ms … nothing that reports feedback takes longer than about half a second» | changed | «What is pressed looks pressed by the second frame, with no transition, and lets go in 100 to 150 ms. What opens or comes in takes 150 to 300 ms, what closes or goes no longer, and nothing that runs once takes more than 400 but sparks, gone within 1.5 s (our own choice). What moves by itself is not meant: it tells a state, or rests after 5 s. Her conversation glides over 500 of the screen's dots at most (500 px divided by `devicePixelRatio`), and to what lies further it jumps (our own choice). Not every state change animates.» |
| «Sparks mark a completed action (session started, account ready, accounts switched, secret saved, Lysica woken or done)» | changed | «Sparks mark what is rare: an account ready, a secret saved. What happens daily gets none (our own choice).» After [NN/g](https://www.nngroup.com/articles/animation-usability/) (read: «nice the first time, but now it's getting annoying») |
| «Ambient effects (aurora, particle field) are slow, faint and behind everything» | changed | adds «They move for 5 s after the page is opened or shown again, then stand still, and a touch does not start them (our own choice).» |
| «`prefers-reduced-motion: reduce` stops it» | changed | adds «What is pressed still looks pressed: a change of fill, never of size (our own choice).» |
| «In Lysica's panel her avatar breathes, blinks and moves its mouth with her voice level» | changed | «She breathes and blinks, and her halo and the sky behind her glimmer, for 5 s after her panel is opened, and while she works, listens or speaks; then she rests. The sparkles, the hearts and the `z` around her are gone 5 s after they come; a moving picture of hers plays as long, then its still twin stands there (that all this rests is our own choice). The runes, the rings and her mouth tell a state and go on.» Today her eight moving stickers play without end, under a reply (`lysica/Thread.tsx:151`) and in her sticker book; `lysica/still.ts` finds the twin of each |
| «The particle field is one canvas and one `requestAnimationFrame` loop» | kept | at rest the loop stops, as it does today while the tab is hidden. A burst has to start it again, for its sparks alone and as long as they live: today it only adds them (`kit/particles.tsx:108`) |
| «On a touch screen everything the owner presses offers 44 by 44 px, and with a mouse 24 by 24» | kept | |
| «On a touch screen the letters in a field are 16 px» | kept | |
| «what just opened takes no tap for 450 ms» | changed | adds «and such a tap shows no press.» |
| nothing on vibration or sound | missing | «A decision taken on a card is felt, and so is its refusal; nothing else vibrates; a touch makes no sound (our own choice). The pulse starts in the click that decides and lasts 20 ms (both our own choice). An iPhone gives a page no such pulse.» |
| nothing on how she speaks | missing | «She falls silent as the owner presses to speak (within 100 ms, our own choice). Her first sound comes within 2 s of the owner's last; when her answer cannot, one sentence says what she is doing, and after 4 s the page says it too. Unasked she says nothing aloud: what can wait comes together, at a pause, at most 3 times a day (our own choice).» |

## Not to build
| What | What it costs every day | Look again when |
|---|---|---|
| A sound on a tap | 1 sound for every press, for whoever sits near too (ours) | the owner asks for one by name |
| A pulse on a switch, a scroll, a letter or every tap | too much is «even numbing to the hands», and may lead people to [turn all haptics off](https://developer.android.com/develop/ui/views/haptics/haptics-principles) | the owner misses one at a named control |
| A hidden switch on an iPhone, pressed by script or laid unseen over a button | WebKit closed the first [twice](https://github.com/WebKit/WebKit/commit/fc1ef83eae10068fe468587d959e868041ddfe03): what hangs on it ends with an update, and a button is then no button to who hears the page | Apple gives pages a call for it |
| A library or a settings page for vibration | 1 thing more to keep current, for one call (ours). Apple does say to [make haptics optional](https://developer.apple.com/design/human-interface-guidelines/playing-haptics) | the owner wants the pulse off, or there is a third one |
| An entrance over 300 ms, parallax, a page that scrolls itself | 200 ms more, 100 times a day, is 20 s of waiting (ours); [some get dizzy](https://www.nngroup.com/articles/animation-duration/) | it opens less than once a week |
| Finished words typed out as if she were typing | at 20 words a second, 60 words that are there take 3 s to show (ours) | never for finished words; words that really come one by one show as they come |
| A pause added to seem thoughtful | liking is [highest at 1 s](https://doi.org/10.1145/1349822.1349843), so each second more takes from it | a study of daily use says otherwise |
| «Hmm» before every answer, or a second filler in one wait | about 1 s before each answer that was ready (ours) | most answers take over 2 s and one sentence is not enough for the owner |
| A greeting before the result | about 2 s of every answer (ours) | the owner asks for it |
| A spoken notice of what can wait | an interruption each time; [hourly batches](https://doi.org/10.1016/j.chb.2019.07.016) were already no better than none held back | the owner makes a rule for one kind |
| Confetti, streaks and badges | [the third time](https://www.nngroup.com/articles/animation-usability/) is «downright annoying» | something happens once a month at most |

## Where the evidence is thin
- **Rule 16:** the studies time an answer to a touch, not a correction. **Wrong if:** the owner does not see that a press was taken back.
- **Rule 17:** ours goes against what phones do. **Wrong if:** the flash bothers the owner while they scroll; then the look waits, where it scrolls only.
- **Rule 18:** the source warns against the very thing, and the double pulse is in no source. **Wrong if:** on the owner's Android phone 20 ms is not felt, or buzzes: then no pulse at all.
- **Rule 19:** no study of a pulse that follows seconds after the press. **Wrong if:** `pulse-late` is not felt, or the two pulses are taken for one.
- **Rule 20:** no study was looked for. **Wrong if:** a brush of the button silences her when nobody meant to speak.
- **Rule 21:** the study held back a phone's notices, on Android, for two weeks; none of them was spoken. **Wrong if:** the owner opens Fleet to look for what she held back.
- **Rule 22:** one search found no study of a sound on every touch over weeks. **Wrong if:** the owner asks for one by name.
- **Ours inside the rules, each with what would show it wrong.** Rule 2, a fill and no shrink: the owner misses the give of a button. Rule 6, at the click: the pulse feels
  late to a finger that has left the glass. Rule 10, sparks for 1.5 s and a jump past 500 dots: the owner waits for sparks to go, or loses their place as her conversation jumps (then the page
  draws that move itself, in 300 ms). Rule 11, rest: the owner misses her breathing, or takes a still page for a dead one.
- Rules 13 to 15 stand on people who were not the owner: a robot in a laboratory (2 s is one abstract) and agents in virtual reality, whose study tried nothing between 1.5 and 4 s.
  People leave 0 to 200 ms between turns ([Stivers 2009](https://pmc.ncbi.nlm.nih.gov/articles/PMC2705608/), read); a page with a button cannot, and none is asked to.
- Seen, for S-13 and H-17, which listen without a button: a silence of 500 ms ends a turn in [OpenAI's example](https://developers.openai.com/api/docs/guides/realtime-vad), and a silence before an answer reads as
  unwilling from [600 ms](https://doi.org/10.1121/1.4802900) (abstract). How long a spoken answer may be is V-12's; no study was looked for.

## Not checked
- **Any phone.** Nobody felt a pulse or a tick for this page; press looks were measured in headless browsers on a computer.
- How long it takes today until she is heard: it needs a real voice. How fast the hub answers is S-7's.
- The full papers of Kaaresoja, Shiwa, Funk, Iqbal and Bailey, and Roberts and Francis (the last link above).
- Whether H-18's press look costs frames on the owner's phone.
