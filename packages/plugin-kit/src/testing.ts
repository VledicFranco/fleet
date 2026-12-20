// @fleet/plugin-kit/testing: a stand-in for the hub, and the suite every plugin passes (ADR-017). A plugin's test gives
// the suite its plugin, a working connection and an upstream that answers; the suite then breaks that upstream in every
// way the real one can and checks that the plugin says the right thing, leaks nothing and draws only cards that fit whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CardDraft, Health } from '@fleet/protocol';
import { checkCards, waiting } from './check.ts';
import { AuthNeeded, NeedsSetup, RetryAfter, type AskedContext, type Child, type Collection, type Reading, type ReadRequest } from './context.ts';
import type { HubPlugin } from './define.ts';
import { addressOf, collectionOf, savedOf } from './limits.ts';
import { notFacts } from './plain.ts';

export type Upstream = (url: URL, init: { method: string; headers: Record<string, string>; body: string | null }) => Response | Promise<Response>;

/** A stand-in for the child process: what the plugin sent it, and how the test answers. */
export interface FakeChild extends Child { entry: URL; sent: unknown[]; killed: boolean; say(message: unknown): void; die(): void }

export interface FakeHost<C, D> {
  /** What a tool or an action gets; a refresh gets the same. */
  ctx: AskedContext<C, D>;
  secrets: Map<string, string>;
  /** Each line as the hub would log it. */
  logs: string[];
  /** Every request the plugin made. */
  calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string | null }>;
  /** What it keeps, as plain values. */
  states: Map<string, Map<string, unknown>>;
  children: FakeChild[];
  reads: ReadRequest[];
  upstream: Upstream;
  clock: { now: Date };
  health: Health;
  abort(): void;
}

export interface FakeHostOptions<C, D> {
  config: C;
  hosts: readonly string[];
  secrets?: Record<string, string>;
  upstream?: Upstream;
  instance?: string;
  title?: string;
  health?: Health;
  data?: D | null;
  now?: Date;
  zone?: string;
  read?: (r: ReadRequest) => Reading;
}

const START = new Date('2026-12-19T10:00:00Z');

/** A connection's context with nothing real behind it. */
export function fakeHost<C, D = unknown>(o: FakeHostOptions<C, D>): FakeHost<C, D> {
  const abort = new AbortController();
  const clock = { now: o.now ?? START };
  let data: D | null = o.data ?? null;
  let at: Date | null = data === null ? null : clock.now;
  const host: Omit<FakeHost<C, D>, 'ctx'> = {
    secrets: new Map(Object.entries(o.secrets ?? {})), logs: [], calls: [], states: new Map(), children: [], reads: [],
    health: o.health ?? 'ok', upstream: o.upstream ?? (() => new Response('no upstream', { status: 503 })), clock, abort: () => abort.abort(),
  };
  const ctx: AskedContext<C, D> = {
    instance: o.instance ?? 'test-1', title: o.title ?? 'Test', config: o.config, signal: abort.signal, zone: o.zone ?? 'UTC',
    get health() { return host.health; },
    get at() { return at; },
    get data() { return data; },
    save: (d) => { data = JSON.parse(savedOf(d)) as D; at = new Date(clock.now); },
    now: () => new Date(clock.now),
    secret: (n) => host.secrets.get(n) ?? null,
    saveSecret: (n, v) => { if (v === null) host.secrets.delete(n); else host.secrets.set(n, v); },
    fetch: async (raw, init = {}) => {
      const url = addressOf(raw, o.hosts);
      const call = { url: raw, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? null };
      host.calls.push(call);
      return host.upstream(url, call);
    },
    state: <T>(name: string, parse: (v: unknown) => T): Collection<T> => {
      const m = host.states.get(collectionOf(name)) ?? new Map<string, unknown>();
      host.states.set(name, m);
      const read = (v: unknown): T | null => { try { return parse(structuredClone(v)); } catch { return null; } };
      return {
        get: (k) => (m.has(k) ? read(m.get(k)) : null),
        set: (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); },
        delete: (k) => { m.delete(k); },
        all: () => new Map([...m].map(([k, v]) => [k, read(v)] as const).filter((x): x is [string, T] => x[1] !== null)),
      };
    },
    child: (entry, on) => {
      const c: FakeChild = { entry, sent: [], killed: false, send: (m) => { c.sent.push(structuredClone(m)); }, kill: () => { c.killed = true; }, say: (m) => on.message(structuredClone(m)), die: () => on.exit() };
      host.children.push(c);
      return c;
    },
    read: async (r) => {
      host.reads.push(r);
      if (!o.read) throw new Error('no account can read now');
      return o.read(r);
    },
    log: (event, counts) => { host.logs.push(`${event} ${JSON.stringify(counts ?? {})}`); },
  };
  return Object.assign(host, { ctx });
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** The cards are ones the hub shows whole: their shapes, their links, plain JSON, and what waits is said where the tray looks. */
export function assertCards(plugin: { manifest: HubPlugin<unknown, unknown>['manifest']; actions?: Record<string, unknown> }, cards: unknown, instances: readonly string[] = ['test-1']): CardDraft[] {
  assert.deepEqual(JSON.parse(JSON.stringify(cards)), cards, 'a card is plain JSON');
  const out = checkCards(plugin.manifest, cards, new Set(instances));
  assert.deepEqual(out.dropped, [], 'nothing had to be left out');
  for (const c of out.cards) {
    for (const a of [...(c.actions ?? []), ...c.blocks.flatMap((b) => (b.type === 'list' ? b.items.flatMap((i) => i.actions ?? []) : []))]) {
      if (!a.href) assert.ok(Object.hasOwn(plugin.actions ?? {}, a.id), `card ${c.id} has a button «${a.label}» and the plugin no action ${a.id}`);
    }
    if (c.tone === 'needs-you' && !waiting(c).length) assert.ok(c.headline, `card ${c.id} needs the owner and does not say why: an item with that tone, or a headline`);
    if (c.tone !== 'needs-you') assert.equal(waiting(c).length, 0, `card ${c.id} is ${c.tone} with items that need the owner`);
  }
  return out.cards;
}

export interface SuiteInput<C, D> {
  plugin: HubPlugin<C, D>;
  config: C;
  secrets: Record<string, string>;
  /** The provider, answering well. Every string in `outside` appears somewhere in its answers. */
  upstream?: Upstream;
  /** Other people's words planted in the answers: they may reach a card, never a log, an error or a tool's facts. */
  outside: string[];
  /** The provider's answer with this as what another person wrote or chose (a title, a name, an id): the card must still be whole. */
  planted?: (text: string) => Upstream;
  now?: Date;
  zone?: string;
  /** How the provider says «this login is over», and «slow down», when not with a 401 and a 429. */
  loginOver?: () => Response;
  slowDown?: () => Response;
  /** Data for a plugin that listens instead of refreshing. */
  sample?: D;
  /** What the reader writes when a tool asks for it; by default one line about each note. */
  read?: (r: ReadRequest) => Reading;
  /** The input to call a tool with, when an empty one does not do. */
  toolInputs?: Record<string, Record<string, unknown>>;
}

/** Registers the tests every plugin passes. */
export function pluginSuite<C, D>(i: SuiteInput<C, D>): void {
  const { plugin } = i;
  const name = plugin.manifest.id;
  const zone = i.zone ?? 'UTC';
  const host = (o: Partial<FakeHostOptions<C, D>> = {}) => fakeHost<C, D>({ config: i.config, secrets: i.secrets, hosts: plugin.manifest.hosts, upstream: i.upstream, now: i.now, zone, read: i.read ?? ((r) => ({ items: r.notes.slice(0, 12).map((n) => ({ refs: [n.ref], gist: 'Wants an answer' })) })), ...o });
  const draw = (hosts: Array<FakeHost<C, D>>) => assertCards(plugin, plugin.cards(hosts.map((h) => h.ctx), { now: hosts[0].ctx.now(), zone }), hosts.map((h) => h.ctx.instance));
  const secretValues = Object.values(i.secrets).filter((s) => s.length > 3);
  const clean = (what: string, text: string, forbidden: string[]) => { for (const f of forbidden) assert.ok(!text.includes(f), `${what} carries ${secretValues.includes(f) ? 'a secret' : 'other people\'s words'}`); };
  const load = async (h: FakeHost<C, D>): Promise<FakeHost<C, D>> => {
    if (i.sample !== undefined) h.ctx.save(i.sample); else await plugin.refresh!(h.ctx);
    assert.ok(h.ctx.data !== null, 'a refresh saves what it read');
    assert.deepEqual(JSON.parse(JSON.stringify(plugin.data.parse(h.ctx.data))), h.ctx.data, 'what it keeps is what it can read again');
    return h;
  };

  test(`${name}: its manifest is data the page can draw a form from`, () => {
    const m = plugin.manifest;
    assert.deepEqual(JSON.parse(JSON.stringify(m)), m);
    assert.equal(new Set(m.fields.map((f) => f.name)).size, m.fields.length, 'field names are unique');
    for (const h of [...m.hosts, ...m.links.filter((l) => l !== '*')]) assert.match(h, /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/, `${h} is a host name`);
  });

  test(`${name}: draws cards that fit whole, before its first read too, and the same twice`, async () => {
    plugin.cards([], { now: host().ctx.now(), zone });
    for (const health of ['starting', 'ok', 'stale', 'auth', 'error'] as const) draw([host({ health })]);
    const h = await load(host());
    const cards = draw([h]);
    assert.deepEqual(draw([h]), cards, 'the same data and time give the same cards');
    clean('a card', JSON.stringify(cards), secretValues);
    if (plugin.manifest.multiple) draw([h, await load(host({ instance: 'test-2', title: 'Other' })), host({ instance: 'test-3', title: 'Down', health: 'error' })]);
  });

  test(`${name}: its log and its tools' facts carry no secret and nobody else's words`, async () => {
    const h = await load(host());
    clean('the log', h.logs.join('\n'), [...secretValues, ...i.outside]);
    for (const [tool, def] of Object.entries(plugin.tools ?? {})) {
      const input = def.input.safeParse(i.toolInputs?.[tool] ?? {});
      assert.ok(input.success, `${tool} needs an input: give the suite one in toolInputs`);
      const r = await def.run([h.ctx], input.data);
      assert.equal(notFacts(r.facts), null, `${tool}'s facts hold more than tokens`);
      clean(`${tool}'s facts`, JSON.stringify(r.facts), [...secretValues, ...i.outside]);
      clean(`${tool}'s words`, JSON.stringify(r.words ?? null), secretValues);
      if (r.words !== undefined) assert.equal(def.words, true, `${tool} returns words, so it must say words: true`);
      for (const id of Object.keys(r.words ?? {})) assert.equal(id, h.ctx.instance, `${tool}'s words are kept by connection`);
    }
  });

  if (i.planted) for (const [what, text] of [['very long', 'x'.repeat(6000)], ['all emoji', '\u{1F600}'.repeat(5000)], ['hiding and reversing', 'pay \u202Etxt.exe\u202C\u0000\u200B now'], ['empty', '']] as const) {
    test(`${name}: another person's ${what} text costs nobody their place on the card`, async () => { draw([await load(host({ upstream: i.planted!(text) }))]); });
  }

  if (!plugin.refresh || !i.upstream) return;
  const leaky = [...i.outside, ...secretValues].join(' ');
  const body = JSON.stringify({ error: { message: leaky }, ok: false });
  const fails = async (upstream: Upstream): Promise<{ error: unknown; h: FakeHost<C, D> }> => {
    const h = host({ upstream });
    try { await plugin.refresh!(h.ctx); } catch (error) { return { error, h }; }
    throw new assert.AssertionError({ message: 'the refresh succeeded on a broken answer' });
  };
  /** What the owner or Lysica would be shown of an error: only the kit's own carry their text. */
  const quiet = (error: unknown, h: FakeHost<C, D>) => clean('what it says', `${error instanceof AuthNeeded || error instanceof NeedsSetup || error instanceof RetryAfter ? error.message : ''}\n${h.logs.join('\n')}`, [...secretValues, ...i.outside]);

  test(`${name}: a login that is over asks for a new one`, async () => {
    const { error, h } = await fails(i.loginOver ?? (() => new Response(body, { status: 401 })));
    assert.ok(error instanceof AuthNeeded, `threw ${String(error)}`);
    quiet(error, h);
  });

  test(`${name}: told to slow down, it says for how long`, async () => {
    const { error, h } = await fails(i.slowDown ?? (() => new Response(body, { status: 429, headers: { 'retry-after': '37' } })));
    assert.ok(error instanceof RetryAfter && error.ms >= 30_000, `threw ${String(error)}`);
    quiet(error, h);
  });

  for (const [what, answer] of [
    ['a server error', () => new Response(body, { status: 500 })],
    ['a page instead of data', () => new Response(`<html>${leaky}</html>`, { status: 200 })],
    ['a redirect to a login page', () => new Response('', { status: 302, headers: { location: 'https://login.example/' } })],
    ['no answer', () => { throw new TypeError('fetch failed'); }],
  ] as Array<[string, Upstream]>) {
    test(`${name}: ${what} is an error to try again, never an empty day`, async () => {
      const { error, h } = await fails(answer);
      assert.ok(error instanceof Error && !(error instanceof AuthNeeded) && !(error instanceof NeedsSetup), `threw ${String(error)}`);
      quiet(error, h);
    });
  }
}
