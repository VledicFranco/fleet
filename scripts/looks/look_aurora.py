# Aurora's look (docs/aurora/LOOK.md): every word the pipeline sends Gemini about her, her palette, her sticker table and
# her avatar's moods. The pipeline is the same for every look (look.py). Her canon is painted from a reference picture the
# owner gave (`build.py canon --look aurora --reference FILE`, kept only in tmp/aurora/refs/): canon-full redraws the girl
# of that picture as a chibi, canon-bust is a close-up of canon-full, and every other picture starts from those two.

NAME = "Aurora"
WHO = "Aurora, an original chibi celestial astronomer girl"  # how every edit prompt names her
CANON_FROM = "reference"

# Her palette: ink outline (also the captions' edge), skin, hair, eyes, coat, trim, waistcoat, starlight.
INK, SKIN, HAIR, EYES = "#1b1f3b", "#f7e6dc", "#eef0fa", "#a58bd9"
NAVY, GOLD, SILVER, STARLIGHT = "#1f2550", "#d8b25e", "#c9cdd9", "#bfe4ff"
ACCENT = STARLIGHT  # the sparkles the animations draw
SHEET_TINT = "#4a5280"  # the contact sheet's second line
SHEET_DARK_TEXT = "#d6dcff"

# She has no variant: every sticker and mood is the one look.
VARIANT = None
VARIANT_CANON = None
VARIANT_NAME = None
VARIANT_TAG = "variant"

# The avatar's layout: hair top below the top edge, and her hair's width across this much of the frame. Measured in the
# top 22% of canon-full, above the sphere she holds out (its star is as high as her eyes, lower down).
HAIR_TOP, SPAN = 0.16, 0.56
LAYOUT_FROM, HEAD_PART = "canon-full", 0.22
LAYOUT_ERASE = ((0.79, 0.44, 1.0, 1.0), (0.735, 0.55, 1.0, 1.0))  # her sphere and the hand holding it, as fractions

SHEET_PICKS = ["hello", "on-it", "done", "thinking", "love", "out-of-mana", "switching", "ship-it", "spell", "good-night"]

SPHERE = "her small brass armillary sphere (thin gold rings around a tiny glowing pale-gold star)"

DESIGN = (
    "long flowing silky silver-white #eef0fa hair with a soft lavender sheen that falls past her waist in loose soft "
    "waves, side-swept bangs and a few strands lifting gently (never short, never puffy); a small silver-and-gold "
    "star-flower ornament in her hair on the right side of her head (the viewer's left), with a thin braid beside it; fair skin #f7e6dc; big gentle "
    "lavender-violet #a58bd9 eyes with white star-shaped sparkle highlights; soft pink blush; a tiny simple mouth and no "
    "nose detail; small human ears mostly hidden by her hair; a midnight-navy #1f2550 tailcoat with a high collar, gold "
    "#d8b25e trim and fine gold constellation embroidery (small stars joined by thin lines); one gold epaulette with a "
    "short fringe on her right shoulder (the viewer's left); a pale silver-grey #c9cdd9 waistcoat with small gold buttons; "
    "a white ruffled cravat at her throat with a small gold brooch; black gloves; a short pleated midnight-navy skirt; "
    "dark brown tights; navy ankle boots. Her coat's long tails and short shoulder cape carry gold constellations and a "
    "gold compass-rose motif."
)
CANON = (
    "Image 1 is the character reference of Aurora, an original chibi celestial astronomer girl. Draw HER, exactly as in "
    "Image 1: the same face; " + DESIGN
)
STYLE = (
    " Style: kawaii sticker art, chibi proportions about 2.5 heads tall with a big head and big eyes set low on the face, "
    "small simplified hands and body, bold deep navy #1b1f3b outlines, flat cel shading with glossy highlights, soft "
    "rounded shapes. She is calm, graceful and kind, quietly confident, with a gentle sense of wonder."
)
RULES = (
    " Composition: one single Aurora, her whole figure and everything she holds inside the square with empty room on "
    "every side, nothing cut off by the edges. Background: perfectly flat solid pure green #00FF00 behind everything, "
    "with no floor, no ground shadow, no gradient, no scenery and no frame. No green anywhere on her, her clothes or "
    "her props: her cool accent is pale ice-blue #bfe4ff starlight and her warm accent is gold #d8b25e. No words, no "
    "letters, no numbers, no speech bubbles, no signature, no white sticker border."
)

# ---------- her canon, painted from the owner's reference picture ----------
CANON_FULL = (
    "Image 1 is a reference illustration of Aurora, an original celestial astronomer girl. Draw ONLY her, as the clean "
    "character-sheet picture of an original chibi character: none of the building, statues, banners, lanterns, the "
    "spheres on their stands, the sun, the gears or the ribbons of light, only the girl. She stands calmly facing the "
    "viewer in a gentle three-quarter pose, both feet on the ground, one gloved hand holding " + SPHERE + " at her side, "
    "the other hand relaxed, a calm kind closed-mouth smile. Keep her design from Image 1: " + DESIGN + STYLE + " "
    "Composition: her whole figure inside the picture with clear empty room on every side, nothing cut off. Background: "
    "perfectly flat solid pure green #00FF00, no floor, no shadow, no gradient, no scenery. No green anywhere on her. No "
    "words, no letters, no signature, no white border."
)
CANON_BUST = (
    "Edit Image 1. Image 1 is the approved character reference of " + WHO + ". Redraw HER as a head-and-shoulders "
    "close-up of the same character: the same face, eyes, hair, star-flower hair ornament, white ruffled cravat, high "
    "navy coat collar with gold trim and gold epaulette, the same colours, outline weight and kawaii cel-shaded style. "
    "She looks at the viewer with a calm, kind closed-mouth smile. Framing: zoom out so that her whole head, all of her "
    "long hair down to her shoulders and her shoulders are inside the picture, with wide empty green space above her "
    "hair, on both sides of her hair and below her shoulders; she takes up about two thirds of the picture's width. "
    "Background: perfectly flat solid pure green #00FF00. No green anywhere on her. No text."
)


def S(id_, caption, tags, scene, witch=False):
    return {"id": id_, "caption": caption, "tags": tags, "witch": witch, "scene": scene}


STICKERS = [
    S("hello", "Hi!", ["greeting"],
      f"She waves hello, one hand raised high beside her head with the palm open, the other hand holding {SPHERE} at "
      "her side; a bright open smile, sparkling eyes, head tilted, one foot kicked up playfully."),
    S("good-morning", "Good morning!", ["greeting"],
      "Just woken up, she stretches one arm high over her head with a happy sleepy smile and half-closed eyes, holding a "
      "steaming navy-and-gold teacup in the other hand; a small pale-gold sun sparkle beside her."),
    S("good-night", "Good night", ["greeting", "sleep"],
      "She sleeps curled up on a soft round midnight-blue cloud dotted with tiny gold stars, hugging a small star-shaped "
      "pillow, eyes closed with a peaceful smile, her long hair draping over the cloud."),
    S("on-it", "On it!", ["ack", "work"],
      f"She stands tall and gives a crisp salute at her brow with one hand, {SPHERE} held up in the other hand, a "
      "determined little smile, sparkling eyes."),
    S("done", "Done!", ["done"],
      "She gives a big thumbs-up toward the viewer with one hand, winking, the other fist on her hip, small gold and "
      "pale-blue star sparkles bursting around her."),
    S("victory", "Victory!", ["celebrate", "done"],
      f"She jumps for joy, raising {SPHERE} high above her head with both hands, mouth open in a cheer, hair and coat "
      "tails flying, small gold stars around her."),
    S("thinking", "Hmm…", ["thinking"],
      "She taps her chin with one gloved finger, looking up and to the side with curious eyes and a little pout, three "
      "faint gold stars joined by thin lines like a small constellation above her head."),
    S("confused", "Huh?", ["thinking", "error"],
      "She tilts her head with a puzzled wobbly mouth, one hand scratching her head, three small gold question-mark "
      "symbols floating above her head."),
    S("surprised", "Whoa!", ["emotion"],
      "Huge round shocked eyes, a tiny round open mouth, both gloved hands raised beside her cheeks, her hair lifting, a "
      "few short surprise lines around her head."),
    S("love", "Love it!", ["love", "emotion"],
      "She makes a heart shape with both hands in front of her chest, eyes closed happily, cheeks blushing, three small "
      "pink hearts floating around her."),
    S("thanks", "Thank you!", ["ack", "love"],
      "She bows politely, offering a small glowing pale-gold star with both hands, eyes closed with a grateful smile."),
    S("sorry", "Sorry!", ["error", "emotion"],
      "She presses her palms together in apology, eyes shut, teary with a small wobbly smile, one small sweat drop by "
      "her head."),
    S("crying", "Waaah!", ["emotion", "error"],
      "Her whole small figure from her hair to her boots, standing in the middle of the square: she bawls comically, "
      "mouth wide open in a wail, little fists by her face, two short cartoon streams of light-blue tears arcing from "
      "her eyes into two small puddles beside her boots."),
    S("pouting", "Hmph!", ["emotion"],
      "She pouts with puffed-up cheeks and crossed arms, looking away with a grumpy little frown, a small navy "
      "cross-shaped anger mark beside her head."),
    S("facepalm", "Ugh…", ["error", "humor"],
      f"She covers her face with one gloved palm, peeking through her fingers with a tired deadpan look, {SPHERE} "
      "drooping in her other hand."),
    S("laughing", "Haha!", ["emotion", "humor"],
      "She laughs out loud, eyes squeezed shut into happy arcs, mouth wide open, one hand on her belly, little tears of "
      "joy at the corners of her eyes."),
    S("wink", "You got this!", ["love", "ack"],
      "She winks playfully and points one gloved finger at the viewer, a confident grin, a tiny star sparkle by her "
      "winking eye."),
    S("tea-time", "Tea time", ["emotion"],
      "She sips tea from a small navy-and-gold teacup on a saucer, pinky raised, eyes closed contentedly, a little curl "
      "of steam rising."),
    S("working", "Working…", ["work"],
      "She sits cross-legged typing fast on a small silver laptop on her lap, its screen glowing pale blue onto her face, "
      "focused eyes, the tip of her tongue poking out in concentration."),
    S("commanding", "Fleet, go!", ["work"],
      "She points a slim brass telescope straight forward like a commander's baton giving the order, her navy coat "
      "tails billowing behind her, a confident smirk, her other hand on her hip."),
    S("got-your-back", "Got your back", ["ack", "love"],
      "She holds up a round brass shield engraved with a compass rose, crouched in a protective stance in front of the "
      "viewer, a brave smile, a sparkle on the shield."),
    S("ok", "OK!", ["ack"],
      "She makes an OK sign with one gloved hand next to her face, the other hand on her hip, a cheerful closed-eye "
      "smile."),
    S("nope", "Nope", ["error"],
      "She crosses both forearms in a big X in front of her chest, eyes closed, a firm little frown, head turned "
      "slightly away."),
    S("cheering", "Go go go!", ["celebrate"],
      "She jumps up cheering with two fluffy navy-and-gold pom-poms, one thrown high above her head, mouth open in a "
      "shout."),
    S("sleepy", "So sleepy…", ["sleep"],
      "She yawns widely, rubbing one eye with her fist, eyes half shut, a small star-shaped pillow tucked under her "
      "other arm."),
    S("party", "Party!", ["celebrate"],
      "She throws confetti in gold, pale blue, lavender and pink into the air with both hands, wearing a tiny striped "
      "party hat, mouth open in a cheer."),
    S("shrug", "Who knows?", ["humor", "thinking"],
      "She shrugs with both palms up, eyebrows raised, a lopsided who-knows smile and half-lidded eyes."),
    S("peek", "Psst…", ["humor", "greeting"],
      "She peeks out from behind a big open star atlas standing upright like a wall, its pages showing gold "
      "constellations; only her head, her hair ornament and both small gloved hands gripping the book's edge show, with "
      "big curious eyes."),
    S("star-friend", "Best buddy", ["love"],
      "She hugs her tiny star companion against her cheek: a small round soft glowing pale-gold star with five rounded "
      "points and a tiny happy face; both have happy closed eyes, a tiny pink heart above them."),
    S("out-of-mana", "Out of mana!", ["usage", "humor"],
      "Exhausted, she slumps on her knees holding up her small brass armillary sphere whose little star has gone dark "
      "and grey, one last tiny spark falling out; swirly dizzy eyes, a small sigh puff from her mouth."),
    S("switching", "Switching!", ["usage", "work"],
      "She juggles three small glowing planets (a pale-gold sun, a lavender planet with a ring and a silver moon) in an "
      "arc above her hands, concentrating with a playful grin, little motion arcs around them."),
    S("bug-hunt", "Bug fixed!", ["work", "humor"],
      "She bonks a tiny round cartoon bug (purple shell with orange spots) on the head with a rolled-up star chart; a "
      "small white impact star; the bug has swirly dizzy eyes; she squints with a determined grin."),
    S("ship-it", "Ship it!", ["work", "celebrate"],
      "She rides a small brass rocket with gold rivets, blasting off diagonally upward, one fist pumped forward, hair "
      "streaming back, a trail of little pale-blue and gold stars behind the rocket."),
    S("this-is-fine", "This is fine", ["humor", "error"],
      "She sits calmly on a little stool sipping tea with a serene closed-eye smile while small cute cartoon orange "
      "flames flicker around her on the floor, one tiny sweat drop on her temple."),
    S("waiting", "Waiting…", ["work"],
      "She holds up a small open brass pocket watch, tapping one foot impatiently, looking at the viewer with a bored "
      "half-lidded look and one slightly puffed cheek."),
    S("approve", "Approved!", ["done", "ack"],
      "She slams a big brass rubber stamp down onto a sheet of paper; the paper shows a gold star stamp mark; a "
      "triumphant grin, a few impact sparkles."),
    S("spell", "Magic!", ["magic"],
      f"She casts a spell: one gloved hand thrust forward with ribbons of pale-blue #bfe4ff and gold starlight and tiny "
      f"stars swirling from her palm, {SPHERE} glowing brightly in the other hand, a confident smile."),
    S("comet", "Off I go!", ["magic", "greeting"],
      "She flies through the air riding a small bright comet side-saddle like a broom, legs kicked up happily, waving, "
      "hair streaming behind her, a long trail of pale-blue and gold sparkles behind the comet."),
    S("charting", "Charting…", ["magic", "work"],
      "She draws a constellation in the air with one glowing fingertip, joining five small gold stars with thin lines of "
      "pale-blue light, a focused, pleased little smile."),
    S("stargazing", "Stargazing", ["magic", "thinking"],
      "She looks through a small brass telescope on a little tripod pointed up at the sky, standing on tiptoe, a few "
      "small gold stars and a tiny pale-gold crescent moon above the telescope."),
]

# The WhatsApp pack (exactly 30), in its order: greetings, acks, moods, then the fleet jokes.
PACK = ["hello", "good-morning", "good-night", "on-it", "done", "victory", "thinking", "confused", "love", "thanks",
        "sorry", "crying", "facepalm", "laughing", "wink", "working", "commanding", "got-your-back", "ok", "nope",
        "sleepy", "party", "shrug", "out-of-mana", "switching", "bug-hunt", "ship-it", "this-is-fine", "approve", "spell"]

# ---------- the avatar ----------
FRAMING = (
    " Framing: keep EXACTLY the framing of Image 1, which is the approved layout: the same head size and the same "
    "position, the top of her hair well below the top edge with empty green space above it, her hair fully inside the "
    "picture with empty green space at both sides of it, and her shoulders and the top of her coat cut off by the "
    "bottom edge. Do not zoom in."
)
GROUND = (
    " Background: perfectly flat solid pure green #00FF00, no gradient, no shadow, no scenery. No green anywhere on her. "
    "No text, no letters, no white border."
)
LOCK = (
    "Lock: the framing (the same head size, the same position, the same crop), her long flowing silver-white hair, her "
    "star-flower hair ornament, face shape, fair skin, the lavender-violet colour of her eyes, the white ruffled cravat, "
    "the high navy coat collar with gold trim and the gold epaulette, the colours, the bold deep-navy outlines, the "
    "kawaii cel-shaded style and the flat pure green #00FF00 background. "
)
IDLE = (
    "Image 1 is the approved avatar layout of " + WHO + ", cut from her character sheet. Redraw it as a clean, crisp, "
    "high-resolution head-and-shoulders avatar of HER, exactly as in Image 1: the same face, big gentle lavender-violet "
    "#a58bd9 eyes with white star sparkles set low on a big forehead, long flowing silky silver-white hair with a soft "
    "lavender sheen and side-swept bangs, the small silver-and-gold star-flower ornament on the right side of her head "
    "(the viewer's left), fair skin #f7e6dc, soft pink blush, a tiny mouth and no nose detail, a white ruffled cravat "
    "with a small gold brooch, the high midnight-navy #1f2550 coat collar with gold #d8b25e trim and the gold epaulette "
    "on her right shoulder (the viewer's left). Kawaii sticker style, bold deep navy #1b1f3b outlines, flat cel shading, "
    "glossy highlights. Expression: calm and kind, a gentle closed-mouth smile, looking straight at the viewer. "
    "One correction: on the viewer's right Image 1 is cut off by a straight vertical line through her arm and hair. Do "
    "not copy that line. Paint what it cut away: her left arm (the viewer's right) hanging relaxed at her side, empty, "
    "in its whole navy sleeve with the short constellation cape over the shoulder, as on her other side, and her long "
    "silver-white hair falling behind it in soft waves, all of it leaving the picture only through its bottom edge, "
    "with a natural curved outline and flat green to the right of it."
) + FRAMING + GROUND

MOODS = {
    "idle": None,
    "listening": "she is listening closely: one hand in a plain black glove is raised to her ear on her left side (the viewer's right), "
                 "fingers curved behind it to catch a sound, tucking her hair back, her head tilted a little toward that "
                 "side; her eyes glance sideways, attentive; a small curious smile",
    "thinking": "she rests one fingertip on her chin, her hand in a plain black glove, and looks up and to the side with a thoughtful little pout, "
                "her pupils turned upward",
    "happy": "a big happy open-mouth smile, her eyes curved into happy arcs, a little more blush",
    "proud": "she winks with her left eye (the viewer's right) and gives a confident lopsided smile, chin slightly raised",
    "surprised": "huge round surprised eyes, a small round open mouth, a few strands of her hair lifting",
    "sorry": "an apologetic look: eyebrows tilted up, glossy eyes with small tears at the corners, a small wobbly smile",
    "sleepy": "drowsy: eyes half closed, a small yawn with the mouth a little open, her head tilted slightly",
    "determined": "focused and ready: a determined look with slightly narrowed eyes and a firm confident smile, her small "
                  "brass armillary sphere (thin gold rings around a tiny glowing star) floating beside her head, above her "
                  "raised open hand in its plain black glove, all of it fully inside the picture",
    "love": "smitten: eyes closed happily, a deep blush, a soft smile, two small pink hearts floating beside her cheek",
    "celebrate": "cheering: a wide open-mouth smile, sparkling eyes, one small fist in a plain black glove raised beside her face, a few "
                 "small gold and pale-blue star sparkles around her",
}
FIX = {}  # a second one-change edit for a mood whose first painting drifted off the canon (Image 2 is idle)
BLINK = ["idle", "listening", "thinking"]
TALK = ["idle", "happy", "determined"]

# ---------- the hero portrait: Image 1 her canon bust, Image 2 the owner's reference ----------
HERO_WITH_REFERENCE = True
HERO = (
    "Image 1 is the character reference of " + WHO + "; Image 2 is a finished illustration of the same character, for "
    "her outfit, her look as a grown-up figure and the painting style. Paint HER as a detailed anime-style fantasy "
    "illustration, not chibi: a young astronomer-mage woman with natural proportions, long flowing silver-white hair "
    "with a soft lavender sheen lifting gently, the small silver-and-gold star-flower ornament on the right side of her "
    "head, gentle lavender-violet eyes, fair skin, a white ruffled cravat with a gold brooch, a midnight-navy #1f2550 "
    "tailcoat with gold #d8b25e trim, fine gold constellation embroidery and a gold epaulette on her right shoulder, "
    "black gloves; a small brass armillary sphere with a glowing star floats above her open gloved hand, and soft "
    "ribbons of pale-blue #bfe4ff and gold starlight curl around her. She stands in the right third of the picture, seen "
    "from the waist up in a three-quarter view, looking toward the viewer with a warm, kind, quietly confident smile; her "
    "face is large and clear. Behind her rises the moonlit interior of a grand observatory: a tall gothic window of "
    "deep-blue stained glass showing gold constellations, a faint golden sunburst high above, deep navy #141a3a shadows. "
    "The left two thirds are calm dark starry night with a few soft stars only, an empty area for text. Detailed anime "
    "illustration with soft glow and cinematic lighting; deep navy, silver and gold with pale ice-blue accents. No text, "
    "no letters, no watermark, no border."
)
PROFILE_BOX = (1610 / 2752, 30 / 1536, 2510 / 2752, 930 / 1536)  # her face in the 2752 x 1536 painting, with her star ornament

WAVE = ("Edit Image 1. Image 1 is an approved sticker of " + WHO + ", waving. "
        "Lock: everything — her face, expression, hair, hair ornament, coat, cravat, armillary sphere, the other arm, her "
        "legs, the framing, the colours, the outlines and the flat pure green #00FF00 background. Change: her waving hand "
        "is raised higher, the arm straighter and the open palm tilted the other way, as in the next beat of a wave. "
        "Change nothing else.")
