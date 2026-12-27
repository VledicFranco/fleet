// Memory's routes (RFC 002 §3, docs/spec.md «Memory»): search what any session was told or answered and the facts
// worth keeping (the newest when nothing is looked for, A-17), list facts, remember one (or replace one), forget one, and the store's counts. The owner and the
// supervisor both call them; who wrote a fact is decided by the credential (the owner's cookie or token → `owner`,
// the supervisor's API token → `lysica`), never by the request, and every write is audited (`audit.memory.*`). A fact
// Lysica keeps is stored no more trusted than her conversation (RFC 002 §2), and her writes pass the provenance gate. What a
// fact comes from is the request's to name (A-18); which domain that is in is Fleet's to say, and that a fact holds in every
// domain the owner's alone (`general`).
import { FACT_KINDS, holds, MemoryRefused, nearest, ONLY, readSource, search, type Fact, type FactKind, type NewFact } from '@fleet/memory';
import { noSuchDomain } from '../connections/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { isWorkers, type WorkerPreferences } from '../idle/index.ts';
import { domainFrom, type MemoryFeed } from '../memory/index.ts';
import { lowest } from '../rules/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { limitParam, mustCountReads, recordMemoryRead, safeSupervisorTaint, shadowGate, str } from './common.ts';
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

/**
 * Where a fact comes from, as the request names it, and the session it is filed with: the one named, or the one a task's work
 * ran in. Its domain is the hub's word, never the request's (A-18 AC-5); one gone from the hub's list left it on its episodes.
 * `outside`: a workstream it names keeps the quoted words as outside text (what a session, a task or a web page said is so by itself).
 */
function comesFrom(hub: Hub, m: MemoryFeed, given: unknown, quote: string | null): Pick<NewFact, 'source' | 'session'> & { outside?: boolean } | null {
  if (given === undefined || given === null || given === '') return null;
  const source = refused(() => readSource(str(given, 'source')));
  if (source.kind === 'workstream') {
    const words = new Workstreams(hub.db).outsideWords(Number(source.id)); // a 404 when there is none
    return { source, outside: quote !== null && words.some((t) => holds(t, quote)) };
  }
  const task = source.kind === 'task' ? hub.db.tasks.get(Number(source.id)) : undefined;
  if (task === null) throw new HttpError(404, 'there is no such task');
  const id = source.kind === 'session' ? source.id : task?.sessionId;
  if (!id) return { source };
  const listed = hub.sessions.get(id);
  const domain = listed ? domainFrom(listed) : m.store.sessionDomain(id);
  if (domain === undefined && !task) throw new HttpError(404, 'there is no such session, nor anything Fleet recorded of it');
  return { source, session: { id, domain: domain ?? null } };
}

type Kept = { fact: Fact; replaced: Fact | null; existing: boolean };
/** A fact whose words stay unsaid: what is left is Fleet's own. */
type Unsaid = Pick<Fact, 'id' | 'integrity'>;
const outsideText = (f: Fact): boolean => f.integrity === 'untrusted';

/**
 * What the supervisor is answered when she keeps a fact: with it, the standing ones nearest to it (A-18 AC-11), so that she sees
 * what it contradicts. For the gate her tool answers states only, so the words in this answer are counted as she is served
 * them, once, as the least trusted of them. One kept from outside text is told by its id alone while her conversation holds none (AC-12),
 * and a fact that stood already, by the words she sent, without the source and the quote it was kept with. When nothing can be
 * counted the fact is kept all the same, and the answer has no words but hers (`nearest` null).
 */
function toHer(hub: Hub, kept: Kept, near: readonly Fact[]): Record<string, unknown> {
  const clean = safeSupervisorTaint(hub) !== 'untrusted';
  const hidden = (f: Fact) => clean && outsideText(f);
  const bare = ({ source: _s, quote: _q, ...f }: Fact) => f;
  const read = [kept.replaced, kept.existing ? kept.fact : null, ...near].filter((f): f is Fact => f !== null && (f === kept.replaced || !hidden(f)));
  try {
    if (read.length) recordMemoryRead(hub, lowest(read.map((f) => f.integrity)));
  } catch (e) {
    // The write happened and is audited; answer without the others' words rather than serve them uncounted.
    console.error('[fleet-hub] could not count the facts beside a new one as read:', e instanceof Error ? e.message : e);
    return { ...kept, fact: kept.existing ? bare(kept.fact) : kept.fact, replaced: kept.replaced && { ...bare(kept.replaced), subject: '', text: '' }, nearest: null };
  }
  return {
    ...kept, fact: kept.existing && hidden(kept.fact) ? bare(kept.fact) : kept.fact,
    nearest: near.map((f): Fact | Unsaid => (hidden(f) ? { id: f.id, integrity: f.integrity } : f)),
  };
}

export function memoryRoutes(r: Router, hub: Hub, memory: MemoryFeed | null, minSimilarity?: number, preferences: WorkerPreferences | null = null): void {
  r.route('GET', '/api/memory/search', async (c) => {
    const m = need(memory);
    const q = (c.url.searchParams.get('q') ?? '').trim();
    if (q.length > 500) throw new HttpError(400, 'q is longer than 500 characters');
    const asked = c.url.searchParams.get('only');
    const only = ONLY.find((o) => o === asked);
    if (asked && !only) throw new HttpError(400, `only is one of ${ONLY.join(', ')}`);
    // An empty id and `default` are refused with the unknown ones: what has no domain is found by a search that names none.
    const domain = c.url.searchParams.get('domain') ?? undefined;
    if (domain !== undefined && !hub.domains.config.domains.some((d) => d.id === domain)) throw new HttpError(400, noSuchDomain(hub.domains.config.domains));
    return search(m.store, m.embedder, q, {
      limit: limitParam(c, 8),
      sessionId: c.url.searchParams.get('session') ?? undefined,
      since: c.url.searchParams.get('since') ?? undefined,
      only,
      domain,
      minSimilarity,
    });
  });

  r.route('GET', '/api/memory/facts', (c) => {
    const m = need(memory);
    const kind = kindOf(c.url.searchParams.get('kind'));
    const id = c.url.searchParams.get('id');
    const closed = c.url.searchParams.get('closed') === '1';
    // One asked for by its id is told as long as it has words: a forget names replaced ones so.
    const facts = m.store.facts({ id: id === null ? undefined : idOf(id, 'id'), kind, subject: c.url.searchParams.get('subject') ?? undefined, includeClosed: closed || id !== null, limit: limitParam(c, 100) })
      .filter((f) => closed || f.closed !== 'forgotten');
    // What she read is counted when it is served, so forgetting a fact later cannot make her conversation trusted again.
    if (c.actor === 'supervisor') recordMemoryRead(hub, lowest(facts.map((f) => f.integrity)));
    return { facts };
  });

  r.route('POST', '/api/memory/facts', async (c) => {
    const m = need(memory);
    const kind = kindOf(c.body.kind) ?? 'note';
    const replaces = c.body.replaces === undefined || c.body.replaces === null ? null : idOf(c.body.replaces, 'replaces');
    const subject = str(c.body.subject, 'subject');
    const text = str(c.body.text, 'text');
    if (c.body.general !== undefined && c.body.general !== null) {
      throw c.actor === 'human' ? new HttpError(400, 'keep the fact first, then mark it: PUT /api/memory/facts/<id>/general') : new HttpError(403, 'only the owner marks a fact as general');
    }
    const quote = c.body.quote ? str(c.body.quote, 'quote') : null;
    const { outside, ...from } = comesFrom(hub, m, c.body.source, quote) ?? { source: c.actor === 'human' ? 'page' as const : 'lysica' as const };
    // How the owner wants workers managed: hers is a proposal, on the owner's own words, until they tap it (ADR-038).
    const onWorkers = isWorkers(subject) || (replaces !== null && isWorkers(m.store.fact(replaces)?.subject ?? ''));
    if (onWorkers && !preferences) throw new HttpError(503, 'this hub keeps no preferences on workers');
    if (onWorkers && !isWorkers(subject)) throw new HttpError(400, 'a preference on workers is replaced only by another one');
    const checked = onWorkers ? preferences!.check({ kind, text, author: author(c), owners: 'source' in from && typeof from.source === 'object' && from.source?.kind === 'owner', quote, replaces }) : null;
    const taint = c.actor === 'supervisor' ? safeSupervisorTaint(hub) : undefined;
    if (c.actor === 'supervisor' && replaces !== null) mustCountReads(hub); // the answer carries the old fact's words
    const keep = (inPlaceOf: number | null) => refused(() => m.store.remember({ kind, subject, text, author: author(c), replaces: inPlaceOf, taint: taint && outside ? 'untrusted' : taint, quote, ...from }));
    let out = keep(checked ? checked.replaces : replaces);
    // The same words of hers from before, on no words of the owner's, are no proposal: now they are one.
    if (checked && c.actor === 'supervisor' && out.existing && out.fact.author === 'lysica' && !preferences!.isOffer(out.fact)) out = keep(out.fact.id);
    // Which one of theirs a proposal would take the place of can change while it waits: a write of hers too, and pages read again by its record.
    const instead = !out.existing || preferences?.isOffer(out.fact) ? checked?.noted(out.fact.id) ?? null : null;
    if (c.actor === 'supervisor' && (!out.existing || instead !== null)) shadowGate(hub, c, 'memory.remember', { sessionId: null }, taint);
    if (!out.existing) hub.audit(c.actor, 'memory.remember', {}, { fact: out.fact.id, kind: out.fact.kind, integrity: out.fact.integrity, replaces: out.replaced?.id ?? null });
    if (instead !== null) hub.audit(c.actor, 'preference.link', {}, { offer: out.fact.id, instead });
    return c.actor === 'supervisor' ? toHer(hub, out, await nearest(m.store, m.embedder, out.fact)) : out;
  });

  // The owner's alone, by their credential (A-18 AC-8): a fact marked so is found in every domain.
  r.route('PUT', '/api/memory/facts/:id/general', (c) => {
    const m = need(memory);
    if (typeof c.body.general !== 'boolean') throw new HttpError(400, 'general is true or false');
    const fact = refused(() => m.store.markGeneral(idOf(c.params[0], 'id'), c.body.general as boolean));
    hub.audit(c.actor, 'memory.general', {}, { fact: fact.id, general: fact.general });
    return { fact };
  }, true);

  r.route('POST', '/api/memory/facts/:id/forget', (c) => {
    const m = need(memory);
    const taint = c.actor === 'supervisor' ? safeSupervisorTaint(hub) : undefined;
    const out = refused(() => m.store.forget(idOf(c.params[0], 'id'), author(c)));
    if (c.actor === 'supervisor') shadowGate(hub, c, 'memory.forget', { sessionId: null }, taint);
    hub.audit(c.actor, 'memory.forget', {}, { fact: out.fact.id, also: out.also });
    return out;
  });

  r.route('GET', '/api/memory/stats', () => {
    if (!memory) return { enabled: false };
    return { enabled: true, ...memory.store.stats(), meaning: Boolean(memory.embedder) };
  });
}
