// Memory's routes (RFC 002 §3, docs/spec.md «Memory»): search what any session was told or answered and the facts
// worth keeping, list facts, remember one (or replace one), forget one, and the store's counts. The owner and the
// supervisor both call them; who wrote a fact is decided by the credential (the owner's cookie or token → `owner`,
// the supervisor's API token → `lysica`), never by the request, and every write is audited (`audit.memory.*`). A fact
// Lysica keeps is stored no more trusted than her conversation (RFC 002 §2), and her writes pass the provenance gate.
import { FACT_KINDS, MemoryRefused, search, type FactKind } from '@fleet/memory';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { MemoryFeed } from '../memory/index.ts';
import { lowest } from '../rules/index.ts';
import { mustCountReads, recordMemoryRead, safeSupervisorTaint, shadowGate, str } from './common.ts';
import type { Ctx, Router } from './router.ts';

const author = (c: Ctx) => (c.actor === 'human' ? 'owner' as const : 'lysica' as const);

function need(m: MemoryFeed | null): MemoryFeed {
  if (!m) throw new HttpError(503, 'memory is off on this hub (FLEET_MEMORY=off)');
  return m;
}

function kindOf(v: unknown): FactKind | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !(FACT_KINDS as readonly string[]).includes(v)) throw new HttpError(400, `kind is one of ${FACT_KINDS.join(', ')}`);
  return v as FactKind;
}

function idOf(v: unknown, name: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${name} is a fact id`);
  return n;
}

/** A refusal is the caller's 400 (409 for a fact someone more trusted wrote or one already closed), with its reason. */
function refused<T>(f: () => T): T {
  try { return f(); } catch (e) {
    if (e instanceof MemoryRefused) throw new HttpError(e.reason === 'outranked' || e.reason === 'closed' ? 409 : e.reason === 'unknown_fact' ? 404 : 400, `${e.reason}: ${e.message}`);
    throw e;
  }
}


export function memoryRoutes(r: Router, hub: Hub, memory: MemoryFeed | null, minSimilarity?: number): void {
  r.route('GET', '/api/memory/search', async (c) => {
    const m = need(memory);
    const q = (c.url.searchParams.get('q') ?? '').trim();
    if (!q) throw new HttpError(400, 'q is required');
    if (q.length > 500) throw new HttpError(400, 'q is longer than 500 characters');
    const only = c.url.searchParams.get('only');
    if (only && only !== 'facts' && only !== 'episodes') throw new HttpError(400, 'only is facts or episodes');
    return search(m.store, m.embedder, q, {
      limit: Number(c.url.searchParams.get('limit') ?? 8) || 8,
      sessionId: c.url.searchParams.get('session') ?? undefined,
      since: c.url.searchParams.get('since') ?? undefined,
      only: (only as 'facts' | 'episodes' | null) ?? undefined,
      minSimilarity,
    });
  });

  r.route('GET', '/api/memory/facts', (c) => {
    const m = need(memory);
    const kind = kindOf(c.url.searchParams.get('kind'));
    const facts = m.store.facts({ kind, subject: c.url.searchParams.get('subject') ?? undefined, includeClosed: c.url.searchParams.get('closed') === '1', limit: Number(c.url.searchParams.get('limit') ?? 100) || 100 });
    // What she read is counted when it is served, so forgetting a fact later cannot make her conversation trusted again.
    if (c.actor === 'supervisor') recordMemoryRead(hub, lowest(facts.map((f) => f.integrity)));
    return { facts };
  });

  r.route('POST', '/api/memory/facts', (c) => {
    const m = need(memory);
    const kind = kindOf(c.body.kind) ?? 'note';
    const replaces = c.body.replaces === undefined || c.body.replaces === null ? null : idOf(c.body.replaces, 'replaces');
    const subject = str(c.body.subject, 'subject');
    const text = str(c.body.text, 'text');
    const taint = c.actor === 'supervisor' ? safeSupervisorTaint(hub) : undefined;
    if (c.actor === 'supervisor' && replaces !== null) mustCountReads(hub); // the answer carries the old fact's words
    const out = refused(() => m.store.remember({ kind, subject, text, author: author(c), replaces, taint, source: c.actor === 'human' ? 'page' : 'lysica' }));
    if (c.actor === 'supervisor' && !out.existing) shadowGate(hub, 'memory.remember', { sessionId: null }, taint);
    if (!out.existing) hub.audit(c.actor, 'memory.remember', {}, { fact: out.fact.id, kind: out.fact.kind, integrity: out.fact.integrity, replaces: out.replaced?.id ?? null });
    if (c.actor === 'supervisor' && out.replaced) {
      try { recordMemoryRead(hub, out.replaced.integrity); } catch (e) {
        // The write happened and is audited; answer without the old fact's words rather than serve them uncounted.
        console.error('[fleet-hub] could not count the replaced fact as read:', e instanceof Error ? e.message : e);
        return { ...out, replaced: { ...out.replaced, subject: '', text: '' } };
      }
    }
    return out;
  });

  r.route('POST', '/api/memory/facts/:id/forget', (c) => {
    const m = need(memory);
    const taint = c.actor === 'supervisor' ? safeSupervisorTaint(hub) : undefined;
    const fact = refused(() => m.store.forget(idOf(c.params[0], 'id'), author(c)));
    if (c.actor === 'supervisor') shadowGate(hub, 'memory.forget', { sessionId: null }, taint);
    hub.audit(c.actor, 'memory.forget', {}, { fact: fact.id });
    return { fact };
  });

  r.route('GET', '/api/memory/stats', () => {
    if (!memory) return { enabled: false };
    return { enabled: true, ...memory.store.stats(), meaning: Boolean(memory.embedder) };
  });
}
