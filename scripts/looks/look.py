# Which built-in look the pipeline paints: `--look NAME` on the command line (default lysica), read once at import, before
# any module builds a path. A look is a module beside this one (look_<name>.py) holding everything that is hers alone: the
# words of every prompt, her palette, her sticker table and her avatar's moods. The pipeline (kit, gemini, stickers,
# avatar, animate, build) is the same for every look.
import importlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
LOOKS = ("lysica", "aurora")


def _name(argv):
    if "--look" not in argv:
        return "lysica"
    i = argv.index("--look")
    if i + 1 >= len(argv) or argv[i + 1] not in LOOKS:
        sys.exit(f"--look needs one of: {', '.join(LOOKS)}")
    return argv[i + 1]


NAME = _name(sys.argv)
L = importlib.import_module(f"look_{NAME}")
ASSETS = ROOT / "packages" / "web" / "assets" / NAME  # served by the hub at /<look>/
DOCS = ROOT / "docs" / NAME  # her canon, LOOK.md, the contact sheet and the pack
TMP = ROOT / "tmp" / NAME  # Gemini's answers (raw/), the reference pictures sent (refs/), review sheets (gitignored)
