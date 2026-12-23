// What the hub takes of what a computer sends (nodes.ts hands it each message as it comes). A message this version cannot read is left out
// and logged (@fleet/protocol's DropLog): versions differ every day, since a release moves the hub first and never a Windows computer. An
// inventory is read one session and one account at a time, so what is wrong with one costs no other, and it still names all the computer has.
import { DropLog, NodeToHub, PROTOCOL_VERSION } from '@fleet/protocol';

type Refused = NonNullable<ReturnType<typeof NodeToHub.safeParse>['error']>;
type Inventory = Extract<NodeToHub, { t: 'inventory' }>;
/** The ids of all an inventory names, what cannot be read of it included: only what is not among them is gone from the computer. */
export interface Listed { accounts: ReadonlySet<string>; sessions: ReadonlySet<string> }
/** A message as the hub takes it. */
export type FromNode = Exclude<NodeToHub, Inventory> | (Inventory & { listed: Listed });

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

const idsOf = (list: unknown): Set<string> => new Set((list as Array<{ id?: unknown } | null>).flatMap((x) => (typeof x?.id === 'string' ? [x.id] : [])));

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
      read = NodeToHub.safeParse(readable(raw, read.error));
      if (!read.success) return null;
    }
    const m = read.data;
    if (m.t === 'inventory') { const all = raw as Inventory; return { ...m, listed: { accounts: idsOf(all.accounts), sessions: idsOf(all.sessions) } }; }
    if (m.t === 'hello' && m.protocol !== PROTOCOL_VERSION) this.log.once(`${computer(m.name)} speaks version ${m.protocol} of the protocol and this hub version ${PROTOCOL_VERSION}: its link stays, and what this hub cannot read of it is left out and logged`);
    return m;
  }
}
