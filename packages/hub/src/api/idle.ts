// Workers that stand still, and how the owner wants them managed (ADR-038, docs/spec.md «Workers that stand still»): what Lysica reads of
// them and leaves as they are, and on her page the owner's switch, their preferences and what waits for their tap. Only the owner's
// credential makes a preference count, changes one or takes it back, and only it turns the notes off.
import type { IdleList, WorkersPage } from '@fleet/protocol';
import { MemoryRefused } from '@fleet/memory';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { Counted, IdleDesk, WorkerPreferences } from '../idle/index.ts';
import { recordMemoryRead, str } from './common.ts';
import type { Router } from './router.ts';

/** `preferences` null: this hub keeps no memory. */
export interface IdleDeps { desk: IdleDesk | null; preferences: WorkerPreferences | null }
export const NO_IDLE: IdleDeps = { desk: null, preferences: null };

export function idleRoutes(r: Router, hub: Hub, { desk: made, preferences }: IdleDeps): void {
  const desk = (): IdleDesk => {
    if (!made) throw new HttpError(503, 'nobody looks at workers that stand still on this hub');
    return made;
  };
  const kept = (): WorkerPreferences => {
    if (!preferences) throw new HttpError(503, 'memory is off on this hub (FLEET_MEMORY=off): it keeps no preference');
    return preferences;
  };
  const page = (): WorkersPage => { desk().readDecisions(); return { on: desk().on, notes: desk().brief(0).notes, preferences: preferences?.standing() ?? [], offers: preferences?.offers() ?? [], ...(preferences ? {} : { noMemory: true as const }) }; };
  /** A change of the owner's: audited, and answered with the page as it is after it. */
  const changed = (action: string, data: Record<string, unknown>): WorkersPage => { hub.audit('human', action, {}, data); return page(); };
  /** One that counts now; the log names the one that went for it, by its id: its words are erased. */
  const counted = (action: string, { fact, gone }: Counted, more: Record<string, unknown> = {}): WorkersPage => changed(action, { ...more, fact: fact.id, ...(gone === null ? {} : { replaces: gone }) });
  const refused = <T>(f: () => T): T => {
    try { return f(); } catch (e) { throw e instanceof MemoryRefused ? new HttpError(e.reason === 'closed' ? 409 : 400, e.message) : e; }
  };
  const idOf = (v: unknown): number => {
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, 'not the id of a preference');
    return n;
  };

  r.route('GET', '/api/idle', (c) => {
    if (c.url.searchParams.has('brief')) return desk().brief();
    const workers = desk().list();
    const list: IdleList = { ...desk().brief(workers.length), workers, preferences: (preferences?.standing() ?? []).map(({ id, text, since }) => ({ id, text, since })) };
    // All of it is the hub's states and the owner's own words; counted as it is served, as her digest is.
    if (c.actor === 'supervisor') recordMemoryRead(hub, 'principal');
    return list;
  });
  r.route('POST', '/api/idle/:id/leave', (c) => desk().leave(c.params[0], c.body.hours, c.body.reason, c.actor));

  r.route('GET', '/api/idle/page', page, true);
  r.route('PUT', '/api/idle/switch', (c) => {
    if (typeof c.body.on !== 'boolean') throw new HttpError(400, 'on must be true or false');
    desk().switch(c.body.on);
    return changed('idle.switch', { on: c.body.on });
  }, true);
  r.route('POST', '/api/idle/preferences', (c) => {
    const { replaces } = c.body, text = str(c.body.text, 'text').replace(/\s+/g, ' ').trim();
    return counted('preference.keep', refused(() => kept().write(text, replaces === undefined ? null : idOf(replaces))));
  }, true);
  r.route('POST', '/api/idle/preferences/:id/take-back', (c) => {
    const id = idOf(c.params[0]);
    refused(() => kept().takeBack(id));
    return changed('preference.take-back', { fact: id });
  }, true);
  r.route('POST', '/api/idle/offers/:id', (c) => {
    const { count, ...read } = c.body, offer = c.params[0];
    if (typeof count !== 'boolean') throw new HttpError(400, 'count must be true or false');
    if (count) return counted('preference.confirm', refused(() => kept().confirm(offer, read)), { offer });
    refused(() => kept().decline(offer, read));
    return changed('preference.decline', { offer });
  }, true);
}
