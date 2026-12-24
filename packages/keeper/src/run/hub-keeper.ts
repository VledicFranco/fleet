// The hub's keeper (ADR-006). It owns the public port and hands every accepted connection, unread, to the active hub,
// which it runs from a release. A release request from that hub builds the release and starts it beside the active
// hub. The keeper probes it and routes the port to it; the old hub goes to standby and hands its peers over. Then the
// keeper watches the new hub: if it dies or loses a node during the watch, the old hub takes the port back. Only after
// the watch is the release committed and the old hub stopped. A hub that dies outside a release is restarted; one that
// keeps dying goes back to the release before it. One that refuses its configuration (ADR-021) is no broken release: the
// same one is started again until it takes it.
import http from 'node:http';
import net from 'node:net';
import { HUB_EXIT_REFUSED, type Actor, type FromKeeper, type ToKeeper } from '@fleet/protocol';
import type { Releases, StateFile } from '../releases/index.ts';
import { afterCrashLoop, crashLoop, hubVerdict, label, restartDelay, startChain } from '../rules.ts';
import { ANSWER_MS, Child, describeExit } from './child.ts';
import { Teller } from './teller.ts';

export interface HubKeeperConfig {
  host: string;
  port: number;
  /** How long a new hub must stay healthy, with the port routed to it, before its release is committed. */
  watchMs: number;
  /** The supervisor may release only this branch's current tip. */
  releaseBranch: string;
  env: NodeJS.ProcessEnv;
  log(line: string): void;
  /** After the watch, how long nodes may still take to reach the new hub (the old one finishes their RPCs first). */
  reconnectMs?: number;
  /** The same for a node restarting into its own release: its start (up to 60 s), maybe a rollback and its start again. */
  restartingMs?: number;
  /** How long a hub whose release is rolled back stands by before it is stopped. */
  letGoMs?: number;
  /** How long a hub may take to say it is ready, and to answer the keeper (its private port, its health): more on a busy computer, for a test. */
  readyMs?: number;
  answerMs?: number;
  /** How long before a hub that died is started again, in place of `restartDelay` (a test of a crash loop). */
  restartMs?: number;
}

const READY_MS = 30_000;
const RECONNECT_MS = 10_000;
const RESTARTING_MS = 150_000;
/** Longer than a hub on standby keeps a silent connection open (its keep-alive timeout, 5 s, and Node's second more). */
const LET_GO_MS = 7000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The hub started and refused its configuration (HUB_EXIT_REFUSED): no release would do better. */
class ConfigRefused extends Error {}
type Answer = Omit<Extract<FromKeeper, { t: 'release.answer' }>, 't' | 'id'>;

export class HubKeeper {
  private server: net.Server | null = null;
  private active: Child | null = null;
  /** A new hub in its watch, and the hub it replaces: their exits are the canary's to handle, not crashes to restart. */
  private watching: Child | null = null;
  private replacing: Child | null = null;
  /** A new hub that failed its canary, serving only until the old release is back: never restarted if it dies. */
  private fallback: Child | null = null;
  private readonly children = new Set<Child>();
  private readonly teller = new Teller();
  private releasing = false;
  private stopping = false;
  private exits: number[] = [];

  constructor(private readonly cfg: HubKeeperConfig, private readonly releases: Releases, private readonly state: StateFile) {}

  async start(): Promise<void> {
    await this.listen();
    const st = this.state.load();
    for (const release of startChain(st.current, st.previous)) {
      if (this.stopping) return;
      if (release && !this.releases.ready(release)) { this.cfg.log(`release ${label(release)} is not on this computer; skipping it`); continue; }
      // Said again at each start of the keeper.
      const inPlace = () => { if (release !== st.current) this.gaveUp(st.current, release, 'fleet-keeper could not start it this time, and tries it again when it next starts itself', true); };
      try {
        const hub = await this.launch(release);
        if (release !== st.current) this.cfg.log(`running ${label(release)} because ${label(st.current)} would not start`);
        inPlace();
        this.activate(hub);
        return;
      } catch (e) {
        if (this.stopping) return;
        this.cfg.log(`hub ${label(release)} did not start: ${msg(e)}`);
        if (e instanceof ConfigRefused) { inPlace(); return this.restart(release); }
      }
    }
    throw new Error('no release of the hub would start');
  }

  /** The public port it listens on (the configured one, or the one the system chose for 0). */
  get port(): number {
    const a = this.server?.address();
    return typeof a === 'object' && a ? a.port : this.cfg.port;
  }

  /** Stops every hub it runs. */
  async stop(): Promise<void> {
    this.stopping = true;
    this.server?.close();
    this.releases.stop();
    await Promise.all([...this.children].map((c) => c.stop()));
  }

  /** A second signal: no more waiting. */
  async kill(): Promise<void> {
    this.stopping = true;
    this.releases.stop();
    await Promise.all([...this.children].map((c) => c.kill()));
  }

  private listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = net.createServer({ pauseOnConnect: true }, (socket) => this.route(socket));
      server.once('error', reject);
      server.listen(this.cfg.port, this.cfg.host, () => {
        server.off('error', reject);
        server.on('error', (e) => this.cfg.log(`public port error: ${e.message}`));
        this.server = server;
        this.cfg.log(`listening on http://${this.cfg.host}:${this.cfg.port}`);
        resolve();
      });
    });
  }

  /**
   * A connection on the public port goes to the active hub. If that is a new hub that just died in its watch, the hub
   * it replaced (still up, on standby until the rollback) serves it. With neither, it is closed and the client retries.
   * So it is when the hub given it ends before it took it (child.ts): the keeper hears of a death a moment after it.
   */
  private route(socket: net.Socket): void {
    socket.on('error', () => socket.destroy());
    const to = [this.active, this.replacing].find((c) => c?.reachable);
    if (!to?.send({ t: 'conn' }, socket)) socket.destroy();
  }

  /** Starts a hub from `release` and proves it serves: it says ready, and its private port answers the API and the page. */
  private async launch(release: string | null): Promise<Child> {
    // Once stop() has taken its list of hubs, a hub started now would outlive the keeper.
    if (this.stopping) throw new Error('the keeper is stopping');
    const child = new Child('hub', release, this.releases.root(release), this.cfg.env, this.cfg.log);
    this.children.add(child);
    child.onMessage((m) => this.onMessage(child, m));
    void child.exited.then((e) => { this.children.delete(child); this.onExit(child, e.code === 0 ? 'it stopped' : describeExit(e)); });
    try {
      const ready = await child.waitFor('ready', this.cfg.readyMs ?? READY_MS);
      await probe(ready.port, this.cfg.answerMs ?? ANSWER_MS);
      return child;
    } catch (e) {
      const exit = await child.stop(5000);
      throw exit.code === HUB_EXIT_REFUSED ? new ConfigRefused('it refuses its configuration; the hub\'s log says where the mistake is') : e;
    }
  }

  private activate(child: Child): void {
    this.active = child;
    child.send({ t: 'active' });
    this.teller.gotPort(child, this.state.load().current);
    this.cfg.log(`public port → ${child.name}`);
  }

  /** A committed release is given up: the next hub to get the port hears it, as a rollback like a canary's. */
  private gaveUp(release: string | null, to: string | null, reason: string, atStart = false): void {
    this.teller.step(null, 'rolled-back', { release, reason, to, atStart });
  }

  private onExit(child: Child, why: string): void {
    if (child === this.fallback) {
      this.cfg.log(`${child.name} exited (${why}) while it stood in for the release being started again`);
      if (this.active === child) this.active = null;
      return;
    }
    if (this.stopping || child !== this.active || child === this.watching || child === this.replacing) return;
    this.cfg.log(`${child.name} exited (${why}); restarting it`);
    this.active = null;
    this.exits.push(Date.now());
    void this.restart(child.release);
  }

  /** Starts `release` until it runs, or until a crash loop gives it up: then the one before. */
  private async restart(release: string | null): Promise<void> {
    for (let failures = 1; !this.stopping; failures++) {
      const st = this.state.load();
      if (release !== null && release === st.current && crashLoop(this.exits, Date.now())) {
        const back = afterCrashLoop(st.previous, (r) => this.releases.ready(r));
        this.cfg.log(`release ${label(release)} keeps dying: going back to ${label(back.run)}`);
        this.state.save(back.save);
        this.gaveUp(release, back.run, 'it kept dying after it went live');
        release = back.run;
        this.exits = [];
      }
      await sleep(this.cfg.restartMs ?? restartDelay(failures));
      if (this.stopping) return;
      try {
        const hub = await this.launch(release);
        this.activate(hub);
        return;
      } catch (e) {
        this.cfg.log(`hub ${label(release)} did not start: ${msg(e)}`);
        if (!(e instanceof ConfigRefused)) this.exits.push(Date.now());
      }
    }
  }

  private onMessage(child: Child, m: ToKeeper): void {
    if (m.t === 'release') void this.onRelease(child, m.id, m.ref, m.actor);
  }

  private async onRelease(from: Child, id: number, ref: string, actor: Actor): Promise<void> {
    const answer = (a: Answer) => from.send({ t: 'release.answer', id, ...a });
    if (from !== this.active) return void answer({ ok: false, status: 409, error: 'this hub is no longer the active one' });
    if (this.releasing) return void answer({ ok: false, status: 409, error: 'a release is already under way' });
    this.releasing = true;
    try {
      let release: string;
      try { release = await this.releases.resolve(ref); } catch (e) { return void answer({ ok: false, status: 400, error: msg(e) }); }
      // The supervisor: only what the release branch says now, never an older commit (one from before a fix, or before
      // the owner's switch existed).
      if (actor !== 'human') {
        const tip = await this.releases.tip(this.cfg.releaseBranch);
        if (release !== tip) return void answer({ ok: false, status: 403, error: `the supervisor may release only the tip of ${this.cfg.releaseBranch} (${tip ? label(tip) : 'unknown: see the keeper\'s log'}), and ${label(release)} is not it` });
      }
      if (from !== this.active) return void answer({ ok: false, status: 409, error: 'this hub is no longer the active one' });
      if (release === from.release) {
        // Already running it: the hub moves the nodes still on another release.
        answer({ ok: true, release, current: true });
        from.send({ t: 'committed', release, previous: this.state.load().previous });
        return;
      }
      answer({ ok: true, release });
      this.cfg.log(`release ${label(release)} requested by the ${actor === 'human' ? 'owner' : actor} (${ref})`);
      await this.canary(release);
    } finally {
      this.releasing = false;
    }
  }

  private async canary(release: string): Promise<void> {
    const ran = this.active?.release ?? null;
    const tell = (kind: string, data: Record<string, unknown> = {}) => this.teller.step(this.active, kind, { release, ...data });
    /** `running`: the release that still does, for the hub that hears it may be another by then; with none up now, the one that did. */
    const failed = (stage: string, error: string) => tell('failed', { running: this.active ? this.active.release : ran, stage, error });
    tell('preparing');
    try { await this.releases.prepare(release); } catch (e) { failed('prepare', msg(e)); return; }
    if (this.stopping) return;
    tell('starting');
    let next: Child;
    try { next = await this.launch(release); } catch (e) { failed('start', msg(e)); this.cfg.log(`release ${label(release)} did not start: ${msg(e)}`); return; }
    const old = this.active;
    if (!old || this.stopping) {
      // The active hub died meanwhile (it is being restarted, and hears of this then) or the keeper is stopping: no switch now.
      this.cfg.log(`release ${label(release)} not switched to: no hub is active`);
      if (!this.stopping) failed('start', 'the running hub died meanwhile; nothing was switched');
      await next.stop();
      return;
    }
    // Not yet the hub being replaced: if it dies during this check, that is a crash, restarted as any other.
    const before = await old.health(this.cfg.answerMs);
    if (!before.ok || this.active !== old || this.stopping) {
      // Without the old hub's nodes the canary could not tell whether any came back: no switch.
      failed('start', `the running hub did not answer its health check (${before.detail || 'it was replaced meanwhile'}); nothing was switched`);
      await next.stop();
      return;
    }
    this.replacing = old;
    try {
      // The switch: new connections reach the new hub; the old one hands its peers over and stays as the fallback.
      this.watching = next;
      this.activate(next);
      old.send({ t: 'standby' });
      tell('switched', { from: old.release });
      // Read during the watch, sent once it is committed. Whatever goes wrong with it (git that cannot even be started),
      // the commit goes out: without it no computer is updated and the old hub never stops.
      const changes = this.releases.changes(old.release, release).catch(() => null);
      const verdict = await this.watch(next, before.nodes ?? [], before.restarting ?? []);
      this.watching = null;
      if (!verdict.ok) {
        this.cfg.log(`release ${label(release)} failed its canary: ${verdict.reason}; going back to ${label(old.release)}`);
        // From here the old hub is the active one again: if it dies, that is a crash to restart, not the canary's.
        this.replacing = null;
        if (old.alive) {
          if (next.alive) next.send({ t: 'standby' });
          this.activate(old);
        } else {
          // The old hub is gone too: the new one, if still up, keeps the port until the old release is back.
          this.cfg.log(`${old.name} is gone as well; starting ${label(old.release)} again${next.alive ? ` while ${next.name} serves` : ''}`);
          if (next.alive) this.fallback = next;
          else this.active = null;
          try { await this.restart(old.release); } finally { this.fallback = null; }
          if (next.alive) next.send({ t: 'standby' });
        }
        // Not the old release if that kept dying too: then the one before it runs.
        tell('rolled-back', { reason: verdict.reason, to: this.active ? this.active.release : old.release });
        // Not waited for: the release is over, and the fix for it may be asked for at once.
        this.letGo(next).catch((e) => this.cfg.log(`${next.name} could not be stopped: ${msg(e)}`));
        return;
      }
      this.state.save({ current: release, previous: old.release });
      const brought = (await changes) ?? undefined;
      // Not when it kept dying while git answered, and was given up.
      if (this.state.load().current === release) {
        this.teller.committed(this.active, { release, previous: old.release, changes: brought });
        this.cfg.log(`release ${label(release)} committed (${verdict.reason}); stopping ${old.name}`);
      }
      await old.stop();
    } finally {
      this.watching = null;
      this.replacing = null;
    }
    this.releases.gc(this.state.inUse()).catch((e) => this.cfg.log(`release cleanup failed: ${msg(e)}`));
  }

  /**
   * Stops a hub whose release was rolled back once it had its time on standby: stopped in the same breath, it would cut
   * the requests on their way to it. (A hub that a release replaced stood by through the whole watch.)
   */
  private async letGo(hub: Child): Promise<void> {
    await Promise.race([hub.exited, new Promise((r) => setTimeout(r, this.cfg.letGoMs ?? LET_GO_MS).unref())]);
    await hub.stop(10_000);
  }

  /**
   * The canary: the new hub stays up for the watch, then has every node the old one had (they get RECONNECT_MS more,
   * and RESTARTING_MS if each one missing said it is restarting into a release of its own).
   */
  private watch(next: Child, before: string[], restarting: string[]): Promise<{ ok: boolean; reason: string }> {
    const died = next.exited.then((e) => ({ ok: false, reason: `the new hub exited (${describeExit(e)})` }));
    // Not what keeps the keeper running: a hub that died has ended the watch before its time.
    const waited = new Promise((r) => setTimeout(r, this.cfg.watchMs).unref()).then(async () => {
      const t0 = Date.now();
      for (;;) {
        if (!next.alive) return died;
        const health = await next.health(this.cfg.answerMs);
        const verdict = hubVerdict(before, health, [...restarting, ...(health.restarting ?? [])]);
        const wait = verdict.slow ? this.cfg.restartingMs ?? RESTARTING_MS : this.cfg.reconnectMs ?? RECONNECT_MS;
        if (verdict.ok || !health.ok || Date.now() - t0 >= wait) return verdict;
        await sleep(500);
      }
    });
    return Promise.race([died, waited]);
  }
}

/** A hub that serves: without a credential the API answers 401, and `/` is the web page. */
async function probe(port: number, answerMs: number): Promise<void> {
  const get = (p: string) => new Promise<{ status: number; type: string }>((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, agent: false, timeout: answerMs }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? '') });
    });
    req.on('timeout', () => req.destroy(new Error(`GET ${p} timed out`)));
    req.on('error', reject);
  });
  const api = await get('/api/me');
  if (api.status !== 401) throw new Error(`GET /api/me answered ${api.status} (a hub answers 401 without a credential)`);
  const page = await get('/');
  if (page.status !== 200 || !page.type.includes('text/html')) throw new Error(`GET / answered ${page.status} ${page.type} (is the web UI built?)`);
}
