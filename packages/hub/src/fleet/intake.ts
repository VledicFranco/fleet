// What the hub takes of what a computer sends (nodes.ts hands it each message as it comes). A message this version cannot read is left out
// and logged (@fleet/protocol's DropLog): versions differ every day, since a release moves the hub first and never a Windows computer. An
// inventory is read one session and one account at a time, so what is wrong with one costs no other, and it still names all the computer has.
// Of events a computer tells only what happened on it, by nobody's name: who acted, a card's end and a release's are the hub's own to write.
import { DropLog, NodeToHub, PROTOCOL_VERSION } from '@fleet/protocol';
import { unreadSession, type UnreadSession } from './unread.ts';

type Refused = NonNullable<ReturnType<typeof NodeToHub.safeParse>['error']>;
type Inventory = Extract<NodeToHub, { t: 'inventory' }>;
/** The ids of all an inventory names, what cannot be read of it included: only what is not among them (`has`) is gone from the computer. `unread`: the sessions that could not be. */
export interface Listed { accounts: ReadonlySet<string>; sessions: ReadonlySet<string>; unread: readonly UnreadSession[] }
/** A message as the hub takes it. `session.unread`: a `session` that cannot be read, but for whose it is. */
export type FromNode = Exclude<NodeToHub, Inventory> | (Inventory & { listed: Listed }) | { t: 'session.unread'; session: UnreadSession };

/** The events a computer may write. Any other kind is the hub's own, and memory, cards and the owner's week act on those as things that were done. */
const ITS_EVENTS = /^(?:hook|session|account|node)\./;

/** A computer as the log names it: its name is its own text. */
export const computer = (name: string): string => `computer ${JSON.stringify(name)}`;

/** The inventory `raw` without the entries `error` is about; any other message as it is. */
function readable(raw: unknown, error: Refused): unknown {
  const m = raw as Record<string, unknown> | null;
  if (m?.t !== 'inventory') return m;
  const wrong = new Set(error.issues.map((i) => `${i.path[0]} ${i.path[1]}`));
  const kept = (list: string) => (Array.isArray(m[list]) ? m[list].filter((_, k) => !wrong.has(`${list} ${k}`)) : m[list]);
  return { ...m, accounts: kept('accounts'), sessions: kept('sessions'), starting: kept('starting') };
}

const named = (list: unknown): Array<{ id: string }> => (list as Array<{ id?: unknown } | null>).filter((x): x is { id: string } => typeof x?.id === 'string');
/** The ids of a list with an entry that has none to read: that may be any, so every id counts as on it. */
class AnyId extends Set<string> { override has(): boolean { return true; } }
const idsOf = (list: unknown): Set<string> => { const ids = named(list).map((x) => x.id); return ids.length === (list as unknown[]).length ? new Set(ids) : new AnyId(ids); };

export class Intake {
  private readonly log = new DropLog((line) => console.error(`[fleet-hub] ${line}`));

  /** One text message of the computer called `name` (null: it has not said hello yet), or null: nothing of it is taken. */
  take(name: string | null, text: string): FromNode | null {
    const from = name === null ? 'a computer that has not said hello' : computer(name);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { this.log.unread(from, undefined, null); return null; }
    let read = NodeToHub.safeParse(raw);
    if (!read.success) {
      this.log.unread(from, raw, read.error);
      const told = raw as { t?: unknown; session?: unknown } | null;
      if (told?.t === 'session') { const [s] = named([told.session]); return s ? { t: 'session.unread', session: unreadSession(s) } : null; }
      read = NodeToHub.safeParse(readable(raw, read.error));
      if (!read.success) return null;
    }
    const m = read.data;
    if (m.t === 'inventory') {
      const all = raw as Inventory;
      const taken = idsOf(m.sessions);
      return { ...m, listed: { accounts: idsOf(all.accounts), sessions: idsOf(all.sessions), unread: named(all.sessions).filter((s) => !taken.has(s.id)).map(unreadSession) } };
    }
    if (m.t === 'hello' && m.protocol !== PROTOCOL_VERSION) this.log.once(computer(m.name), `${computer(m.name)} speaks version ${m.protocol} of the protocol and this hub version ${PROTOCOL_VERSION}: its link stays, and what this hub cannot read of it is left out and logged`);
    if (m.t !== 'event') return m;
    const { kind } = m.event;
    if (ITS_EVENTS.test(kind)) return { ...m, event: { ...m.event, actor: 'system' } };
    this.log.once(`${from} (events it may not write)`, `${from} sent an event a computer may not write (only hook.*, session.*, account.* and node.*), so it is refused: ${/^[\w.-]{1,60}$/.test(kind) ? kind : 'one of no kind Fleet has'}`);
    return null;
  }
}
