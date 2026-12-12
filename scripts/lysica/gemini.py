# Lysica's Gemini client: one REST call per picture (gemini-3-pro-image), reference images first with their roles named
# in the prompt, the answer saved under tmp/lysica/raw/ so a rebuild never repaints unless asked (--repaint).
# The key comes from GEMINI_API_KEY or the repository's .env.local (gitignored); it is never printed or written.
# Every call is appended to tmp/lysica/calls.jsonl (what, when, how long, ok or not) so the spend can be counted.
import base64
import json
import os
import random
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TMP = ROOT / "tmp" / "lysica"
RAW = TMP / "raw"
LOG = TMP / "calls.jsonl"
MODEL = os.environ.get("LYSICA_MODEL", "gemini-3-pro-image")
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
WORKERS = 4
TRIES = 5

_lock = threading.Lock()
# Painting spends the owner's Gemini credit, so it happens only when the command line says so (build.py --paint or
# --repaint). Without it a missing painting is an error with words, never a silent paid call.
ALLOW_PAINT = False
# Every picture that failed in a batch this run (build.py exits non-zero if any did).
ERRORS = []


class GeminiError(RuntimeError):
    pass


def api_key():
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key:
        return key
    env = ROOT / ".env.local"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise GeminiError("no GEMINI_API_KEY in the environment or in .env.local at the repository root")


def _mime(path):
    data = Path(path).read_bytes()
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png", data
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", data
    return "image/jpeg", data


def _log(entry):
    with _lock:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")


def calls_made():
    if not LOG.exists():
        return 0
    return sum(1 for line in LOG.read_text(encoding="utf-8").splitlines() if line.strip())


def generate(prompt, refs=(), out=None, aspect="1:1", size=None, what=""):
    """One picture. `refs` are image paths sent before the prompt, in order (Image 1, Image 2…). Returns the bytes and
    writes them to `out` (with the extension the answer's type calls for) when given."""
    parts = []
    for ref in refs:
        mime, data = _mime(ref)
        parts.append({"inlineData": {"mimeType": mime, "data": base64.b64encode(data).decode()}})
    parts.append({"text": prompt})
    image_config = {"aspectRatio": aspect}
    if size:
        image_config["imageSize"] = size
    body = json.dumps({"contents": [{"parts": parts}],
                       "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": image_config}}).encode()
    key = api_key()
    req = urllib.request.Request(URL.format(model=MODEL), data=body, method="POST",
                                 headers={"content-type": "application/json", "x-goog-api-key": key})
    last = None
    for attempt in range(TRIES):
        t0 = time.time()
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                answer = json.loads(r.read())
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace").replace(key, "***")[:300]  # Google may quote the key: mask, then cut
            _log({"what": what, "status": e.code, "s": round(time.time() - t0), "ok": False})
            last = f"HTTP {e.code}: {detail}"
            if e.code == 429 or e.code >= 500:
                time.sleep(min(90, 6 * 2 ** attempt) + random.random() * 3)
                continue
            raise GeminiError(last) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            _log({"what": what, "status": "net", "s": round(time.time() - t0), "ok": False})
            last = f"network: {e}"
            time.sleep(5 * (attempt + 1))
            continue
        cand = (answer.get("candidates") or [{}])[0]
        images = [p for p in (cand.get("content") or {}).get("parts", []) if p.get("inlineData") and not p.get("thought")]
        if not images:
            _log({"what": what, "status": cand.get("finishReason", "no image"), "s": round(time.time() - t0), "ok": False})
            last = f"no image (finishReason {cand.get('finishReason')})"
            if attempt >= 1:
                break
            continue
        _log({"what": what, "status": 200, "s": round(time.time() - t0), "ok": True})
        inline = images[-1]["inlineData"]
        data = base64.b64decode(inline["data"])
        if out:
            out = Path(out)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(data)
        return data
    raise GeminiError(f"{what}: gave up after {TRIES} tries: {last}")


def raw_path(kind, name):
    """Where a raw answer is cached. The file keeps its bytes as Gemini sent them (JPEG or PNG)."""
    return RAW / kind / f"{name}.img"


def cached(kind, name, prompt, refs=(), repaint=False, **kw):
    """The cached picture for (kind, name). It is painted only when `repaint` is set, or when it is missing and painting
    was asked for (ALLOW_PAINT); otherwise a missing one is an error, so a rebuild never spends credit by surprise."""
    path = raw_path(kind, name)
    if not repaint and not path.exists() and not ALLOW_PAINT:
        raise GeminiError(f"{kind}/{name} is not painted yet (no {os.path.relpath(path, ROOT)}); "
                          "run again with --paint to paint what is missing on Gemini (it spends credit)")
    if repaint or not path.exists():
        generate(prompt, refs, out=path, what=f"{kind}/{name}", **kw)
    return path


def run_all(jobs, workers=WORKERS):
    """Run (fn, args…) jobs on a pool of `workers`; returns their results in order, and the errors as strings."""
    results, errors = [None] * len(jobs), []

    def one(i):
        fn, *args = jobs[i]
        try:
            results[i] = fn(*args)
        except Exception as e:  # noqa: BLE001  (one failed picture must not stop the batch)
            errors.append(f"{args[:2]}: {e}")

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(one, range(len(jobs))))
    ERRORS.extend(errors)
    return results, errors
