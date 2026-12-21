# The sticker prompt and table of the look being built (look.py): each sticker's id, its English caption (drawn in code,
# never by the model), its tags, whether she wears her variant (Lysica's witch hat) and the scene Gemini paints. The
# canon and style text every prompt starts with is the look's, so the avatar and the animations describe her in the
# same words.
from look import L

STICKERS = L.STICKERS
PACK = L.PACK


def prompt(scene, witch=False):
    return L.CANON + (L.VARIANT if witch else "") + L.STYLE + " Scene: " + scene + L.RULES


ROTS = [-4, 3, -2, 4, -3, 2, -5, 3]  # the captions' tilt in degrees, sticker by sticker (cycled)


def rot(sid):
    return ROTS[[s["id"] for s in STICKERS].index(sid) % len(ROTS)]


# The WhatsApp pack (a pack holds at most 30), in its order: the look's PACK.
if len(PACK) != 30 or not set(PACK) <= {s["id"] for s in STICKERS}:
    raise RuntimeError("PACK must name exactly 30 stickers from STICKERS (WhatsApp's limit for one pack)")
