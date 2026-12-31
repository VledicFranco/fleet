// The workstream routes (A-21): list the owner's objectives, read one with its timeline, open one, add to its timeline,
// change its next step, what it waits for or its parent, close it and take it up again. The owner and Lysica both call
// them; whose words an entry holds is decided by the credential. Every write is audited by id, never with its words, and
// Lysica's pass the provenance gate.
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { idOf } from '../given.ts';
import { Workstreams } from '../workstreams/index.ts';
import { limitParam, shadowGate, supervisorsWords } from './common.ts';
import type { Ctx, Router } from './router.ts';

export function workstreamRoutes(r: Router, hub: Hub): void {
  const store = () => new Workstreams(hub.db);
  const id = (c: Ctx) => idOf(c.params[0], 'a workstream');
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

  r.route('POST', '/api/workstreams', (c) => write(c, 'open', () => store().open(c.body, c.actor, supervisorsWords(hub, c)), (w) => ({ workstream: w.id, parent: w.parent ?? null })));

  r.route('POST', '/api/workstreams/:id', (c) => write(c, 'update', () => store().update(id(c), c.body, c.actor, supervisorsWords(hub, c)),
    (w) => ({ workstream: w.id, parent: w.parent ?? null, changed: ['next', 'waits', 'parent'].filter((k) => c.body[k] !== undefined) })));

  r.route('POST', '/api/workstreams/:id/entries', (c) => write(c, 'entry', () => ({ entry: store().add(id(c), c.body, c.actor, supervisorsWords(hub, c)) }),
    ({ entry }) => ({ workstream: id(c), kind: entry.kind, outside: entry.outside ?? false, task: entry.task ?? null })));

  r.route('POST', '/api/workstreams/:id/close', (c) => write(c, 'close', () => store().close(id(c), c.body, c.actor, supervisorsWords(hub, c)), (w) => ({ workstream: w.id })));

  // Both may: a close of hers can be undone, and the owner asks for it by talking to her.
  r.route('POST', '/api/workstreams/:id/reopen', (c) => write(c, 'reopen', () => store().reopen(id(c), c.actor), (w) => ({ workstream: w.id })));
}
