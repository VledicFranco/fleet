// What the hub runs, and the rollout of a release to the nodes (ADR-006). A release request goes to the hub's keeper (a
// port, null when no keeper runs this hub), which builds the release and canaries a new hub. The steps it reports
// become release.* events. Once the new hub's release is committed, it moves the nodes to it one at a time, in the order
// of rules/rollout.ts. It waits for each node's node.update.done (its keeper committed it) or node.update.failed (its
// keeper rolled it back, or it could not update), and stops at the first failure. The owner may release again while
// the nodes are moving; the supervisor may not. A hub replaced by a new one stops its rollout without a word, and picks
// it up again if the new hub is rolled back (nodes already moved are skipped).
import type { Actor, FleetEvent, FromKeeper, HubInfo, NewFleetEvent, NodeInfo, ReleaseChanges, Rollout, RpcResults, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { NODE_DRAIN_MS, nodeUpdateWaitMs, rolloutPlan } from '../rules/index.ts';
import type { ReleaseNews } from './news.ts';

/** The hub's keeper, as the release desk uses it. */
export interface KeeperPort {
  release(ref: string, actor: Actor): Promise<{ release: string; current: boolean }>;
}

export interface ReleaseHost {
  /** The id of the web UI build this hub serves (`@fleet/web`'s webBuildId), read each time; none in tests. */
  webBuild?(): string | null;
  /** What Lysica is to hear of each release. */
  news: Pick<ReleaseNews, 'live' | 'back' | 'failed' | 'behind' | 'changesOf'>;
  setting(key: string): string | null;
  setSetting(key: string, value: string): void;
  nodes(): NodeInfo[];
  sessions(): SessionInfo[];
  update(nodeId: string, release: string): Promise<RpcResults['node.update']>;
  /** The owner typed into a session within the hub's typing window. */
  ownerTyping(): boolean;
  event(e: Omit<NewFleetEvent, 'at'>): FleetEvent;
  /** An event of this kind with this `data.id` was recorded, or may have been: the log no longer goes back to `at`. */
  recorded(kind: string, id: string, at: string): boolean;
  changed(info: HubInfo): void;
  onEvent(fn: (e: FleetEvent) => void): () => void;
}

/** Once it is restarting, this long: start (60 s), the watch, a rollback and its start again, with room to spare. */
const NODE_RESTART_MS = 5 * 60_000;
/** The owner's switch: the supervisor may release (the release branch's tip only). Off unless the owner turned it on. */
export const SUPERVISOR_RELEASES = 'release.supervisor';
const short = (r: string | null) => (r ? r.slice(0, 12) : 'source');
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export class ReleaseDesk {
  keeper: KeeperPort | null = null;
  private rollout: Rollout | null = null;
  private releasing = false;
  private announced = false;
  /** Bumped when this hub is replaced: a rollout of an older generation stops. */
  private generation = 0;
  private readonly interrupts = new Set<() => void>();
  /** The release whose rollout a stand-by interrupted, to pick up again if this hub becomes the active one again. */
  private interrupted: string | null = null;
  /** This hub took the port a moment ago: until then its nodes may still be redialling it. */
  private backBy = 0;
  /** Nodes that said they are restarting into a release (their update), and when; cleared when they link again. */
  private readonly restartingAt = new Map<string, number>();
  /** The computer that said it restarts into the release this rollout moves it to; null until one did. */
  private restarted: string | null = null;

  constructor(private readonly host: ReleaseHost, readonly release: string | null, readonly branch: string) {
    host.onEvent((e) => {
      if (!e.nodeId) return;
      if (e.kind === 'node.update.restarting') this.restartingAt.set(e.nodeId, Date.now());
      else if (e.kind === 'node.connected') this.restartingAt.delete(e.nodeId);
    });
  }

  /** The nodes not linked now that said in the last NODE_RESTART_MS they are restarting: the keeper gives them longer. */
  restarting(): string[] {
    const online = new Set(this.host.nodes().filter((n) => n.online).map((n) => n.id));
    return [...this.restartingAt].filter(([id, at]) => Date.now() - at < NODE_RESTART_MS && !online.has(id)).map(([id]) => id);
  }

  info(): HubInfo {
    return { release: this.release, keeper: this.keeper !== null, releasing: this.releasing, branch: this.branch, supervisor: this.supervisorMay, rollout: this.rollout, web: this.host.webBuild?.() ?? null, changes: this.host.news.changesOf(this.release) };
  }

  get supervisorMay(): boolean { return this.host.setting(SUPERVISOR_RELEASES) === 'true'; }

  /** The owner's switch (the route is owner-only). */
  allowSupervisor(allow: boolean): HubInfo {
    this.host.setSetting(SUPERVISOR_RELEASES, String(allow));
    const info = this.info();
    this.host.changed(info);
    return info;
  }

  /** The release the rollout is moving this node to now: asked for it, building it, waiting for its turns, or restarting into it. */
  updating(nodeId: string): string | null {
    const r = this.rollout;
    return r?.state === 'running' && r.nodes.some((n) => n.nodeId === nodeId && n.state === 'updating') ? r.release : null;
  }

  /**
   * The release this computer restarts into now: a link of its that closes closes for that, until its keeper's verdict (one that is rolled
   * back restarts twice). Null while it builds or waits for its turns, an hour and more: a link that closes then was cut.
   */
  restartsInto(nodeId: string): string | null { return this.restarted === nodeId ? this.updating(nodeId) : null; }

  /** The rollout has this node still to finish: moving now, or waiting for its turn (Lysica's computer goes last). */
  awaitsUpdate(nodeId: string): boolean {
    const r = this.rollout;
    return r?.state === 'running' && r.nodes.some((n) => n.nodeId === nodeId && (n.state === 'updating' || n.state === 'pending'));
  }

  /** Asks the keeper for a release of `ref`; it answers once the ref is resolved, and the rest is reported as events. */
  async request(ref: string, actor: Actor): Promise<{ release: string; current: boolean }> {
    if (!this.keeper) throw new HttpError(503, 'this hub does not run under fleet-keeper, so it cannot release (start it with npm run hub:keeper)');
    if (actor !== 'human' && !this.supervisorMay) throw new HttpError(403, 'the owner has not let the supervisor release (the switch is in the Computers panel)');
    // The owner may go past a rollout under way (a fix, or back); the supervisor waits for it.
    if (this.rollout?.state === 'running' && actor !== 'human') throw new HttpError(409, `the nodes are still moving to ${short(this.rollout.release)}`);
    // A new hub closes every terminal for a moment (1012, then a redial): not under the owner's fingers.
    if (actor !== 'human' && this.host.ownerTyping()) throw new HttpError(409, 'the owner is typing; release in a few seconds');
    return this.keeper.release(ref, actor);
  }

  /** A step of a release the keeper runs (preparing, starting, switched, failed, rolled-back). */
  keeperEvent(kind: string, data: Record<string, unknown>): void {
    this.releasing = kind === 'preparing' || kind === 'starting' || kind === 'switched';
    this.step(kind, data);
  }

  /** The event before the news: a throw here ends the hub, and the event is what must not be lost (O-18). */
  private step(kind: string, data: Record<string, unknown>): void {
    this.host.event({ kind: `release.${kind}`, actor: 'system', data });
    if (kind === 'rolled-back') this.host.news.back(text(data.release), text(data.to), text(data.reason) ?? 'its keeper did not say', data.atStart === true);
    else if (kind === 'failed') this.host.news.failed(text(data.release), 'running' in data ? text(data.running) : this.release, text(data.error) ?? 'its keeper did not say');
    this.host.changed(this.info());
  }

  /**
   * How a release ended, said again as this hub got the port: taken only if the hub it was told to never recorded
   * it. This hub may be in a canary of its own, so it says nothing of whether a release is under way. A `committed` is
   * for the hub that runs that release: it moves the nodes to it.
   */
  again(ended: Extract<FromKeeper, { t: 'release.event' | 'committed' }>, at: string): void {
    const kind = ended.t === 'committed' ? 'committed' : ended.kind;
    const id = ended.t === 'committed' ? ended.id : text(ended.data.id);
    if (!id || this.host.recorded(`release.${kind}`, id, at)) return;
    if (ended.t === 'release.event') this.step(kind, ended.data);
    else if (ended.release === this.release) this.committed(ended.release, ended.previous, ended.changes, id);
  }

  /** This hub's release is final: move the nodes to it. */
  committed(release: string, previous: string | null, changes?: ReleaseChanges, id?: string): void {
    this.releasing = false;
    if (!this.announced) {
      this.announced = true;
      this.host.event({ kind: 'release.committed', actor: 'system', data: { release, previous, ...(id ? { id } : {}) } });
    }
    this.host.news.live(release, previous, changes);
    this.rollOutOnceBack(release, this.host.nodes().map((n) => n.id));
  }

  /** This hub was replaced (standby): its rollout stops here, silently; the new hub runs its own. */
  standby(): void {
    this.generation++;
    if (this.rollout?.state === 'running') { this.interrupted = this.rollout.release; this.rollout = { ...this.rollout, state: 'failed' }; }
    for (const stop of [...this.interrupts]) stop();
  }

  /**
   * This hub has the port again (a rollback): a rollout it had under way starts again from where the nodes are, once
   * the nodes it still had to move have redialled it (`graceMs` at most). Planned at once, it found them offline.
   */
  resume(graceMs = 0): void {
    this.backBy = Date.now() + graceMs;
    const r = this.interrupted;
    if (!r) return;
    // Without a rollout of it yet, this hub was replaced while it waited for them all.
    const left = this.rollout?.release === r ? this.rollout.nodes.filter((n) => n.state === 'pending' || n.state === 'updating').map((n) => n.nodeId) : this.host.nodes().map((n) => n.id);
    this.rollOutOnceBack(r, left);
  }

  /** Starts the rollout once these nodes are linked, or had their time to (`backBy`). Until then it counts as interrupted. */
  private rollOutOnceBack(r: string, left: string[]): void {
    const gen = this.generation;
    this.interrupted = r;
    const go = () => {
      // Replaced again meanwhile: the rollout stays interrupted, for the next time this hub has the port.
      if (gen !== this.generation || this.interrupted !== r) return;
      const online = new Set(this.host.nodes().filter((n) => n.online).map((n) => n.id));
      if (Date.now() < this.backBy && !left.every((id) => online.has(id))) { setTimeout(go, 100); return; }
      this.interrupted = null;
      void this.rollOut(r);
    };
    go();
  }

  private async rollOut(release: string): Promise<void> {
    if (this.rollout?.state === 'running') return;
    const gen = this.generation;
    const plan = rolloutPlan(this.host.nodes(), this.host.sessions(), release);
    const r: Rollout = {
      release,
      state: 'running',
      startedAt: new Date().toISOString(),
      nodes: [
        ...plan.update.map((n) => ({ nodeId: n.id, name: n.name, state: 'pending' as const })),
        ...plan.skipped.map(({ node, reason }) => ({ nodeId: node.id, name: node.name, state: 'skipped' as const, detail: reason })),
      ],
    };
    this.rollout = r;
    this.host.event({ kind: 'release.rollout.started', actor: 'system', data: { release, nodes: plan.update.map((n) => n.name), skipped: plan.skipped.map((s) => `${s.node.name}: ${s.reason}`) } });
    this.host.changed(this.info());
    for (const n of plan.update) {
      const entry = r.nodes.find((x) => x.nodeId === n.id)!;
      entry.state = 'updating';
      this.host.changed(this.info());
      const outcome = await this.updateNode(n, release);
      if (gen !== this.generation) return;
      entry.state = outcome.ok ? 'done' : 'failed';
      entry.detail = outcome.detail;
      this.host.changed(this.info());
      if (!outcome.ok) {
        r.state = 'failed';
        this.host.news.behind(release, n.name, outcome.detail);
        this.host.event({ kind: 'release.rollout.failed', nodeId: n.id, actor: 'system', data: { release, node: n.name, reason: outcome.detail } });
        this.host.changed(this.info());
        return;
      }
    }
    r.state = 'done';
    this.host.event({ kind: 'release.rollout.done', actor: 'system', data: { release, nodes: plan.update.map((n) => n.name) } });
    this.host.changed(this.info());
  }

  /** Asks one node to update and waits for its keeper's verdict. */
  private updateNode(n: NodeInfo, release: string): Promise<{ ok: boolean; detail: string }> {
    this.restarted = null;
    return new Promise((resolve) => {
      let off = () => {};
      const silent = (said: 'asked' | 'draining') => {
        const ms = nodeUpdateWaitMs(said, NODE_DRAIN_MS);
        return setTimeout(() => finish(false, `no word within ${ms / 60_000} min (${said === 'asked' ? 'building the release' : 'waiting for its turns'})`), ms);
      };
      let timer = silent('asked');
      const finish = (ok: boolean, detail: string) => { clearTimeout(timer); off(); this.interrupts.delete(interrupt); resolve({ ok, detail }); };
      const interrupt = () => finish(false, 'this hub was replaced');
      this.interrupts.add(interrupt);
      off = this.host.onEvent((e) => {
        if (e.nodeId !== n.id || e.data.release !== release) return;
        if (e.kind === 'node.update.draining') {
          clearTimeout(timer);
          timer = silent('draining');
        } else if (e.kind === 'node.update.restarting') {
          this.restarted = n.id;
          clearTimeout(timer);
          timer = setTimeout(() => finish(false, `restarted, but said nothing more within ${NODE_RESTART_MS / 60_000} min`), NODE_RESTART_MS);
        } else if (e.kind === 'node.update.done') finish(true, `now on ${short(release)}`);
        else if (e.kind === 'node.update.failed') finish(false, String(e.data.reason ?? 'the update failed'));
      });
      this.host.update(n.id, release).then(
        (res) => { if (!res.started) finish(true, res.reason ?? 'already on it'); },
        (e) => finish(false, msg(e)),
      );
    });
  }
}
