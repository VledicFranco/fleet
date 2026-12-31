// The workstream routes (A-21): list the owner's objectives, read one with its timeline, open one, add to its timeline,
// change its next step, what it waits for, its parent, its domain or who does it (a to-do, A-13), close it and take it up again. The owner and Lysica both
// call them; whose words an entry holds is decided by the credential. A domain is held to the owner's file here, by the rule
// of their accounts (connections/): it groups and shows, and nothing is ever decided by it. A source it waits for (V-17) is one that is set up. Every write is audited by ids,
// never with its words, and Lysica's pass the provenance gate.
import { EventSourceId, type Workstream } from '@fleet/protocol';
import { placeAsked } from '../connections/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { idOf } from '../given.ts';
import { SOURCE, Workstreams } from '../workstreams/index.ts';
import { limitParam, shadowGate, supervisorsWords } from './common.ts';
import type { Ctx, Router } from './router.ts';

/** `brings`: the sources of outside events a workstream may wait for now (events/, wired in features.ts). */
export function workstreamRoutes(r: Router, hub: Hub, brings: () => readonly string[]): void {
  const store = () => new Workstreams(hub.db);
  const id = (c: Ctx) => idOf(c.params[0], 'a workstream');
  /**
   * What a request gives, its domain one of the owner's file or `was`, the one the record has already; null, '' and
   * `default` are none. Else 400 with the ids there are.
   */
  const asked = (c: Ctx, was?: string): Ctx['body'] => { heard(c.body.waits); return { ...c.body, ...placeAsked({ domain: c.body.domain }, hub.domains.brief(), was) }; };
  /** Refuses to wait for a source nobody set up: nothing would ever come from it, and one misspelt would be waited for in silence. What is no source at all the store refuses. */
  const heard = (waits: unknown): void => {
    const on = (waits as { on?: unknown } | null | undefined)?.on, source = typeof on === 'string' && on.startsWith(SOURCE) ? on.slice(SOURCE.length) : '';
    if (!EventSourceId.safeParse(source).success) return;
    const there = brings();
    if (!there.includes(source)) throw new HttpError(404, `no source of outside events here is ${source}: ${there.length ? `there are ${there.join(', ')}` : 'none is set up'}; fleet_events lists each, with what is wrong with one`);
  };
  /** Without a file there is no id to give: a workstream is opened with the label it is given, and no other is written over it later. */
  const label = ({ body: { domain } }: Ctx): string | undefined => (typeof domain === 'string' && !hub.domains.brief().length ? domain : undefined);
  /** What the log says of one: who does it, for a to-do. A domain that is no id of the file is a label, so words: null, and its timeline names it once another takes its place. */
  const ids = (w: Workstream) => ({ workstream: w.id, parent: w.parent ?? null, domain: hub.domains.brief().find((d) => d.id === w.domain)?.id ?? null, ...(w.todo ? { todo: w.todo } : {}) });
  /** A write, then its record. One that is refused leaves none. */
  const write = <T>(c: Ctx, action: string, act: () => T, data: (out: T) => Record<string, unknown>): T => {
    // The hub that has the port writes; this one was replaced by it and shares its database (ADR-006).
    if (hub.handingOver) throw new HttpError(503, 'Fleet is changing to a new release: ask again in a moment');
    const out = act();
    if (c.actor === 'supervisor') shadowGate(hub, c, `workstream.${action}`, { sessionId: null });
    hub.audit(c.actor, `workstream.${action}`, {}, data(out));
    return out;
  };

  r.route('GET', '/api/workstreams', (c) => store().list({ closed: c.url.searchParams.get('closed') === '1', limit: limitParam(c, 50) }));

  r.route('GET', '/api/workstreams/:id', (c) => ({ workstream: store().get(id(c)), ...store().timeline(id(c), limitParam(c, 50)) }));

  r.route('POST', '/api/workstreams', (c) => write(c, 'open', () => store().open(asked(c, label(c)), c.actor, supervisorsWords(hub, c)), ids));

  r.route('POST', '/api/workstreams/:id', (c) => write(c, 'update', () => store().update(id(c), asked(c, store().get(id(c)).domain), c.actor, supervisorsWords(hub, c)),
    (w) => ({ ...ids(w), changed: ['next', 'waits', 'parent', 'domain', 'todo'].filter((k) => c.body[k] !== undefined) })));

  r.route('POST', '/api/workstreams/:id/entries', (c) => write(c, 'entry', () => ({ entry: store().add(id(c), c.body, c.actor, supervisorsWords(hub, c)) }),
    ({ entry }) => ({ workstream: id(c), kind: entry.kind, outside: entry.outside ?? false, task: entry.task ?? null })));

  r.route('POST', '/api/workstreams/:id/close', (c) => write(c, 'close', () => store().close(id(c), c.body, c.actor, supervisorsWords(hub, c)), (w) => ({ workstream: w.id })));

  // Both may: a close of hers can be undone, and the owner asks for it by talking to her.
  r.route('POST', '/api/workstreams/:id/reopen', (c) => write(c, 'reopen', () => store().reopen(id(c), c.actor), (w) => ({ workstream: w.id })));
}
