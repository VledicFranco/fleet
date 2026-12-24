// Where a note comes from (A-18), pure: the forms its source is written in, read once into what it names, and the line a search
// hit says it in. The hub looks up what a source names (a session, a task, a workstream); whether somebody said the quoted words
// is the store's to find (`said`).
import { MemoryRefused, lower, type Fact, type Integrity, type Source } from './types.ts';

/** The most characters of the words a note rests on, and of a web address. */
export const QUOTE_MAX = 300;
export const ADDRESS_MAX = 500;

/**
 * What the name of a parameter ends with, its words apart, when its value opens what the address names (`access_token`,
 * `clientSecret`, `X-Amz-Signature`): such an address is a key, unless the value is too short to be one.
 */
const KEYED = /(?:secret|password|passwd|signature|credentials?|authorization|hmac)$|(?:^| )(?:sig|pwd|pass|auth|jwt)$|^tokens?$|(?:^| )(?:access|refresh|id|o?auth|bearer|session|security|api|login|reset) ?tokens?$|(?:api|access|secret|private|auth) ?key$/;
/** And when it may as well say something ordinary (`spaceKey=ENGINEERING`, `pageToken`, `monkey`): the value tells, one as long as a key and with a digit in it. */
const PERHAPS = /key$|tokens?$/;
const LIKE_A_KEY = /^(?=.*\d).{16,}$/s;

/** Percent-encoding undone, byte by byte: enough to read a name written in it, and it never throws. */
const decoded = (s: string): string => s.replace(/%([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** A parameter's name as its words, whole and up to each of its brackets: `user[api_key][0]` is also «user api key». */
const readings = (name: string): string[] => name.split('[').map((_, i, to) =>
  to.slice(0, i + 1).join(' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z\d]+/g, ' ').trim());

/** The name of a parameter that is a key, as it is written in the address; also in its fragment, and in an address that one of its values holds. */
function keyIn(address: string): string | undefined {
  for (const part of [address, decoded(address)].flatMap((a) => a.split(/[?&#;]/).slice(1))) {
    const [written] = part.split('=', 1);
    const value = decoded(part.slice(written.length + 1));
    if (readings(decoded(written)).some((name) => (value.length >= 6 && KEYED.test(name)) || (LIKE_A_KEY.test(value) && PERHAPS.test(name)))) return written;
  }
  return undefined;
}

const RECORD = /^(?:(session):([A-Za-z0-9][A-Za-z0-9._-]{0,63})|(task|workstream):([1-9]\d{0,14}))$/;

/** A source as it is written, or a refusal that says how to write one. A web address comes out as a browser would send it, with no space or control character. */
export function readSource(written: string): Source {
  const t = written.trim();
  if (t === 'owner') return { kind: 'owner' };
  const m = RECORD.exec(t);
  if (m) return { kind: (m[1] ?? m[3]) as 'session' | 'task' | 'workstream', id: m[2] ?? m[4] };
  const url = URL.canParse(t) ? new URL(t) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new MemoryRefused('bad_source', 'a source is "owner", "session:<id>", "task:<number>", "workstream:<number>" or a web address (https://…, with no login in it)');
  }
  if (url.href.length > ADDRESS_MAX) throw new MemoryRefused('too_long', `a web address is at most ${ADDRESS_MAX} characters`);
  const key = keyIn(url.href);
  if (key) throw new MemoryRefused('secret', `«${key}» in the address looks like a key, and memory never holds one: name the address without it`);
  return { kind: 'web', address: url.href };
}

/**
 * Whether what a note quotes from this source is outside text (A-18 AC-12). What a session said is, whoever said it there: a
 * prompt to a worker may repeat what the worker answered, and nothing tells those words from the prompt's own.
 */
export const fromOutside = (s: Source): boolean => s.kind === 'session' || s.kind === 'task' || s.kind === 'web';

/** A note's or somebody's words inside Fleet's own line: they cannot close their quotes. */
const quoted = (s: string): string => `«${s.replace(/[«»]/g, '"')}»`;

/** Who or what a note comes from, in words; one whose writer named no source is told by its writer. */
function origin(f: Fact): string {
  if (!f.source || f.source === 'page' || f.source === 'lysica') return f.author === 'owner' ? 'written by the owner' : 'the supervisor\'s own note, no source given';
  return `from ${f.source === 'owner' ? 'the owner' : f.source.replace(/^(session|task|workstream):/, '$1 ')}`;
}

/**
 * Fleet's own line under a note's words in a hit: where it comes from, its day and its domain, and what held before it (`old`)
 * said, with the day that held until. A note is one line, so nothing it says can pass for this one. In a search of one domain
 * (`within`) a note kept outside it, found there by its mark alone, is told without the words it rests on: the owner marked the
 * note, not those, and they may tell of another part of their life. Nor is an old note quoted that such a search would not find.
 * `integrity` is the hit's: as trusted as the least trusted of what it quotes.
 */
export function provenance(f: Fact, old: Fact | null, within?: string): { line: string; integrity: Integrity } {
  const outside = (n: Fact) => within !== undefined && n.domain !== within;
  const domain = `${f.domain ? `domain ${f.domain}` : 'no domain'}${f.general ? ', general' : ''}`;
  const from = `(${origin(f)}, ${f.day}${f.quote && !outside(f) ? `: ${quoted(f.quote)}` : ''}; ${domain})`;
  if (!old) return { line: from, integrity: f.integrity };
  const until = old.validTo?.slice(0, 10) ?? f.validFrom.slice(0, 10);
  if (old.closed === 'forgotten') return { line: `${from} (until ${until} another note held, since forgotten)`, integrity: f.integrity };
  if (outside(old) && !old.general) return { line: `${from} (until ${until} another note held, kept outside this domain)`, integrity: f.integrity };
  return { line: `${from} (until ${until}: ${quoted(old.text)})`, integrity: lower(f.integrity, old.integrity) };
}

export const sourceText = (s: Source): string => (s.kind === 'owner' ? 'owner' : s.kind === 'web' ? s.address : `${s.kind}:${s.id}`);
