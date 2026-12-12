# Lysica's sticker table: each sticker's id, its English caption (drawn in code, never by the model), its tags, whether
# she wears the witch hat, and the scene Gemini paints. The canon and style text every prompt starts with lives here
# too, so the avatar and the animations describe her in the same words.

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
WITCH = (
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


def prompt(scene, witch=False):
    return CANON + (WITCH if witch else "") + STYLE + " Scene: " + scene + RULES


def S(id_, caption, tags, scene, witch=False):
    return {"id": id_, "caption": caption, "tags": tags, "witch": witch, "scene": scene}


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

ROTS = [-4, 3, -2, 4, -3, 2, -5, 3]  # the captions' tilt in degrees, sticker by sticker (cycled)


def rot(sid):
    return ROTS[[s["id"] for s in STICKERS].index(sid) % len(ROTS)]


# The WhatsApp pack (a pack holds at most 30), in its order: greetings, acks, moods, then the fleet jokes.
PACK = ["hello", "good-morning", "good-night", "on-it", "done", "victory", "thinking", "confused", "love", "thanks",
        "sorry", "crying", "facepalm", "laughing", "wink", "working", "commanding", "got-your-back", "ok", "nope",
        "sleepy", "party", "shrug", "out-of-mana", "switching", "bug-hunt", "ship-it", "this-is-fine", "approve", "spell"]
if len(PACK) != 30 or not set(PACK) <= {s["id"] for s in STICKERS}:
    raise RuntimeError("PACK must name exactly 30 stickers from STICKERS (WhatsApp's limit for one pack)")
