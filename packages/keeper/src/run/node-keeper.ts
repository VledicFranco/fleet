// A node's keeper (ADR-006). It runs the node daemon from a release and restarts it when it dies. When the hub asks the
// daemon to update, the daemon has the keeper build the release, waits until its sessions are quiet, saves them and
// exits. The keeper then starts the new release and watches it: it must reach the hub, stay up for the watch, and
// have every session it resumed running. Otherwise the keeper stops it and starts the previous release again, which
// resumes the same sessions and is told why (rolled-back).
import { NODE_EXIT_HELD, NODE_EXIT_REFUSED, type FromKeeper, type ToKeeper } from '@fleet/protocol';
import type { Releases, StateFile } from '../releases/index.ts';
import { afterCrashLoop, crashLoop, label, restartDelay, startAgainAfterRefusal, startChain } from '../rules.ts';
import { Child, describeExit, type ChildExit } from './child.ts';

export interface NodeKeeperConfig {
  /** How long a new release must stay healthy after reaching the hub before it is committed. */
  watchMs: number;
  env: NodeJS.ProcessEnv;
  log(line: string): void;
  /** The node refused its configuration (exit code 2), or its data dir stayed held for a minute (3): the keeper stops. */
  fatal(code: number): void;
  /** How soon after a yes to `switch` the daemon must exit for its exit to be the switch (default SWITCH_EXIT_MS). */
  switchExitMs?: number;
  /** For how long after its first exit code 3 a node is started again (default: startAgainAfterRefusal's). */
  refusedRetryMs?: number;
}

/** How long a new release may take to start and reach the hub. */
const UP_MS = 60_000;
/** After the watch, how long a release that is not healthy yet is asked again (a hub handing over unlinks it a moment). */
const SETTLE_MS = 10_000;
/**
 * A daemon told yes stops within ~25 s (its sessions, then a watchdog). An exit later than this is not the switch: the
 * daemon gave up waiting for the yes (it came late) and ran on, so it crashed, and is restarted as it was.
 */
const SWITCH_EXIT_MS = 60_000;
/** How long after exit code 3 (its data dir held by a node still stopping) a node is started again. */
const REFUSED_DELAY_MS = 2_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class NodeKeeper {
  /** The daemon that runs for good (null while a new release is in its canary). */
  private child: Child | null = null;
  private readonly children = new Set<Child>();
  /** The release the running daemon said it is exiting to start. */
  private switching: { release: string; at: number } | null = null;
  /** When the node first exited 3 (its data dir held by a node still stopping) since it was last up. */
  private refusedSince: number | null = null;
  private stopping = false;
  private exits: number[] = [];
  /** Told to the daemon that runs once it says `up` (rolled-back), however long it takes to come up. */
  private notice: FromKeeper | null = null;

  constructor(private readonly cfg: NodeKeeperConfig, private readonly releases: Releases, private readonly state: StateFile) {}

  start(): void {
    const st = this.state.load();
    const release = startChain(st.current, st.previous).find((r) => r === null || this.releases.ready(r)) ?? null;
    if (release !== st.current) this.cfg.log(`release ${label(st.current)} is not on this computer; running ${label(release)}`);
    this.spawn(release, true);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.releases.stop();
    await Promise.all([...this.children].map((c) => c.stop()));
  }

  /** A second signal: the node is told twice (it then kills its sessions at once), and killed if it still runs. */
  async kill(): Promise<void> {
    this.stopping = true;
    this.releases.stop();
    await Promise.all([...this.children].map((c) => c.kill()));
  }

  /** Starts the daemon from `release`; `settled` makes it the one that runs (not a canary). Never once stopping. */
  private spawn(release: string | null, settled: boolean): Child {
    if (this.stopping) throw new Error('the keeper is stopping');
    // A canary knows it is on trial: until it is committed it keeps the saved state the release before needs.
    const c = new Child('node', release, this.releases.root(release), settled ? this.cfg.env : { ...this.cfg.env, FLEET_KEEPER_CANARY: '1' }, this.cfg.log);
    this.children.add(c);
    if (settled) this.child = c;
    c.onMessage((m) => this.onMessage(c, m));
    void c.exited.then((e) => { this.children.delete(c); this.onExit(c, e); });
    this.cfg.log(`started ${c.name}`);
    return c;
  }

  private onMessage(c: Child, m: ToKeeper): void {
    if (m.t === 'prepare') {
      this.releases.prepare(m.release).then(
        () => c.send({ t: 'prepared', id: m.id, ok: true }),
        (e) => c.send({ t: 'prepared', id: m.id, ok: false, error: msg(e) }),
      );
    } else if (m.t === 'switch') {
      // The daemon stops only on yes: one that exited unasked would be restarted as it was, or taken for a failed canary.
      const answer = (a: { ok: boolean; retry?: boolean; error?: string }) => c.send({ t: 'switched', id: m.id, ...a });
      if (this.stopping) answer({ ok: false, error: 'the keeper is stopping' });
      else if (c !== this.child) answer({ ok: false, retry: true, error: `the keeper is still watching ${label(c.release)} (its canary)` });
      else if (!this.releases.ready(m.release)) answer({ ok: false, error: `release ${label(m.release)} is not built here any more (cleaned up); release it again` });
      else { this.switching = { release: m.release, at: Date.now() }; answer({ ok: true }); }
    } else if (m.t === 'up' && c === this.child) {
      this.refusedSince = null;
      if (this.notice) c.send(this.notice);
      this.notice = null;
    }
  }

  private onExit(c: Child, e: ChildExit): void {
    if (this.stopping || c !== this.child) return; // a canary's exit is its watch's to handle
    this.child = null;
    const target = this.switching && Date.now() - this.switching.at < (this.cfg.switchExitMs ?? SWITCH_EXIT_MS) ? this.switching.release : null;
    this.switching = null;
    // After `switch`, whatever the exit (its stop watchdog exits 1, a signal): the sessions are saved; start the release.
    if (target) { void this.canary(c.release, target); return; }
    if (e.code === NODE_EXIT_REFUSED) { this.cfg.log(`${c.name} refused its configuration (exit code ${e.code}); not restarting it`); this.cfg.fatal(e.code); return; }
    if (e.code === NODE_EXIT_HELD) {
      this.refusedSince ??= Date.now();
      if (!startAgainAfterRefusal(this.refusedSince, Date.now(), this.cfg.refusedRetryMs)) {
        this.cfg.log(`${c.name} found its data dir held by a node a stopped keeper left, for a minute; not restarting it`);
        this.cfg.fatal(NODE_EXIT_HELD);
        return;
      }
      // Not a crash (the crash loop would take the release back): the node a keeper killed hard left is still stopping.
      this.cfg.log(`${c.name} found its data dir held by a node a stopped keeper left (exit code ${e.code}, it is stopping); trying again`);
      void sleep(REFUSED_DELAY_MS).then(() => { if (!this.stopping && !this.child) this.spawn(c.release, true); });
      return;
    }
    this.cfg.log(`${c.name} exited (${describeExit(e)}); restarting it`);
    this.exits.push(Date.now());
    void this.restart(c.release);
  }

  private async restart(release: string | null): Promise<void> {
    const st = this.state.load();
    if (release !== null && release === st.current && crashLoop(this.exits, Date.now())) {
      const back = afterCrashLoop(st.previous, (r) => this.releases.ready(r));
      this.cfg.log(`release ${label(release)} keeps dying: going back to ${label(back.run)}`);
      this.state.save(back.save);
      release = back.run;
      this.exits = [];
    }
    const recent = this.exits.filter((t) => Date.now() - t < 120_000).length;
    await sleep(restartDelay(recent));
    if (!this.stopping && !this.child) this.spawn(release, true);
  }

  /** The canary: start `to`, watch it, then commit it or go back to `from`. */
  private async canary(from: string | null, to: string): Promise<void> {
    this.cfg.log(`switching to release ${label(to)} (from ${label(from)})`);
    const next = this.spawn(to, false);
    const verdict = await this.watch(next);
    if (this.stopping) return;
    if (verdict.ok) {
      this.state.save({ current: to, previous: from });
      this.child = next;
      next.send({ t: 'committed', release: to, previous: from });
      this.cfg.log(`release ${label(to)} committed (${verdict.reason})`);
      this.releases.gc(this.state.inUse()).catch((e) => this.cfg.log(`release cleanup failed: ${msg(e)}`));
      return;
    }
    this.cfg.log(`release ${label(to)} failed its canary: ${verdict.reason}; going back to ${label(from)}`);
    await next.stop();
    if (this.stopping) return;
    this.notice = { t: 'rolled-back', release: to, reason: verdict.reason };
    this.spawn(from, true);
  }

  private async watch(next: Child): Promise<{ ok: boolean; reason: string }> {
    try { await next.waitFor('up', UP_MS); } catch (e) { return { ok: false, reason: msg(e) }; }
    const died = next.exited.then((e) => ({ ok: false, reason: `it exited (${describeExit(e)}) during the watch` }));
    const waited = sleep(this.cfg.watchMs).then(async () => {
      const t0 = Date.now();
      for (;;) {
        if (!next.alive) return died;
        const h = await next.health();
        if (h.ok || Date.now() - t0 >= SETTLE_MS) return { ok: h.ok, reason: h.detail };
        await sleep(500);
      }
    });
    return Promise.race([died, waited]);
  }
}
