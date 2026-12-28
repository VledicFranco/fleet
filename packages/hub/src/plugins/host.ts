// The plugin host (ADR-017 §5): every connection the owner made, run while this hub holds the port, its cards drawn and
// sent to the page, Lysica's tools and the owner's buttons answered, and logins on a provider's page begun and finished.
// The routes (api/plugins.ts) are thin over it: who may call what is decided there.
import { plain, z, type ActionResult, type AnyPlugin, type Reading, type ReadRequest, type ToolDef } from '@fleet/plugin-kit';
import type { Health, HubToBrowser, PluginCard, PluginState, PluginTool, WordsGrant } from '@fleet/protocol';
import { changedIn, placed, type AccountKeeper, type Kept, type Place } from '../connections/index.ts';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';
import { accountOf, cardsOf, infoOf, missingOf, schemaOf } from './drawn.ts';
import { Connection, within, type Reader, type Surroundings } from './connection.ts';
import { formOf, keepSecret, titleOf } from './form.ts';
import { inHub } from './guard.ts';
import { Lease } from './lease.ts';
import { Logins } from './logins.ts';
import { answerText, errorName, verdictOf } from './rules.ts';
import { Starts } from './starts.ts';
import { newId, placeOf, PluginStore, type Row, type Secrets, type StateOf } from './store.ts';

/** Past the reader's own limits (45 s to start, 150 s to answer), which any tool or action may wait for. */
const CALL_MS = 230_000;
const LOGIN_MS = 60_000;
const MINUTE = 60_000;
/** The page is told of a change at most this often: a busy group is not a message to the phone each time. */
const TELL_MS = 900;
const MAX_CONNECTIONS = 40;
/** How long something can be taken back: longer than the page offers it, so a late tap still works. */
const UNDO_MS = 60_000;

export interface HostOptions {
  plugins: readonly AnyPlugin[];
  db: StateOf;
  /** Null: the vault did not open, so nothing can be kept safely and no connection runs. */
  vault: Secrets | null;
  /** To every browser now. */
  tell(m: HubToBrowser): void;
  read(request: ReadRequest, who: Reader): Promise<Reading>;
  /** A connection stopped working, or works again: worth an event. */
  health?(plugin: string, connection: string, health: Health): void;
  release?: string | null;
  log?(line: string): void;
  now?(): Date;
  /** The one stand-in for every provider (a test fleet). */
  upstream?: string;
  stagger?(): number;
  tellMs?: number;
  leaseMs?: number;
  listenMs?: number;
}

export type Actor = 'human' | 'supervisor';
/** `undo`: names how to take it back, for a minute. */
export interface Acted { message?: string; undo?: string }
export interface ActionTarget { instance: string | null; card: string; item: string | null; action: string; at: string | null }

export class PluginHost implements AccountKeeper {
  private readonly plugins: ReadonlyMap<string, AnyPlugin>;
  private readonly store: PluginStore | null;
  private readonly settings: FeatureState<string>;
  private readonly logins: Logins;
  private readonly lease: Lease;
  private readonly starts: Starts;
  private readonly connections = new Map<string, Connection>();
  private readonly cards = new Map<string, PluginCard[]>();
  private readonly dirty = new Set<string>();
  private readonly told = new Map<string, string>();
  private telling: ReturnType<typeof setTimeout> | null = null;
  private minute: ReturnType<typeof setInterval> | null = null;
  private serving = false;
  /** The removals under way, by their connection, and how to end what each waits for. */
  private readonly leaving = new Map<string, { gone: Promise<void>; hurry(): void }>();
  private closing: Promise<void> = Promise.resolve();
  /** What the owner did in the last minute and can take back, by a name only their page was told. */
  private readonly undos = new Map<string, { c: Connection; undo: NonNullable<ActionResult['undo']>; until: number }>();

  constructor(private readonly o: HostOptions) {
    this.plugins = new Map(o.plugins.map((p) => [p.manifest.id, p]));
    this.store = o.vault ? new PluginStore(o.db, o.vault) : null;
    this.settings = o.db.state('plugins.settings', (v) => z.string().parse(v));
    this.logins = new Logins(o.db, () => this.now().getTime());
    this.lease = new Lease(o.db, { holdMs: o.leaseMs });
    this.starts = new Starts(o.db, { release: o.release ?? 'checkout', runs: () => this.lease.held, log: (l) => this.log(l) });
  }

  // ------------------------------------------------------------ the hub's life
  /** This hub holds the port: once the one before it has let go, its connections are this one's, read from the database again. */
  serve(): void {
    this.serving = true;
    // A rollback can come while the connections are still closing: they are opened again once they are closed.
    void this.closing.then(() => { if (this.serving && !this.minute) this.open(); });
  }

  private open(): void {
    this.load();
    this.minute = setInterval(() => this.everyMinute(), MINUTE);
    this.minute.unref?.();
    this.lease.take(() => { this.load(); for (const c of this.connections.values()) this.begin(c); }, () => this.lost());
  }

  /** The lease could not be renewed, or another hub has it: nothing is read until it is this one's again, and each says so. */
  private lost(): void {
    this.log('this hub no longer runs the connections: it could not write to its database, or another hub took them');
    for (const c of this.connections.values()) { void c.stop(); if (c.row.enabled) c.hold('Not read now: this hub could not write to its disk, or another hub runs it. It goes on by itself.'); }
  }

  /** Another hub has the port: everything is closed, then the lease given back. `fatal`: this one is going down by an error. */
  standby(fatal = false): Promise<void> { this.serving = false; return (this.closing = this.closing.then(() => this.shut(fatal))); }

  /** Once the connections that were closing are closed. */
  closed(): Promise<void> { return this.closing; }

  private async shut(fatal: boolean): Promise<void> {
    if (!this.minute) return;
    clearInterval(this.minute);
    if (this.telling) clearTimeout(this.telling);
    this.minute = this.telling = null;
    const removals = Promise.allSettled([...this.leaving.values()].map((l) => l.gone));
    await Promise.all([...[...this.connections.values()].map((c) => c.stop()), within(removals, 3000)]);
    // A provider that takes its time to end an access does not keep the row for the next hub to find.
    for (const l of this.leaving.values()) l.hurry();
    await within(removals, 2000);
    // A hub that is stopping closes its store after a second, whoever is still closing: the lease then runs out by itself.
    // Whatever was starting when the hub went down may be why: that start stays on record.
    if (!fatal) this.starts.closed(this.connections.keys());
    // Whatever else could not be written: a lease that is not given back is renewed for as long as this hub lives.
    try { this.lease.release(); } catch (e) { this.log(`closing: ${errorName(e)}`); }
  }

  private begin(c: Connection): void {
    if (c.row.enabled && !this.starts.begin(c.id)) c.hold('Fleet went down twice while this was starting, so it no longer starts by itself. «Try now» tries again.');
    else c.start();
  }

  /** The rows as they are in the database: a newer hub may have changed them before this one got the port back. */
  private load(): void {
    const { store } = this;
    if (!store) return;
    for (const p of this.plugins.values()) if (!p.manifest.multiple && !store.get(p.manifest.id)) {
      // Lysica's own board: what is written there is hers already.
      store.put({ id: p.manifest.id, plugin: p.manifest.id, title: p.manifest.title, enabled: true, words: p.manifest.place === 'board' ? 'lysica' : 'kept', config: {}, secrets: [], createdAt: this.now().toISOString() });
    }
    const rows = store.connections();
    for (const id of [...this.connections.keys()]) if (!rows.some((r) => r.id === id)) this.connections.delete(id);
    for (const row of rows) {
      const plugin = this.plugins.get(row.plugin);
      const known = this.connections.get(row.id);
      if (known) { known.row = row; continue; }
      if (!plugin) continue;
      const c = new Connection(plugin, row, this.around(row));
      this.connections.set(row.id, c);
      c.wait();
    }
    for (const id of this.plugins.keys()) this.mark(id);
  }

  private around(row: Row): Surroundings {
    return {
      store: this.store!, zone: () => this.zone, now: () => this.now(), changed: () => inHub(() => this.mark(row.plugin)), read: (r, who) => this.o.read(r, who),
      // Telling it may fail (it is an event in the database), and then it is in that state all the same.
      health: (h) => { try { inHub(() => this.o.health?.(row.plugin, row.id, h)); } catch (e) { this.log(`${row.plugin} ${row.id}: ${h}, and it could not be told: ${errorName(e)}`); } },
      log: (l) => this.log(`${row.plugin} ${row.id}: ${l}`), upstream: this.o.upstream, stagger: this.o.stagger ?? (() => Math.random() * 3000), listenMs: this.o.listenMs,
    };
  }

  private everyMinute(): void {
    for (const c of this.connections.values()) c.tick();
    for (const id of this.plugins.keys()) this.mark(id);
  }

  private now(): Date { return this.o.now?.() ?? new Date(); }
  private log(line: string): void { (this.o.log ?? ((l) => console.log(`[fleet-hub] plugins: ${l}`)))(line); }

  // ------------------------------------------------------------ what the page sees
  /** The owner's time zone, as their page last said; until it did, UTC. */
  get zone(): string { return this.settings.get('zone') ?? 'UTC'; }

  setZone(zone: string): void {
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { throw new HttpError(400, 'no such time zone'); }
    if (zone === this.zone) return;
    this.settings.set('zone', zone);
    for (const id of this.plugins.keys()) this.mark(id);
  }

  state(): PluginState[] {
    const ids = new Set([...this.plugins.keys(), ...(this.store?.connections().map((r) => r.plugin) ?? [])]);
    return [...ids].map((id) => this.one(id));
  }

  private one(id: string): PluginState {
    const p = this.plugins.get(id);
    if (!p) {
      // A connection another release made: all there is to do with it is remove it.
      const rows = this.store?.connections().filter((r) => r.plugin === id) ?? [];
      return { id, info: null, cards: [], instances: rows.map((r) => ({ id: r.id, title: r.title, ...placeOf(r), enabled: false, words: r.words, health: 'off', detail: 'This release of Fleet does not have this plugin. Removing it here does not end its access at the provider.', at: null, nextAt: null, config: {}, secrets: r.secrets })) };
    }
    return { id, info: infoOf(p, this.store === null), instances: this.of(id).map((c) => c.info()), cards: this.cards.get(id) ?? this.draw(id) };
  }

  private of(plugin: string): Connection[] { return [...this.connections.values()].filter((c) => c.plugin.manifest.id === plugin).sort((a, b) => a.row.createdAt.localeCompare(b.row.createdAt) || a.id.localeCompare(b.id)); }

  /**
   * The owner's accounts here, for the list over all of them (connections/): as the rows are, so that one no release here can
   * run, and every one before this hub runs them, is listed too. Not a plugin that is always there: nobody connected that.
   */
  accounts(): Kept {
    if (!this.store) return { accounts: [], left: 'vault-closed' };
    const rows = this.store.connections().filter((r) => this.plugins.get(r.plugin)?.manifest.multiple !== false && !this.leaving.has(r.id));
    return { accounts: rows.map((r) => accountOf(r, this.plugins.get(r.plugin), this.connections.get(r.id))) };
  }

  /** The domain a connection's row has now. */
  domainOf(id: string): string | undefined { return this.store?.get(id)?.domain; }

  /** This plugin changed: drawn and told soon, together with whatever else changes meanwhile. */
  private mark(id: string): void {
    this.dirty.add(id);
    if (this.telling || !this.minute) return;
    this.telling = setTimeout(() => { this.telling = null; this.tellAll(); }, this.o.tellMs ?? TELL_MS);
    this.telling.unref?.();
  }

  /** The owner did it and watches for it: told at once, with whatever else was waiting. */
  private tellNow(id: string): void {
    if (!this.minute) return;
    if (this.telling) clearTimeout(this.telling);
    this.telling = null;
    this.dirty.add(id);
    this.tellAll();
  }

  private tellAll(): void {
    const ids = [...this.dirty];
    this.dirty.clear();
    for (const id of ids) {
      if (this.plugins.has(id)) this.draw(id);
      const plugin = this.one(id);
      const now = JSON.stringify(plugin);
      if (this.told.get(id) === now) continue;
      this.told.set(id, now);
      this.o.tell({ t: 'plugin', plugin });
    }
  }

  private draw(id: string): PluginCard[] {
    const cards = cardsOf(this.plugins.get(id)!, this.of(id), { now: this.now(), zone: this.zone, log: (l) => this.log(`${id}: ${l}`) });
    this.cards.set(id, cards);
    return cards;
  }

  // ------------------------------------------------------------ connections (the owner's)
  async create(pluginId: string, o: { title?: unknown; values?: unknown; place?: Place }): Promise<string> {
    const p = this.mustPlugin(pluginId);
    const store = this.mustStore();
    this.mustRun();
    if (!p.manifest.multiple) throw new HttpError(409, `${p.manifest.title} is always there`);
    if (this.connections.size >= MAX_CONNECTIONS) throw new HttpError(409, `${MAX_CONNECTIONS} connections is the most there can be`);
    const title = titleOf(o.title) ?? p.manifest.title;
    const form = formOf(p, o.values, undefined);
    const row = placed<Row>({ id: newId(), plugin: pluginId, title, enabled: true, words: 'kept', config: form.config, secrets: Object.keys(form.secrets), createdAt: this.now().toISOString() }, o.place ?? {});
    try { for (const [name, value] of Object.entries(form.secrets)) keepSecret(store, row, p, name, value); store.put(row); } catch (e) { store.remove(row.id); throw e; }
    const c = new Connection(p, row, this.around(row));
    this.connections.set(row.id, c);
    this.begin(c);
    this.tellNow(pluginId);
    return row.id;
  }

  /** Which of its name, its domain and what it is for are different now, by name. */
  async update(id: string, o: { title?: unknown; enabled?: unknown; words?: unknown; values?: unknown; place?: Place }): Promise<string[]> {
    const c = this.mustConnection(id);
    const store = this.mustStore();
    this.mustRun();
    const row = placed<Row>(c.row, o.place ?? {});
    // A form comes back whole: the name it has already is not asked about again.
    if (o.title !== undefined && o.title !== row.title) row.title = titleOf(o.title) ?? row.title;
    if (o.words !== undefined) { if (!['kept', 'summary', 'lysica'].includes(String(o.words))) throw new HttpError(400, 'words is kept, summary or lysica'); row.words = o.words as WordsGrant; }
    if (o.enabled !== undefined) row.enabled = o.enabled === true;
    if (o.values !== undefined) {
      const form = formOf(c.plugin, o.values, row);
      row.config = form.config;
      for (const [name, value] of Object.entries(form.secrets)) keepSecret(store, row, c.plugin, name, value);
      row.secrets = [...new Set([...row.secrets, ...Object.keys(form.secrets)])];
    }
    const restart = row.enabled !== c.row.enabled || o.values !== undefined, changed = changedIn(c.row, row, ['title', 'domain', 'purpose']);
    store.put(row);
    c.row = row;
    this.tellNow(row.plugin);
    if (restart) { await this.restart(c); this.tellNow(row.plugin); }
    return changed;
  }

  async remove(id: string): Promise<void> {
    const store = this.mustStore();
    const c = this.connections.get(id);
    const row = c?.row ?? store.get(id);
    // Asked a second time, while it is on its way out: what it needs to give its access back stays until it has.
    if (!row || (!c && this.plugins.has(row.plugin))) throw new HttpError(404, 'no such connection');
    if (c && !c.plugin.manifest.multiple) throw new HttpError(409, `${c.plugin.manifest.title} is always there: it can be switched off`);
    // While another hub still runs it, it would write again what is deleted here.
    this.mustRun();
    if (c) {
      // Out of everyone's reach: a press that starts it again would leave it running with no row to stop it by. And off first,
      // for the hub that comes after this one if it stops before it is done, and so a write that fails leaves it as it was.
      const off = { ...row, enabled: false };
      store.put(off);
      c.row = off;
      this.connections.delete(id);
      // Not a word of it any longer, also to whoever asks before the next telling.
      this.cards.delete(row.plugin);
      this.tellNow(row.plugin);
      let hurry = () => {};
      const gone = this.giveBack(c, (end) => { hurry = end; });
      this.leaving.set(id, { gone, hurry: () => hurry() });
      try { await gone; } finally { this.leaving.delete(id); }
    }
    // What could not be deleted is listed again, off, to be removed once more.
    try { store.remove(id); } catch (e) { this.load(); throw e; }
    if (c) c.gone = true;
    this.tellNow(row.plugin);
  }

  /** Closes it, and gives back what the provider holds: best effort, with everything it needs still there. */
  private async giveBack(c: Connection, under: (end: () => void) => void): Promise<void> {
    await c.stop();
    if (!c.plugin.removed) return;
    try {
      const call = c.outside(30_000);
      under(call.end);
      try { await call.within(() => c.plugin.removed!(call.ctx)); } finally { call.end(); }
    } catch (e) { this.log(`${c.row.plugin} ${c.id}: giving back its access: ${errorName(e)}`); }
  }

  /** «Try now», «Reconnect». */
  async again(id: string): Promise<void> { await this.restart(this.mustConnection(id)); }

  /** At the owner's word. */
  private async restart(c: Connection): Promise<void> {
    // A login's answer from the provider may come long after this hub gave the port away.
    this.mustRun();
    if (this.connections.get(c.id) !== c) throw new HttpError(404, 'no such connection');
    this.starts.forgive(c.id);
    await c.again();
  }

  // ------------------------------------------------------------ a login on the provider's page
  /** Where to send the owner, or null when this connection, as it is set up, logs in no such way. */
  connect(id: string, page: string): string | null {
    this.mustRun();
    const c = this.mustConnection(id);
    const { oauth } = c.plugin;
    if (!oauth) return null;
    const call = this.safely(() => c.outside(LOGIN_MS));
    try {
      return this.logins.begin(id, `${page}/oauth`, (o) => {
        const url = this.safely(() => call.run(() => oauth.start(call.ctx, o)));
        if (url !== null && URL.parse(url)?.protocol !== 'https:') throw new HttpError(502, 'the login page has no safe address');
        return url;
      });
    } finally { call.end(); }
  }

  async finish(state: string, code: string): Promise<string> {
    this.mustRun();
    const login = this.logins.take(state);
    if (!login) throw new HttpError(409, 'that login is no longer waiting: start it again from the connection');
    const c = this.mustConnection(login.instance);
    const call = this.safely(() => c.outside(LOGIN_MS));
    try { await call.within(() => c.plugin.oauth!.exchange(call.ctx, { code, redirectUri: login.redirectUri, verifier: login.verifier })); } catch (e) {
      // Removed while the provider answered: nothing that login gave was kept.
      throw this.connections.get(c.id) === c ? this.refused(e, c) : new HttpError(404, 'no such connection');
    } finally { call.end(); }
    await this.restart(c);
    return c.id;
  }

  // ------------------------------------------------------------ the owner's buttons and Lysica's tools
  async act(pluginId: string, t: ActionTarget): Promise<Acted> {
    const p = this.mustPlugin(pluginId);
    this.mustRun();
    const card = (this.cards.get(pluginId) ?? []).find((c) => c.id === t.card && (c.instance ?? null) === t.instance);
    const item = t.item === null ? null : card?.blocks.flatMap((b) => (b.type === 'list' ? b.items : [])).find((i) => i.id === t.item);
    const offered = t.item === null ? card?.actions : item?.actions;
    const action = offered?.find((a) => a.id === t.action && !a.href);
    const def = p.actions && Object.hasOwn(p.actions, t.action) ? p.actions[t.action] : undefined;
    if (!card || !action) throw new HttpError(409, 'that is no longer there: it changed meanwhile');
    if (!def) throw new HttpError(501, 'this plugin draws that button and has nothing behind it');
    const c = this.mustConnection(item?.instance ?? card.instance ?? (p.manifest.multiple ? '' : pluginId));
    if (c.plugin !== p || !c.usable) throw new HttpError(409, `«${c.row.title}» cannot do that now`);
    const call = c.asked('human', CALL_MS);
    try {
      const at = t.at && !Number.isNaN(Date.parse(t.at)) ? new Date(t.at) : null;
      const { message, undo } = (await call.within(() => def.run(call.ctx, { card: t.card, item: t.item, at }))) ?? {};
      return { ...(message ? { message: plain(message, 200) } : {}), ...(undo ? { undo: this.undoable(c, undo) } : {}) };
    } catch (e) { throw this.refused(e, c); } finally { call.end(); this.tellNow(pluginId); }
  }

  private undoable(c: Connection, undo: NonNullable<ActionResult['undo']>): string {
    const now = this.now().getTime(), name = newId();
    for (const [k, u] of this.undos) if (u.until < now) this.undos.delete(k);
    this.undos.set(name, { c, undo, until: now + UNDO_MS });
    return name;
  }

  /** Takes back what the owner just did, once. `about` hears whose it is before it runs: one that fails may have done its work. */
  async undo(name: string, about: (of: { plugin: string; connection: string }) => void = () => {}): Promise<void> {
    this.mustRun();
    const u = this.undos.get(name);
    this.undos.delete(name);
    const { c } = u ?? {};
    if (!u || !c || u.until < this.now().getTime() || this.connections.get(c.id) !== c || !c.usable) throw new HttpError(409, 'it is too late to undo that');
    about({ plugin: c.row.plugin, connection: c.id });
    const call = c.asked('human', CALL_MS);
    try { await call.within(() => u.undo(call.ctx)); } catch (e) { throw this.refused(e, c); } finally { call.end(); this.tellNow(c.row.plugin); }
  }

  /** What Lysica can call now: the tools of plugins with a connection that runs. */
  tools(): PluginTool[] {
    // Waiting for the hub before it is not «there are none»: she keeps what she has.
    if (this.store) this.mustRun();
    return [...this.plugins.values()].filter((p) => this.of(p.manifest.id).some((c) => c.usable)).flatMap((p) => Object.entries(p.tools ?? {}).map(([name, t]) => ({
      name: `${p.manifest.id.replaceAll('-', '_')}_${name}`, description: t.description, inputSchema: schemaOf(p, t), timeoutMs: CALL_MS + 10_000,
    })));
  }

  /** The tool by the name she calls it, and whether calling it writes. */
  tool(name: string): { plugin: AnyPlugin; def: ToolDef<unknown, unknown>; effect: 'read' | 'write' } {
    for (const p of this.plugins.values()) {
      const prefix = `${p.manifest.id.replaceAll('-', '_')}_`;
      const own = name.startsWith(prefix) ? name.slice(prefix.length) : '';
      if (own && p.tools && Object.hasOwn(p.tools, own)) return { plugin: p, def: p.tools[own], effect: p.tools[own].effect };
    }
    throw new HttpError(404, 'no such tool');
  }

  async callTool(name: string, given: Record<string, unknown>, actor: Actor): Promise<string> {
    const { plugin, def } = this.tool(name);
    this.mustRun();
    const { connection, ...rest } = given;
    let asked = this.of(plugin.manifest.id).filter((c) => c.usable);
    if (plugin.manifest.multiple && connection !== undefined) asked = asked.filter((c) => c.id === connection || c.row.title === connection);
    if (!asked.length) throw new HttpError(409, connection === undefined ? `nothing is connected in ${plugin.manifest.title}` : 'no running connection has that name');
    const input = def.input.safeParse(plugin.manifest.multiple ? rest : given);
    if (!input.success) throw new HttpError(400, `that input does not fit: ${input.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'it'}: ${i.message}`).join('; ')}`);
    const left = connection === undefined ? missingOf(this.of(plugin.manifest.id)) : [];
    const calls = asked.map((c) => c.asked(actor, CALL_MS));
    try {
      const result = await calls[0].within(() => def.run(calls.map((c) => c.ctx), input.data as Record<string, unknown>, { missing: left }));
      return answerText(name, result, asked.map((c) => ({ id: c.id, title: c.row.title, health: c.health, at: c.at, words: c.row.words })), this.now(), left);
    } catch (e) { throw this.refused(e, asked[0]); } finally { for (const c of calls) c.end(); }
  }

  // ------------------------------------------------------------ small checks
  /** An error as an answer: the plugin's own words when the kit says they are, and otherwise that it did not work. */
  private refused(e: unknown, c: Connection): HttpError {
    if (e instanceof HttpError) return e;
    this.log(`${c.plugin.manifest.id} ${c.id}: ${errorName(e)}`);
    const v = verdictOf(e, { hadData: true, failures: 1 });
    return new HttpError(502, v.health === 'stale' && v.detail === 'It could not be read' ? 'That did not work. The hub\'s log names the error' : v.detail);
  }

  private safely<T>(fn: () => T): T { try { return fn(); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(409, verdictOf(e, { hadData: true, failures: 1 }).detail); } }

  private mustPlugin(id: string): AnyPlugin { const p = this.plugins.get(id); if (!p) throw new HttpError(404, 'no such plugin'); return p; }
  private mustConnection(id: string): Connection { this.mustStore(); const c = this.connections.get(id); if (!c) throw new HttpError(404, 'no such connection'); return c; }
  private mustStore(): PluginStore { if (!this.store) throw new HttpError(503, 'the vault is not open, and a connection keeps its keys there: the Vault page says why'); return this.store; }
  /** Nothing is started, changed or read for anyone before this hub runs the connections, nor once it gives the port away
   *  (`minute`: it is open, and not closing from an earlier turn). That says nothing of what was asked: the hub that runs them
   *  answers it itself, and of an undo that it is too late, for its name is known only here (`undos`). */
  mustRun(): void { this.mustStore(); if (!this.serving || !this.minute || !this.lease.held) throw new HttpError(503, 'the hub is taking over: try again in a few seconds'); }
}
