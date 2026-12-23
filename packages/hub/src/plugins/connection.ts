// One connection of one plugin while this hub runs it (ADR-017 §5): when it reads, how it is doing, what it last read, and
// the context its plugin's code gets. Nothing a plugin does reaches past this file: a call that throws (also where nobody
// waits, guard.ts), hangs or answers late changes this connection's health and nothing else.
import { NeedsSetup, NotAllowed, savedOf, type AnyPlugin, type AskedContext, type Child, type Connection as Plain, type Live, type PluginContext, type Reading, type ReadRequest } from '@fleet/plugin-kit';
import type { Health, PluginInstance } from '@fleet/protocol';
import { runChild, standInChild } from './child.ts';
import { inHub, inPlugin, type Stray } from './guard.ts';
import { reach } from './reach.ts';
import { errorName, said, shownConfig, verdictOf } from './rules.ts';
import { placeOf, type PluginStore, type Row } from './store.ts';

/** A read takes at most this long: a workspace of a hundred conversations is read in two to four minutes. */
const READ_MS = 6 * 60_000;
/** What listens has answered by then: connecting goes on behind it, and `live` says how that went. */
const LISTEN_MS = 60_000;
/** How long what listens may take to hand over its last news: a hub that stops closes its store after a second. */
const CLOSE_MS = 800;
const BAD: ReadonlySet<Health> = new Set(['auth', 'setup', 'error']);

/** Who wants something read, and until when they wait for it. */
export interface Reader { actor: 'human' | 'supervisor'; plugin: string; instance: string; signal: AbortSignal; until: number }

export interface Surroundings {
  store: PluginStore;
  zone(): string;
  now(): Date;
  /** Anything about it changed: its cards are drawn again. */
  changed(): void;
  /** It stopped working, or works again. */
  health?(health: Health): void;
  read(request: ReadRequest, who: Reader): Promise<Reading>;
  log(line: string): void;
  upstream?: string;
  /** How long to wait before a first read, so that a dozen connections do not all ask at once. */
  stagger?(): number;
  listenMs?: number;
}

/** One call into a plugin: its context stops working when it is over, and what finishes late changes nothing. */
export interface Call<C> {
  ctx: C;
  /** Runs its code. */
  run<T>(work: () => T): T;
  /** Runs its code and waits for the answer: until the time is up, the connection stops, or it throws where nobody waits. */
  within<T>(work: () => Promise<T> | T): Promise<T>;
  end(): void;
}

/** Resolves once `p` is settled, or after `ms`. */
export async function within(p: unknown, ms: number): Promise<void> {
  let cut: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([p]), new Promise((r) => { cut = setTimeout(r, ms); cut.unref?.(); })]);
  clearTimeout(cut);
}

export class Connection {
  health: Health;
  detail: string | null = null;
  at: Date | null = null;
  nextAt: Date | null = null;
  data: unknown = null;
  /** The settings as the plugin reads them; null: they do not parse, so it is left out of everything. */
  config: unknown = null;
  private failures = 0;
  /** The trouble last told. */
  private said: Health | null = null;
  private life = new AbortController();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private reading: Promise<void> | null = null;
  private closeLive: (() => Promise<void> | void) | null = null;
  private shutting: Promise<void> | null = null;
  private readonly children = new Set<Child>();
  private running = false;
  /** It ran here before: its health then says something. */
  private begun = false;
  /** Removed: what still runs keeps nothing, which nobody could ever delete. */
  gone = false;
  /** Grows with every stop: whoever stopped it to start it again does not once somebody else stopped it since. */
  private stops = 0;

  constructor(readonly plugin: AnyPlugin, public row: Row, private readonly o: Surroundings) { this.health = row.enabled ? 'starting' : 'off'; }

  get id(): string { return this.row.id; }
  /** It is on and set up: what the plugin's cards and tools are given. */
  get usable(): boolean { return this.running && this.drawn; }
  /** It has settings that fit: its card shows what was read last, also while nobody reads it. */
  get drawn(): boolean { return this.config !== null && this.health !== 'setup' && this.health !== 'off'; }

  /** This hub does not run it yet (the one before it may still): what was kept is shown meanwhile. */
  wait(): void { if (!this.running) this.recall('starting'); }

  /** Reads what was kept and begins. Nothing here waits for the provider. */
  start(): void {
    const was = this.begun ? this.health : 'starting';
    this.begun = true;
    this.life = new AbortController();
    this.running = true;
    this.failures = 0;
    if (this.recall(was)) this.soon(this.o.stagger?.() ?? 0);
  }

  /** Its settings and what it read last, each as good as it is. False: there is nothing to run. */
  private recall(was: Health): boolean {
    this.config = null;
    if (!this.row.enabled) { this.set('off', null); return false; }
    const kept = this.o.store.read(this.id);
    if (kept) { try { this.data = this.plugin.data.parse(kept.data); this.at = kept.at; } catch { /* read again */ } }
    try { this.config = this.plugin.config.parse(shownConfig(this.plugin.manifest.fields, this.row.config)); } catch (e) {
      this.o.log(`its settings do not fit (${errorName(e)})`);
      this.set('setup', 'Its settings do not fit this release: open them and save them again');
      return false;
    }
    // What was read a moment ago is as good as it was: a hub that restarts, or «Read now», makes no account look lost. A
    // plugin that listens is up only once it says so, and one that was in trouble is not well because it is asked again.
    const age = this.at ? this.o.now().getTime() - this.at.getTime() : Infinity;
    const good = !this.plugin.listen && !BAD.has(was) && age < 2 * this.plugin.everyMs;
    this.set(this.data === null ? 'starting' : good ? 'ok' : 'stale', this.data === null || good ? null : 'Reading it again');
    return true;
  }

  /** Not started, and why. */
  hold(why: string): void { this.set('error', why); }

  /** Everything it has open is closed when this resolves (or after `ms`: what hangs is left behind, cut off). */
  async stop(ms = 5000): Promise<void> {
    this.stops++;
    this.running = false;
    this.clear();
    const { reading, life } = this;
    // Closed before it is cut off: what listens may hold news its provider sends only once.
    await this.shut();
    inPlugin(this.strayed, () => life.abort()); // and with it every process it had
    await within(reading, ms);
  }

  /** The owner asked («Try now», «Reconnect», a form saved): from the start, with no waiting. */
  async again(): Promise<void> {
    const stopped = this.stop(), mine = this.stops;
    await stopped;
    // Removed meanwhile, or this hub gave the port away: it stays closed.
    if (this.stops === mine) this.start();
  }

  /** A read now, for an action or a tool that wants fresh data; the one under way if there is one. */
  refresh(): Promise<void> { return (this.reading ??= this.readOnce().finally(() => { this.reading = null; })); }

  private clear(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; this.nextAt = null; }

  private soon(ms: number): void {
    this.clear();
    if (!this.running) return;
    this.nextAt = new Date(this.o.now().getTime() + ms);
    this.timer = inHub(() => setTimeout(() => { this.timer = null; void (this.plugin.listen ? this.listen() : this.refresh()); }, ms));
    this.timer.unref?.();
  }

  private set(health: Health, detail: string | null): void {
    const bad = BAD.has(health);
    if (bad ? this.said !== health : this.said !== null && health === 'ok') { this.said = bad ? health : null; this.o.health?.(health); }
    this.health = health;
    this.detail = detail;
    this.o.changed();
  }

  /** An error of its code that nobody waited for. */
  private readonly strayed: Stray = (e) => this.o.log(`an error nobody waited for: ${errorName(e)}`);

  private failed(e: unknown): void {
    this.failures++;
    const v = verdictOf(e, { hadData: this.data !== null, failures: this.failures });
    this.o.log(`${v.health}: ${errorName(e)}`);
    if (v.retryMs !== null) this.soon(v.retryMs); else this.clear();
    this.set(v.health, v.detail);
  }

  private async readOnce(): Promise<void> {
    if (!this.running || this.config === null) return;
    this.clear();
    const { life } = this;
    const call = this.call(life.signal, READ_MS, true);
    try {
      await call.within(() => this.plugin.refresh?.(call.ctx));
      if (life.signal.aborted) return;
      this.failures = 0;
      this.at = this.o.now();
      this.o.store.keep(this.id, this.at, this.data);
      this.soon(this.plugin.everyMs * (0.95 + Math.random() * 0.1));
      this.set('ok', null);
    } catch (e) { if (!life.signal.aborted) this.failed(e); } finally { call.end(); }
  }

  private async listen(): Promise<void> {
    if (!this.running || this.config === null) return;
    const { life } = this;
    await this.shut();
    if (life.signal.aborted) return;
    // This opening's own: a late word from one that is over is nobody's.
    const mine = new AbortController();
    const signal = AbortSignal.any([life.signal, mine.signal]);
    const stray: Stray = (e, thrown) => { this.strayed(e, thrown); if (thrown) over(e); };
    const cut = () => inPlugin(this.strayed, () => mine.abort());
    const over = (e: unknown) => { if (signal.aborted || !this.running) return; cut(); void this.shut(); this.failed(e); };
    const live: Live = {
      ok: () => {
        if (signal.aborted) return;
        this.failures = 0;
        this.at = this.o.now();
        // What it saved before this was not known to be whole: kept with its time, it has an age after a restart too.
        if (this.data !== null) this.o.store.keep(this.id, this.at, this.data);
        this.set('ok', null);
      },
      lost: (why) => { if (!signal.aborted) this.set(this.data === null ? 'starting' : 'stale', said(String(why)) || 'It is connecting again'); },
      ended: over,
    };
    this.nextAt = null;
    if (this.health !== 'stale') this.set('starting', this.detail);
    const late = setTimeout(() => over(new NotAllowed('late')), this.o.listenMs ?? LISTEN_MS);
    late.unref?.();
    try {
      const close = await inPlugin(stray, () => this.plugin.listen!(this.context(signal, false, stray), live));
      const shut = async () => { try { await within(inPlugin(this.strayed, async () => close()), CLOSE_MS); } finally { cut(); } };
      if (signal.aborted) { await shut(); return; }
      this.closeLive = shut;
    } catch (e) { over(e); } finally { clearTimeout(late); }
  }

  /** Whoever wants it closed waits for the closing under way: until that is over the account is still open. */
  private shut(): Promise<void> { return (this.shutting ??= this.close().finally(() => { this.shutting = null; })); }

  private async close(): Promise<void> {
    const close = this.closeLive;
    this.closeLive = null;
    try { await close?.(); } catch (e) { this.o.log(`closing: ${errorName(e)}`); }
    for (const c of this.children) c.kill();
    this.children.clear();
  }

  /** While a connection that listens is up, what it shows is current: its cards say so. */
  tick(): void { if (this.plugin.listen && this.health === 'ok') this.at = this.o.now(); }

  // ------------------------------------------------------------ what the plugin's code gets
  private call(outer: AbortSignal, ms: number, reading = false): Call<PluginContext> {
    const done = new AbortController();
    const cut = (why: unknown) => inPlugin(this.strayed, () => done.abort(why));
    const stray: Stray = (e, thrown) => { this.strayed(e, thrown); if (thrown) cut(e); };
    const timer = setTimeout(() => cut(new NotAllowed('late')), ms);
    timer.unref?.();
    const signal = AbortSignal.any([outer, done.signal]);
    const aborted = new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason instanceof Error ? signal.reason : new Error('stopped')), { once: true }));
    aborted.catch(() => undefined);
    return {
      ctx: this.context(signal, reading, stray),
      run: (work) => inPlugin(stray, work),
      within: (work) => Promise.race([inPlugin(stray, async () => work()), aborted]),
      end: () => { clearTimeout(timer); cut(new NotAllowed('over')); },
    };
  }

  /** For a tool or an action: it may also ask for a summary, when the owner lets this connection's words go there. */
  asked(actor: 'human' | 'supervisor', ms: number): Call<AskedContext> {
    const until = Date.now() + ms;
    const call = this.call(this.life.signal, ms);
    const read = async (request: ReadRequest): Promise<Reading> => {
      if (this.row.words === 'kept') throw new NeedsSetup(`The words in «${this.row.title}» stay with you: allow summaries in its settings first`);
      if (!request.notes.length) return { items: [] };
      return call.within(() => inHub(() => this.o.read(request, { actor, plugin: this.plugin.manifest.id, instance: this.id, signal: call.ctx.signal, until })));
    };
    return { ...call, ctx: Object.defineProperties(call.ctx, { read: { value: read } }) as AskedContext };
  }

  /** For logging in and out: before it has started, or after it stopped. */
  outside(ms: number): Call<PluginContext> {
    if (this.config === null) { try { this.config = this.plugin.config.parse(shownConfig(this.plugin.manifest.fields, this.row.config)); } catch { throw new NeedsSetup('Its settings do not fit: open them and save them again'); } }
    return this.call(new AbortController().signal, ms);
  }

  plain(): Plain {
    const c = this;
    return { instance: c.id, title: c.row.title, config: c.config, health: c.health, at: c.at, data: c.data };
  }

  private context(signal: AbortSignal, reading: boolean, stray: Stray): PluginContext {
    const c = this, { store } = this.o;
    const alive = () => { if (signal.aborted) throw new NotAllowed('over'); };
    const still = () => { if (c.gone) throw new NotAllowed('removed'); };
    const label = () => `${c.plugin.manifest.title}: ${c.row.title}`;
    return {
      instance: c.id, config: c.config, signal,
      get title() { return c.row.title; },
      get health() { return c.health; },
      get at() { return c.at; },
      get data() { return c.data as never; },
      get zone() { return c.o.zone(); },
      now: () => c.o.now(),
      save: (data) => {
        alive();
        c.data = JSON.parse(savedOf(data));
        // What a round saves was read just now, also when the rest of the round then fails.
        if (reading || (c.plugin.listen && c.health === 'ok')) c.at = c.o.now();
        store.keep(c.id, c.at, c.data);
        c.o.changed();
      },
      secret: (name) => store.secret(c.id, name),
      saveSecret: (name, value) => { still(); store.saveSecret(c.id, name, value, label()); },
      fetch: reach(c.plugin.manifest.hosts, signal, c.o.upstream),
      state: (name, parse) => { const kept = store.collection(c.id, name, parse); return { ...kept, set: (k, v) => { still(); kept.set(k, v); } }; },
      child: (entry, on) => {
        alive();
        const heard = { message: (m: unknown) => inPlugin(stray, () => on.message(m)), exit: () => inPlugin(stray, () => on.exit()) };
        const child = inHub(() => (c.o.upstream ? standInChild(entry, heard, c.o.upstream) : runChild(entry, heard, (l) => c.o.log(l))));
        c.children.add(child);
        signal.addEventListener('abort', () => { child.kill(); c.children.delete(child); }, { once: true });
        return child;
      },
      log: (event, counts) => c.o.log(`${event.replace(/[^\w .:-]/g, '').slice(0, 80)}${counts ? ` ${JSON.stringify(counts).slice(0, 300)}` : ''}`),
    };
  }

  /** The connection as the page shows it. */
  info(): PluginInstance {
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return {
      id: this.id, title: this.row.title, enabled: this.row.enabled, words: this.row.words, health: this.health, detail: this.detail,
      at: iso(this.at), nextAt: iso(this.nextAt), config: shownConfig(this.plugin.manifest.fields, this.row.config), secrets: this.row.secrets,
      ...placeOf(this.row),
    };
  }
}
