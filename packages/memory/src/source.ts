// Where a note comes from (A-18), pure: the forms its source is written in, read once into what it names. The hub looks up
// what that is (a session, a task, a workstream); whether somebody said the quoted words is the store's to find (`said`).
import { MemoryRefused, type Source } from './types.ts';

/** The most characters of the words a note rests on, and of a web address. */
export const QUOTE_MAX = 300;
export const ADDRESS_MAX = 500;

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
  return { kind: 'web', address: url.href };
}

export const sourceText = (s: Source): string => (s.kind === 'owner' ? 'owner' : s.kind === 'web' ? s.address : `${s.kind}:${s.id}`);
