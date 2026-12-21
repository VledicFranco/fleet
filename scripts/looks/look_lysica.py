# Lysica's look (docs/lysica/LOOK.md): every word the pipeline sends Gemini about her, her palette, her sticker table and
# her avatar's moods. The pipeline is the same for every look (look.py). Her canon pictures were imported
# (`build.py canon --from DIR`); her witch canon is a one-change edit of canon-full (VARIANT_CANON).

NAME = "Lysica"
WHO = "Lysica, an original chibi night-elf warrior girl"  # how every edit prompt names her
CANON_FROM = "import"  # canon-full and canon-bust are imported pictures, not painted from a reference

# Her palette: ink outline (also the captions' edge), skin, hair, armor, skirt, accent, war paint, blush.
INK, SKIN, HAIR, SILVER = "#2a1846", "#b9a3e3", "#f4f1ff", "#d8dbea"
INDIGO, TEAL, PAINT, BLUSH = "#2b2366", "#5ef2d6", "#8b5cd6", "#f2a7c3"
ACCENT = TEAL  # the sparkles the animations draw
SHEET_TINT = "#5a4a7a"  # the contact sheet's second line
SHEET_DARK_TEXT = "#d9ccff"

# Her variant: the witch hat, worn in the stickers marked witch=True and in the avatar's "witch" mood.
VARIANT_NAME = "witch hat"
VARIANT_TAG = "witch"

# The avatar's layout: hair top below the top edge, and her widest part (the ears) across this much of the frame.
HAIR_TOP, SPAN = 0.16, 0.78
LAYOUT_FROM, HEAD_PART = "canon-full", 0.42  # cut from canon-full: its top 42% runs from her hair to under her chin
LAYOUT_ERASE = ()

# The contact sheet's dark row, at chat size.
SHEET_PICKS = ["hello", "on-it", "done", "thinking", "love", "out-of-mana", "switching", "ship-it", "spell", "good-night"]


def S(id_, caption, tags, scene, witch=False):
    return {"id": id_, "caption": caption, "tags": tags, "witch": witch, "scene": scene}


GLAIVE = "her small crescent glaive (a short silver staff topped with a crescent-moon blade)"

CANON = (
    "Image 1 is the character reference of Lysica, an original chibi night-elf warrior girl. Draw HER, exactly as in "
    "Image 1: the same face; long flowing silky snow-white hair that falls past her waist in soft wavy strands with "
    "glossy highlights (never short, never puffy or cloud-like); lavender skin #b9a3e3; big glowing pale-silver eyes "
    "with white star-shaped sparkle highlights; very long pointed upswept elf ears; two thin violet #8b5cd6 war-paint "
    "stripes running down over her right eye and cheek (the viewer's left side of her face); a small teal #5ef2d6 "
    "crescent-moon mark under her left eye (the viewer's right), never on her forehead; soft pink blush; a tiny simple mouth and no nose "
    "detail; moon-silver armor with crescent filigree; a teal #5ef2d6 gem at the collar; a dark indigo #2b2366 skirt "
    "with silver trim; silver boots."
)
VARIANT = (
    " Image 2 shows her witch look: she wears the big floppy dark indigo #2b2366 witch hat with a bent tip, a silver "
    "crescent-moon charm and a band of tiny gold stars, exactly as in Image 2; her long flowing white hair still falls "
    "from under the hat as in Image 1. Her face, chibi proportions and markings follow Image 1; Image 2 only shows "
    "the hat."
)
STYLE = (
    " Style: kawaii sticker art, chibi proportions about 2.5 heads tall with a big head and big eyes set low on the face, "
    "small simplified hands and body, bold dark-violet #2a1846 outlines, flat cel shading with glossy highlights, pastel "
    "rounded shapes. She is cute, confident and kind, a little playful."
)
RULES = (
    " Composition: one single Lysica, her whole figure and everything she holds inside the square with empty room on "
    "every side, nothing cut off by the edges. Background: perfectly flat solid pure green #00FF00 behind everything, "
    "with no floor, no ground shadow, no gradient, no scenery and no frame. No green anywhere on her, her clothes or "
    "her props: the only cool accent is teal #5ef2d6. No words, no letters, no numbers, no speech bubbles, no "
    "signature, no white sticker border."
)


STICKERS = [
    S("hello", "Hi!", ["greeting"],
      f"She waves hello, one hand raised high beside her head with the palm open, the other hand holding {GLAIVE} at her "
      "side; a bright open smile, sparkling eyes, head tilted, one foot kicked up playfully."),
    S("good-morning", "Good morning!", ["greeting"],
      "Just woken up, she stretches one arm high over her head with a happy sleepy smile and half-closed eyes, holding a "
      "steaming lavender mug of tea in the other hand; a small pale-yellow sun sparkle beside her."),
    S("good-night", "Good night", ["greeting", "sleep"],
      "She sleeps curled up on top of a big pale-yellow crescent moon, hugging a small lavender pillow, eyes closed with a "
      "peaceful smile, her long hair draping down over the moon, three small white stars around her."),
    S("on-it", "On it!", ["ack", "work"],
      f"She stands tall and gives a crisp salute at her brow with one hand, {GLAIVE} upright in the other hand, a "
      "determined little smile, sparkling eyes."),
    S("done", "Done!", ["done"],
      "She gives a big thumbs-up toward the viewer with one hand, winking, the other fist on her hip, small teal and white "
      "sparkles bursting around her."),
    S("victory", "Victory!", ["celebrate", "done"],
      f"She jumps for joy, raising {GLAIVE} high above her head with both hands, mouth open in a cheer, hair flying, small "
      "white stars around her."),
    S("thinking", "Hmm…", ["thinking"],
      f"She taps her chin with one finger, looking up and to the side with curious eyes and a little pout, {GLAIVE} leaning "
      "on her shoulder."),
    S("confused", "Huh?", ["thinking", "error"],
      "She tilts her head with a puzzled wobbly mouth, one hand scratching her head beside a long ear, three small violet "
      "question-mark symbols floating above her head."),
    S("surprised", "Whoa!", ["emotion"],
      "Huge round shocked eyes, a tiny round open mouth, both hands raised beside her cheeks, ears perked straight up, a "
      "few short surprise lines around her head."),
    S("love", "Love it!", ["love", "emotion"],
      "She makes a heart shape with both hands in front of her chest, eyes closed happily, cheeks blushing, three small "
      "pink hearts floating around her."),
    S("thanks", "Thank you!", ["ack", "love"],
      "She bows politely, offering a glowing white moonflower with both hands, eyes closed with a grateful smile."),
    S("sorry", "Sorry!", ["error", "emotion"],
      "She presses her palms together in apology, eyes shut, teary with a small wobbly smile, ears drooping, one small "
      "sweat drop by her head."),
    S("crying", "Waaah!", ["emotion", "error"],
      "She bawls comically: two cartoon waterfall streams of light-blue tears gush from her eyes, mouth wide open in a "
      "wail, little fists by her face, ears drooping."),
    S("pouting", "Hmph!", ["emotion"],
      "She pouts with puffed-up cheeks and crossed arms, looking away with a grumpy little frown, a small violet "
      "cross-shaped anger mark beside her head."),
    S("facepalm", "Ugh…", ["error", "humor"],
      f"She covers her face with one palm, peeking through her fingers with a tired deadpan look, {GLAIVE} drooping in "
      "her other hand."),
    S("laughing", "Haha!", ["emotion", "humor"],
      "She laughs out loud, eyes squeezed shut into happy arcs, mouth wide open, one hand on her belly, little tears of "
      "joy at the corners of her eyes."),
    S("wink", "You got this!", ["love", "ack"],
      "She winks playfully and points one finger at the viewer, a confident grin, a tiny star sparkle by her winking eye.",
      witch=True),
    S("tea-time", "Tea time", ["emotion"],
      "She sips tea from a small lavender teacup on a saucer, pinky raised, eyes closed contentedly, a little curl of "
      "steam rising.", witch=True),
    S("working", "Working…", ["work"],
      "She sits cross-legged typing fast on a small silver laptop on her lap, its screen glowing teal onto her face, "
      "focused eyes, the tip of her tongue poking out in concentration."),
    S("commanding", "Fleet, go!", ["work"],
      f"She points {GLAIVE} straight forward like a commander giving the order, a small dark indigo cape billowing behind "
      "her, a confident smirk, her other hand on her hip."),
    S("got-your-back", "Got your back", ["ack", "love"],
      "She holds up a round silver shield with a crescent-moon emblem, crouched in a protective stance in front of the "
      "viewer, a brave smile, a sparkle on the shield."),
    S("ok", "OK!", ["ack"],
      "She makes an OK sign with one hand next to her face, the other hand on her hip, a cheerful closed-eye smile."),
    S("nope", "Nope", ["error"],
      "She crosses both forearms in a big X in front of her chest, eyes closed, a firm little frown, head turned slightly "
      "away."),
    S("cheering", "Go go go!", ["celebrate"],
      "She jumps up cheering with two fluffy silver pom-poms, one thrown high above her head, mouth open in a shout."),
    S("sleepy", "So sleepy…", ["sleep"],
      "She yawns widely, rubbing one eye with her fist, eyes half shut, ears drooping, a small pillow tucked under her "
      "other arm."),
    S("party", "Party!", ["celebrate"],
      "She throws confetti in lavender, teal, pink and pale yellow into the air with both hands, wearing a tiny striped "
      "party hat, mouth open in a cheer."),
    S("shrug", "Who knows?", ["humor", "thinking"],
      "She shrugs with both palms up, eyebrows raised, a lopsided who-knows smile and half-lidded eyes."),
    S("peek", "Psst…", ["humor", "greeting"],
      "She peeks out from behind a big pale-yellow crescent moon that stands upright like a wall; only her head, long ears "
      "and both small hands gripping the moon's edge show, with big curious eyes.", witch=True),
    S("owl-friend", "Best buddy", ["love"],
      "She hugs her small round fluffy snow-white owl companion (big amber eyes, tiny orange beak) against her cheek, "
      "both with happy closed eyes, a tiny pink heart above them.", witch=True),
    S("out-of-mana", "Out of mana!", ["usage", "humor"],
      "Exhausted, she slumps on her knees and holds up an empty glass potion bottle upside down, one last violet droplet "
      "falling out; swirly dizzy eyes, ears drooping, a small sigh puff from her mouth.", witch=True),
    S("switching", "Switching!", ["usage", "work"],
      "She juggles three small glowing pale-yellow moons (a full moon, a half moon and a crescent) in an arc above her "
      "hands, concentrating with a playful grin, little motion arcs around the moons.", witch=True),
    S("bug-hunt", "Bug fixed!", ["work", "humor"],
      f"She bonks a tiny round cartoon bug (purple shell with orange spots) on the head with the flat of {GLAIVE}; a small "
      "white impact star; the bug has swirly dizzy eyes; she squints with a determined grin."),
    S("ship-it", "Ship it!", ["work", "celebrate"],
      "She rides a small silver rocket shaped like a crescent moon, blasting off diagonally upward, one fist pumped "
      "forward, hair streaming back, little teal flame puffs behind the rocket."),
    S("this-is-fine", "This is fine", ["humor", "error"],
      "She sits calmly on a little stool sipping tea with a serene closed-eye smile while small cute cartoon orange flames "
      "flicker around her on the floor, one tiny sweat drop on her temple."),
    S("waiting", "Waiting…", ["work"],
      "She holds a small silver hourglass with pale sand, tapping one foot impatiently, looking at the viewer with a "
      "bored half-lidded look and one slightly puffed cheek."),
    S("approve", "Approved!", ["done", "ack"],
      "She slams a big silver rubber stamp down onto a sheet of paper; the paper shows a teal crescent-moon stamp mark; "
      "a triumphant grin, a few impact sparkles."),
    S("spell", "Magic!", ["witch"],
      f"She casts a spell: one hand thrust forward with swirling teal #5ef2d6 sparkles and tiny stars bursting from her "
      f"palm, {GLAIVE} raised like a wand in the other hand, a confident smile.", witch=True),
    S("broom", "Off I go!", ["witch", "greeting"],
      "She flies through the air riding a wooden broom side-saddle, legs kicked up happily, waving, hair streaming "
      "behind her, a few small stars trailing the broom.", witch=True),
    S("potion", "Brewing…", ["witch", "work"],
      "She stirs a small round black cauldron bubbling with lavender and teal potion using a long wooden ladle, a "
      "mischievous grin, bubbles and sparkles rising.", witch=True),
    S("stargazing", "Stargazing", ["witch", "thinking"],
      "She looks through a small silver telescope pointed up at the sky, standing on tiptoe, a few small white stars and "
      "a tiny pale-yellow crescent moon above the telescope.", witch=True),
]


# The WhatsApp pack (a pack holds at most 30), in its order: greetings, acks, moods, then the fleet jokes.
PACK = ["hello", "good-morning", "good-night", "on-it", "done", "victory", "thinking", "confused", "love", "thanks",
        "sorry", "crying", "facepalm", "laughing", "wink", "working", "commanding", "got-your-back", "ok", "nope",
        "sleepy", "party", "shrug", "out-of-mana", "switching", "bug-hunt", "ship-it", "this-is-fine", "approve", "spell"]


FRAMING = (
    " Framing: keep EXACTLY the framing of Image 1, which is the approved layout: the same head size and the same "
    "position, the top of her hair well below the top edge with empty green space above it, both long ears fully inside "
    "the picture with empty green space beside their tips, her long hair falling inside the picture, and her shoulders "
    "and the top of her armor cut off by the bottom edge. Do not zoom in."
)
GROUND = (
    " Background: perfectly flat solid pure green #00FF00, no gradient, no shadow, no scenery. No green anywhere on her. "
    "No text, no letters, no white border."
)
LOCK = (
    "Lock: the framing (the same head size, the same position, the same crop), her long flowing snow-white hair, her "
    "long ears, face shape, lavender skin, the two violet war-paint stripes over her right eye and cheek, the teal "
    "crescent-moon mark under her left eye, her armor and teal collar gem, the colours, the bold dark-violet outlines, "
    "the kawaii cel-shaded style and the flat pure green #00FF00 background. "
)
IDLE = (
    "Image 1 is the approved avatar layout of Lysica, an original chibi night-elf warrior girl, cut from her character "
    "sheet. Redraw it as a clean, crisp, high-resolution head-and-shoulders avatar of HER, exactly as in Image 1: the same "
    "face, big glowing pale-silver eyes with white star sparkles set low on a big forehead, long flowing silky "
    "snow-white hair in soft wavy strands, very long pointed upswept ears, lavender skin #b9a3e3, two thin violet #8b5cd6 "
    "war-paint stripes over her right eye and cheek (the viewer's left), a small teal #5ef2d6 crescent-moon mark under her "
    "left eye (the viewer's right), soft pink blush, a tiny mouth and no nose detail, moon-silver armor with crescent "
    "filigree and a teal #5ef2d6 gem at the collar. Kawaii sticker style, bold dark-violet #2a1846 outlines, flat cel "
    "shading, glossy highlights. Expression: calm and kind, a gentle closed-mouth smile, looking straight at the viewer."
) + FRAMING + GROUND


MOODS = {
    "idle": None,
    "listening": "she is listening closely: one small hand is cupped behind her long left ear (the viewer's right), "
                 "fingers curved around the back of the ear to catch a sound, her head tilted a little toward that side; "
                 "that ear perks up; her eyes glance sideways, attentive; a small curious smile",
    "thinking": "she rests one fingertip on her chin and looks up and to the side with a thoughtful little pout, her "
                "pupils turned upward",
    "happy": "a big happy open-mouth smile, her eyes curved into happy arcs, a little more blush",
    "proud": "she winks with her left eye (the viewer's right) and gives a confident lopsided smile, chin slightly raised",
    "surprised": "huge round surprised eyes, a small round open mouth, both ears perked straight up",
    "sorry": "an apologetic look: eyebrows tilted up, glossy eyes with small tears at the corners, a small wobbly smile, "
             "ears drooping slightly",
    "sleepy": "drowsy: eyes half closed, a small yawn with the mouth a little open, ears drooping slightly",
    "determined": "battle-ready: a determined look with slightly narrowed eyes and a firm confident smile, her crescent "
                  "glaive (a silver staff with a crescent-moon blade) resting over her shoulder, the blade beside her "
                  "head and fully inside the picture",
    "love": "smitten: eyes closed happily, a deep blush, a soft smile, two small pink hearts floating beside her cheek",
    "celebrate": "cheering: a wide open-mouth smile, sparkling eyes, one small fist raised beside her face, a few small "
                 "teal and white sparkles around her",
    "witch": "she wears her witch hat from Image 2 (a floppy dark indigo #2b2366 witch hat with a bent tip, a silver "
             "crescent-moon charm and a band of tiny gold stars), small enough that the whole hat fits inside the "
             "picture with its tip bending to the side; her ears poke out below the brim; same calm smile",
}
FIX = {  # a second one-change edit for a mood whose first painting drifted off the canon (Image 2 is idle)
    "celebrate": "her eyes go back to her canon big glowing pale-silver eyes with white star-shaped sparkle highlights, "
                 "exactly the colour of the eyes in Image 2, still wide and happy; keep her open smile, raised fist and "
                 "the sparkles around her",
}
BLINK = ["idle", "listening", "thinking", "witch"]
TALK = ["idle", "happy", "determined", "witch"]


HERO_WITH_REFERENCE = False  # Image 1 of her hero is canon-bust alone
HERO = (
    "Image 1 is the character reference of Lysica, an original chibi night-elf warrior girl. Paint the SAME character as "
    "a semi-realistic painterly fantasy portrait, not chibi: a young night-elf warrior woman with natural proportions, "
    "lavender skin #b9a3e3, long flowing silky snow-white hair lifting gently in the night wind, very long pointed "
    "upswept ears, softly glowing pale-silver eyes, two thin violet #8b5cd6 war-paint stripes running down over her right "
    "eye and cheek (the viewer's left), a small teal #5ef2d6 crescent-moon mark under her left eye (the viewer's right), "
    "ornate moon-silver armor with crescent filigree and a teal gem at the collar, a crescent glaive resting on her "
    "shoulder. She stands in the right third of the picture, seen from the waist up in a three-quarter view, looking "
    "toward the viewer with a warm, kind, confident smile (gentle, never stern); her face is large and clear, and both "
    "markings are clearly visible on her face. Behind her a huge pale "
    "crescent moon rises in a deep indigo #1b1640 night sky with soft violet clouds and faint stars, and the moonlight "
    "rim-lights her hair. The left two thirds are calm dark sky with soft clouds and a few stars only, an empty area for "
    "text. Painterly digital painting with soft brush texture and cinematic moonlit lighting; deep indigo and violet with "
    "silver and teal accents. No text, no letters, no watermark, no border."
)


PROFILE_BOX = (1520 / 2752, 40 / 1536, 2520 / 2752, 1040 / 1536)  # her face in the 2752 x 1536 painting, with an ear


WAVE = ("Edit Image 1. Image 1 is an approved sticker of Lysica, an original chibi night-elf warrior girl, waving. "
        "Lock: everything — her face, expression, hair, ears, war paint, crescent mark, armor, glaive, the other arm, her "
        "legs, the framing, the colours, the outlines and the flat pure green #00FF00 background. Change: her waving hand "
        "is raised higher, the arm straighter and the open palm tilted the other way, as in the next beat of a wave. "
        "Change nothing else.")


VARIANT_CANON = (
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
