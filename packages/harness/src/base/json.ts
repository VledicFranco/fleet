// Harness library · `base/`: the values everything above is made of. A plain JSON value, one way to write it so two equal
// values give the same text (keys sorted), and two digests of that text: a short one a loop detector or a cache key
// compares in memory, and SHA-256 for what is pinned and shown to a person (a declaration's hash).

/** A value that survives `JSON.stringify` and back unchanged: what a claim holds, a capability takes and a trace stores. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/**
 * One text per value: object keys sorted, no spaces. `undefined` members are left out, as `JSON.stringify` leaves them,
 * and a number that is not finite is written as `null`, so the text never depends on how a value was built.
 */
export function stable(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return 'null';
}

/**
 * A short digest of a value (16 hex characters, two FNV-1a passes with different seeds). It is for comparing states
 * inside one run (has this harness seen this goal and this world before?), never for security: a pinned declaration
 * uses `sha256Hex`.
 */
export function fingerprint(value: unknown): string {
  const text = stable(value);
  const pass = (seed: number): string => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return pass(0x811c9dc5) + pass(0x9747b28c);
}

/** SHA-256 of a value's stable text, in hex: what a pinned declaration is compared by. */
export async function sha256Hex(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(stable(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What `jsonCopy` answers for a value JSON cannot hold: a cycle, a BigInt, a getter or a `toJSON` that throws. */
export const NOT_JSON: unique symbol = Symbol('not json');

/** How deep a copied value may nest: far more than any record, claim or call needs, far less than a stack holds. */
const MAX_DEPTH = 64;

/** Whether a JSON text nests deeper than `max`: its brackets counted outside strings, in one pass. */
const deeperThan = (text: string, max: number): boolean => {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 92) i++;
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 123 || c === 91) {
      depth++;
      if (depth > max) return true;
    } else if (c === 125 || c === 93) depth--;
  }
  return false;
};

/**
 * One JSON copy of a value, read once: what code hands on after it is a plain value nobody else holds. A getter is read
 * once, a `toJSON` is applied, a field that does not enumerate is left out, and whoever kept the original can change it
 * without changing the copy. `NOT_JSON` when the value cannot be written as JSON, or nests deeper than `MAX_DEPTH`
 * (what reads it later, `stable` among them, walks it by recursion).
 */
export function jsonCopy(value: unknown): unknown {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return undefined;
    return deeperThan(text, MAX_DEPTH) ? NOT_JSON : JSON.parse(text);
  } catch {
    return NOT_JSON;
  }
}

/** Whether two values are the same JSON. */
export const sameJson = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
