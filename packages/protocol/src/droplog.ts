// What a receiver's log says of a message it cannot read, sent by a Fleet of another version or by nobody's program: its
// kind and the fields that are wrong, never what stood in them. Each is said once, since such a message comes again and again.
import type { ZodError } from 'zod';

/** A kind or a field as Fleet writes one. Any other is the sender's own text, and is not repeated. */
const NAME = /^[A-Za-z][A-Za-z0-9_.?-]{0,59}$/;
/** So many different things are said at most: a sender that makes them up fills no log. */
export const DROPLOG_MOST = 200;

/** The kind (`t`) a message says it is of, or that it names none. */
function kindOf(raw: unknown): string {
  const t = (raw as { t?: unknown } | null | undefined)?.t;
  return typeof t === 'string' && NAME.test(t) ? t : 'a message of no kind Fleet has';
}

/** Where a field stands: `sessions[].state`, whichever of the sessions it was. */
const placeOf = (path: ReadonlyArray<PropertyKey>): string =>
  path.map((p) => (typeof p === 'number' ? '[]' : NAME.test(String(p)) ? `.${String(p)}` : '.?')).join('').replace(/^\./, '');

export class DropLog {
  private readonly said = new Set<string>();

  /** `write` puts one line in the receiver's log. */
  constructor(private readonly write: (line: string) => void) {}

  /** `from` sent `raw`, which its schema refused with `error`; null: it was not JSON. */
  unread(from: string, raw: unknown, error: ZodError | null): void {
    const kind = error ? kindOf(raw) : 'something that is not JSON';
    const places = [...new Set((error?.issues ?? []).map((i) => placeOf(i.path)))];
    const fresh = (places.length ? places : ['']).filter((p) => this.first(`${from}\n${kind}\n${p}`));
    if (!fresh.length) return;
    const where = fresh.filter(Boolean).map((p) => (p === 't' ? 'a kind it does not know' : p)).join(', ');
    this.write(`${from} sent what this version cannot read, so it is left out: ${kind}${where ? ` (${where})` : ''}`);
  }

  /** Any other line of the same sort, once. */
  once(line: string): void { if (this.first(line)) this.write(line); }

  private first(key: string): boolean {
    if (this.said.has(key) || this.said.size > DROPLOG_MOST) return false;
    this.said.add(key);
    if (this.said.size <= DROPLOG_MOST) return true;
    this.write('no more of what is left out is logged until this process starts again');
    return false;
  }
}
