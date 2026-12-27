// Pure text helpers for Fleet's memory: folding (case and accents), the words a search keeps, cutting a long text into
// overlapping fragments, a fragment's context line (Anthropic's contextual retrieval: the session, the place and the
// day go into what is indexed), a content hash, and the filter that keeps credentials and secrets out of memory (P-3).
import { createHash } from 'node:crypto';
import { visible } from '@fleet/protocol';

/** Lower case, accents removed: «Canción» and «cancion» are one word, as FTS5's `remove_diacritics 2` folds them. */
export const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();

/**
 * Words that carry no meaning in a search, English and Spanish (the owner writes both), plus framing words a person
 * puts around what they look for («what did the session say last week about …»), which CreditComex's transcript
 * search strips for the same reason (ADR-219 there).
 */
const STOP = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'did', 'do', 'for', 'from', 'how', 'i', 'in', 'is', 'it', 'me', 'my',
  'of', 'on', 'or', 'the', 'that', 'this', 'to', 'was', 'we', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
  'you', 'about', 'said', 'say', 'told', 'tell', 'last', 'week', 'yesterday', 'today', 'session', 'sessions',
  'el', 'la', 'los', 'las', 'un', 'una', 'y', 'o', 'de', 'del', 'en', 'que', 'se', 'por', 'con', 'para', 'es', 'lo', 'al',
  'como', 'mi', 'su', 'dijo', 'dije', 'sobre', 'semana', 'pasada', 'ayer', 'hoy', 'sesion', 'sesiones', 'cuando', 'donde',
]);

/** The words of a query that a search looks for: folded, at least two characters, no stop words, at most 12, unique. */
export function words(query: string): string[] {
  const out: string[] = [];
  for (const w of fold(query).match(/[\p{L}\p{N}_]+/gu) ?? []) {
    if (w.length < 2 || STOP.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length === 12) break;
  }
  return out;
}

/** An FTS5 MATCH expression for these words: any of them, a word of four letters or more also as a prefix. */
export function ftsQuery(ws: readonly string[]): string {
  return ws.map((w) => (w.length >= 4 ? `"${w}"*` : `"${w}"`)).join(' OR ');
}

/** How many of the words a text holds (folded, as a prefix of one of its words for four letters or more). */
export function wordsHeld(text: string, ws: readonly string[]): number {
  const have = new Set(fold(text).match(/[\p{L}\p{N}_]+/gu) ?? []);
  let n = 0;
  for (const w of ws) {
    if (have.has(w)) { n++; continue; }
    if (w.length >= 4) for (const h of have) if (h.startsWith(w)) { n++; break; }
  }
  return n;
}

/** A fragment is about 1,000 characters (CreditComex's measured size), with 150 carried over so no sentence is cut alone. */
export const FRAGMENT = 1000;
export const OVERLAP = 150;

/** A text cut into fragments at line, then sentence, then word boundaries; a short text is one fragment. */
export function fragments(text: string, size = FRAGMENT, overlap = OVERLAP): string[] {
  const t = text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return [];
  if (t.length <= size) return [t];
  const out: string[] = [];
  let start = 0;
  while (start < t.length) {
    let end = Math.min(t.length, start + size);
    if (end < t.length) {
      const window = t.slice(start, end);
      const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '));
      const space = window.lastIndexOf(' ');
      if (cut > size / 2) end = start + cut + 1;
      else if (space > size / 2) end = start + space;
    }
    out.push(t.slice(start, end).trim());
    if (end >= t.length) break;
    start = Math.max(end - overlap, start + 1);
    const sp = t.indexOf(' ', start);
    if (sp !== -1 && sp < end) start = sp + 1;
  }
  return out.filter(Boolean);
}

const oneLine = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim();

/** The fragments of one text, in their order, as one line of that text again: each begins with what the one before it ended with. */
export function rejoined(pieces: readonly string[]): string {
  let text = '';
  for (const piece of pieces.map(oneLine)) {
    let shared = Math.min(OVERLAP, piece.length, text.length);
    while (shared > 0 && !text.endsWith(piece.slice(0, shared))) shared--;
    text += shared ? piece.slice(shared) : `\n${piece}`; // nothing shared: no quote runs over from one into the other
  }
  return text;
}

/**
 * Finds a quote's words in a rejoined text: whole words, in their order, whatever their case and spacing and whatever
 * punctuation the quote begins and ends with (a full stop, an ellipsis, a backtick); a symbol must have been said, as some
 * read as words («ⓢⓚⓘⓟ», «❌»). Null for a quote that is nothing else.
 */
export function quoteFinder(quote: string): ((text: string) => boolean) | null {
  const said = oneLine(quote).toLowerCase().replace(/^[\p{P}\p{Z}`]+|[\p{P}\p{Z}`]+$/gu, '');
  if (!said) return null;
  const whole = new RegExp(`(?<![\\p{L}\\p{N}])${said.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');
  return (text) => whole.test(text.toLowerCase());
}

/** A subject as the store keeps and finds it: whoever asks whether two are one goes by this, never by a rule of its own. */
export const subjectOf = (raw: string): string => visible(raw).replace(/\s+/g, ' ').trim().toLowerCase();

/** Whether one text holds a quote's words, by the same rule; both without the characters that print as nothing, as a note is kept. */
export const holds = (text: string, quote: string): boolean => quoteFinder(visible(quote))?.(oneLine(visible(text))) ?? false;

/** The line indexed with every fragment of a source: what it is, where, and the day. */
export function contextLine(title: string, where: string | null, at: string): string {
  return [title, where, at.slice(0, 10)].filter(Boolean).join(' · ');
}

/** A short, stable digest of a text: the same fragment from the same source is stored once. */
export const digest = (...parts: string[]): string => createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32);

/**
 * Shapes of secrets: private keys, provider tokens (Anthropic, OpenAI-style, GitHub, Slack, AWS, Google), what a
 * webhook's sender signs with (`whsec_` and base64, ADR-020 §7), JSON Web Tokens, and «password: …»-style assignments.
 * Memory never holds one (P-3): an episode has them replaced by `[redacted]`, a fact that holds one is refused. Anyone
 * outside Fleet may have written the text (ADR-020), so none may take more than linear time. A web token's three parts
 * are not bounded and its `eyJ` may begin at any `-`: the lookahead finds the first such place of a run once and, being
 * atomic, is not tried again at the next. What the run held before it is `keep`, and stays.
 */
const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(xox[a-eoprs]|xapp|xwfp)-[A-Za-z0-9%+/=-]{10,}|\bhooks\.slack\.com\/(services|workflows|triggers)\/[\w/-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bya29\.[\w.-]{20,}|\b1(\/\/|\\\/\\\/|%2[Ff]%2[Ff])0[\w-]{20,}|\bGOCSPX-[\w-]{20,}|\bAIza[\w-]{30,}|\bAQ\.Ab[\w-]{30,}|(?:\/|%2[Ff])private-[0-9a-f]{20,}/g,
  /\bwhsec_[A-Za-z0-9+/_-]{20,}={0,2}/g,
  /(?<![A-Za-z0-9_-])(?=(?<keep>[A-Za-z0-9_-]*?)\b(?<head>eyJ[A-Za-z0-9_-]{8,}))\k<keep>\k<head>\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(password|passwd|pwd|secret|token|api[_-]?key|oauth[_-]?token)\b(\s*[:=]\s*|\s+is\s+)["']?[^\s"']{6,}/gi,
];

/** The text with every secret-shaped run replaced by `[redacted]`, and how many were. */
export function redact(text: string): { text: string; redacted: number } {
  let n = 0;
  let out = text;
  for (const re of SECRETS) {
    out = out.replace(re, (...m) => {
      n++;
      return `${(m.at(-1) as { keep?: string }).keep ?? ''}[redacted]`; // the named groups; the text, which has no `keep`, for a shape without any
    });
  }
  return { text: out, redacted: n };
}
