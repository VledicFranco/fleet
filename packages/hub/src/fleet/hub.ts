// The hub's core: the registry of nodes, accounts and sessions (rebuilt from what nodes report), events and the
// audit log, node RPCs with read-after-write, and rotation when a session's account runs out (rotation.ts). It wires the
// node links (nodes.ts) and the browsers' terminal relay (relay.ts); the rules it applies are in rules/.
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { typedKeys, type VaultEntry, type AccountInfo, type NodeInfo, type SessionInfo, type FleetEvent, type NewFleetEvent, type HubToBrowser, type FleetState, type RpcMethod, type RpcParams, type RpcResults, type Actor, type Suggestion, type DigestAsk } from '@fleet/protocol';
import type { Db } from '../store/index.ts';
import { SessionDomains } from '../domains/index.ts';
import { HttpError } from '../errors.ts';
import { LYSICA_NAME } from '../lysica/index.ts';
import { browserHeldAmong, NODE_DRAIN_MS, pickAccount, profileHolder, typingHoldsRelease, type SpawnRefusal } from '../rules/index.ts';
import { SupervisorBudget } from './budget.ts';
import { AccountCaps } from './caps.ts';
import type { HubConfig } from './config.ts';
import { relaunchRefused } from './hosts.ts';
import { readSent, SENT, SentPrompts } from './prompts.ts';
import { Recall } from './recall.ts';
import { Rotation } from './rotation.ts';
import { NEWS, readNews, ReleaseNews } from './news.ts';
import { DRAFTS, OlderHubDrafts, readDraft } from './older-hub.ts';
import { nodeInfo, NodeLinks, type FromNode, type NodeHello } from './nodes.ts';
import { outcome } from './outcome.ts';
import { ReleaseDesk } from './releases.ts';
import { TermRelay } from './relay.ts';
import { LatestResources } from './resources.ts';
import { UnreadSessions } from './unread.ts';
import { ViewRelay } from '../views/index.ts';
import { LiveWords } from './words.ts';
import { SessionWaits } from './waits.ts';

/** After the public port is routed to this hub, how long an RPC waits for a known node to redial before saying it is offline. */
const RECONNECT_GRACE_MS = 5000;
/** Handing over, how long a node link stays open for the answers to RPCs in flight. Under the keeper's reconnect wait. */
const HAND_OVER_MS = 5000;
/** Why a prompt is refused while a note of Fleet's is on its way into its session. */
const NOTE_FIRST = 'a note of Fleet\'s is on its way into this session: send it again in a moment';

const SESSION_RESULTS = new Set<string>(['session.spawn', 'session.handoff', 'session.revive', 'session.update', 'account.login']);
const ACCOUNT_RESULTS = new Set<string>(['account.create', 'account.refresh', 'account.probe']);
/** What a handoff may relaunch a session with, beyond where it goes. */
export type Relaunch = Omit<RpcParams<'session.handoff'>, 'sessionId' | 'toAccountId'>;

export class Hub {
  readonly nodes = new Map<string, NodeInfo>();
  readonly accounts = new Map<string, AccountInfo>();
  readonly sessions = new Map<string, SessionInfo>();
  /** What each node's sessions take, as it last measured (O-12). */
  readonly resources = new LatestResources(this.sessions);
  /** Online nodes whose inventory arrived since they connected: for those the hub knows every session, but for those in `unread`. */
  readonly reported = new Set<string>();
  /** Sessions their computers list and this hub can neither read nor knows: there, and not among `sessions`. */
  readonly unread = new UnreadSessions(this.sessions, (s) => this.setSession(s), (s) => { if (!this.standingBy) this.budget.seen(s); });
  /** When this hub started (the keeper gives nodes a moment to report in). */
  readonly startedAt = Date.now();
  /** Sessions whose last exit was asked for (the node's session.exited says requested): not a crash. The keeper reads it. */
  readonly stopRequested = new Set<string>();
  /** What the owner calls the commander now (V-10; the keeper sets it from their persona file), for what the hub says of her. */
  commander: () => string = () => LYSICA_NAME;
  /** What a handoff relaunches a session with beyond its first start (ADR-008): the keeper's for Lysica, her current charter, MCP server and model. */
  relaunchFor: (s: SessionInfo) => Relaunch = () => ({});
  /** Why a handoff of this session would be undone at once (the keeper sets it for Lysica: asleep, retired), or null. */
  handoffRefusal: (s: SessionInfo) => string | null = () => null;
  /** A handoff of this session succeeded with `launch`, relaunchFor's answer for that very handoff (the keeper records what Lysica now runs with). */
  relaunched: (s: SessionInfo, launch: Relaunch) => void = () => {};
  /** What Lysica is told as Claude Code starts her conversation (digest/, set by parts.ts), or null: nothing, or not hers to ask. */
  digestFor: (nodeId: string, ask: DigestAsk) => string | null = () => null;
  /** Why a prompt must not be typed into this session now (the keeper sets it while Lysica restarts), or null. */
  submitRefusal: (s: SessionInfo) => string | null = () => null;
  /** The vault's secrets as listed (api/features.ts sets it), or null while it is not open: which of those a session holds are closed to agents. */
  vaultEntries: () => readonly VaultEntry[] | null = () => null;
  private readonly humanActive = new Map<string, number>();
  /** When the owner last typed into each session's terminal (keystrokes, not a prompt sent whole): typingHoldsRelease, api/marks.ts. */
  readonly terminalTyped = new Map<string, number>();
  /**
   * Fleet's own note on its way into a session (note.ts), until its computer answers. Two prompts in the box at once go in as one,
   * so every prompt waits for it, and only then is it decided whether it may go: `rpc` refuses one sent meanwhile, it does not hold
   * it. After that answer its computer holds the line, on any hub: it types no other prompt while the note is not seen taken (an Enter
   * held for a question, her queue), nor two prompts at once, node session/note.ts. The owner's own keys in a terminal wait for nothing (the node marks what
   * they join); the supervisor's wait.
   */
  readonly telling = new Map<string, Promise<unknown>>();
  /** Replaced by a new release (ADR-006): peers are being handed over, so a closing link is not a node going offline. */
  private standingBy = false;
  /** When the public port was last routed here: the owner may have been typing on the hub before (humanIsActive). */
  private activatedAt = 0;
  readonly bus = new EventEmitter();
  private readonly waits = new SessionWaits(this.bus, this.sessions);
  private readonly links: NodeLinks;
  private readonly relay: TermRelay;
  readonly views = new ViewRelay(this, (nodeId, m) => this.links.send(nodeId, m)); // sessions' browsers, watched (ADR-040)
  private readonly words: LiveWords; // of the workers' running turns (ADR-043)
  readonly releases: ReleaseDesk;
  /** What Lysica is still to hear of Fleet's releases; her keeper tells her (teller.ts). */
  readonly news: ReleaseNews;
  /** Types a prompt for somebody, a note of Fleet's too (note.ts), and knows who sent the ones Lysica takes. */
  readonly prompts: SentPrompts;
  /** Where the owner's keys may have left words, for the hub of the release before, which a rollback can bring back (older-hub.ts). */
  private readonly olderHub: OlderHubDrafts;
  private readonly caps: AccountCaps;
  /** What the supervisor may still spend (V-4): routes and the task runner hold a place before they start or call. */
  readonly budget: SupervisorBudget;
  readonly rotation: Rotation;
  /** The sessions and accounts as last reported, kept across restarts (recall.ts). */
  private readonly recall: Recall;
  /** Which of the owner's domains each worker is in (A-14, domains/). */
  readonly domains: SessionDomains;

  constructor(readonly db: Db, readonly cfg: HubConfig) {
    for (const n of db.nodes()) this.nodes.set(n.id, n);
    this.recall = new Recall(db, this, () => !this.standingBy);
    this.recall.load();
    this.domains = new SessionDomains(cfg.domains, db, this);
    this.domains.load();
    this.bus.setMaxListeners(1000);
    this.caps = new AccountCaps(cfg.maxSessionsPerAccount, this.sessions, this.accounts);
    this.budget = new SupervisorBudget(cfg.supervisor ?? {}, db, this.sessions, {
      allReported: () => [...this.nodes.values()].every((n) => !n.online || this.reported.has(n.id)),
      reported: (nodeId) => this.reported.has(nodeId),
      unread: () => this.unread.running(),
    });
    this.rotation = new Rotation({
      sessions: this.sessions, accounts: this.accounts, nodes: this.nodes, db, caps: this.caps,
      resumePrompt: () => this.cfg.rotateResumePrompt,
      standingBy: () => this.standingBy,
      pickAccount: (nodeId, exclude) => this.pickAccount(nodeId, exclude),
      handoff: (id, to, actor) => this.handoff(id, to, actor),
      relaunchRefused: (s, actor) => this.relaunchRefused(s, actor),
      submitRefusal: (s) => (this.telling.has(s.id) ? NOTE_FIRST : this.submitRefusal(s)), humanIsActive: (id) => this.humanIsActive(id),
      submit: (s, text) => this.prompts.submit(s, text, 'system'),
      audit: (actor, action, refs, data) => this.audit(actor, action, refs, data),
      event: (e) => this.event(e),
    });
    this.links = new NodeLinks({
      hello: (m, again) => { this.views.hello(m.nodeId, m.views ?? false); this.nodeHello(m, again && !this.releases.restartsInto(m.nodeId)); },
      message: (nodeId, m) => { this.onNodeMessage(nodeId, m); this.views.fromNode(nodeId, m); this.words.fromNode(nodeId, m); },
      frame: (raw, nodeId) => { if (!this.views.frame(nodeId, raw)) this.relay.frame(raw); },
      closed: (nodeId) => { this.views.nodeGone(nodeId); this.nodeClosed(nodeId); },
    }, cfg.heartbeatMs, (id) => this.nodes.get(id)?.name ?? id, cfg.release ?? null);
    this.relay = new TermRelay({
      session: (id) => this.sessions.get(id),
      state: () => this.state(),
      rpc: (nodeId, method, params) => this.rpc(nodeId, method, params),
      toNode: (nodeId, m) => this.links.send(nodeId, m),
      type: (s, data) => this.type(s, data), keyTook: (k) => { this.bus.emit('key.took', k); },
    }, cfg.heartbeatMs);
    this.words = new LiveWords(this);
    this.prompts = new SentPrompts(db.state(SENT, readSent), this.bus, { session: (id) => this.sessions.get(id), type: (s, text, how, by) => this.rpc(s.nodeId, how, { sessionId: s.id, text, ...(by === 'supervisor' ? { wait: false, by } : {}) }) });
    this.news = new ReleaseNews(db.state(NEWS, readNews));
    this.olderHub = new OlderHubDrafts(db.state(DRAFTS, readDraft));
    this.releases = new ReleaseDesk({
      news: this.news,
      webBuild: () => cfg.webBuild?.() ?? null,
      setting: (k) => this.db.setting(k),
      setSetting: (k, v) => this.db.setSetting(k, v),
      nodes: () => [...this.nodes.values()],
      sessions: () => [...this.sessions.values()],
      // The drain the hub's wait is set from (nodeUpdateWaitMs), not whatever default the node has.
      update: (nodeId, release) => this.rpc(nodeId, 'node.update', { release, drainMs: NODE_DRAIN_MS, humanActiveMs: cfg.humanActiveMs }),
      ownerTyping: () => typingHoldsRelease(this.terminalTyped.values(), Date.now(), cfg.humanActiveMs),
      event: (e) => this.event(e),
      recorded: (kind, id, at) => this.db.mayHold(kind, id, at),
      changed: (hub) => this.broadcast({ t: 'hub', hub }),
      onEvent: (fn) => { this.bus.on('event', fn); return () => { this.bus.off('event', fn); }; },
    }, cfg.release ?? null, cfg.releaseBranch ?? 'origin/main');
  }

  // ================================================================== state, events, audit
  state(without = ''): FleetState {
    return {
      nodes: [...this.nodes.values()],
      accounts: [...this.accounts.values()],
      sessions: [...this.sessions.values()],
      events: this.db.recentEvents(200, without),
      suggestions: this.db.pendingSuggestions(),
      domains: this.domains.brief(),
      hub: this.releases.info(),
    };
  }

  private broadcast(m: HubToBrowser): void { this.relay.broadcast(m); }

  /**
   * A feature's own line to the browsers (ADR-017), never to the supervisor: `greeting` is sent to each browser when it
   * connects, and the returned function sends to all of them now.
   */
  browserChannel(greeting: () => HubToBrowser): (m: HubToBrowser) => void {
    this.relay.greetings.push(greeting);
    return (m) => this.broadcast(m);
  }

  event(e: Omit<NewFleetEvent, 'at'> & { at?: string }): FleetEvent { return this.announce(this.db.addEvent({ ...e, at: e.at ?? new Date().toISOString() })); }
  /** An event in the database is told to the open pages and to memory (hub/src/memory/feed.ts). */
  announce(ev: FleetEvent): FleetEvent {
    this.broadcast({ t: 'event', event: ev });
    this.bus.emit('event', ev);
    return ev;
  }

  audit(actor: Actor, action: string, refs: { sessionId?: string | null; accountId?: string | null; nodeId?: string | null }, data: Record<string, unknown> = {}): FleetEvent {
    return this.event({ kind: `audit.${action}`, actor, sessionId: refs.sessionId ?? null, accountId: refs.accountId ?? null, nodeId: refs.nodeId ?? null, data });
  }

  suggestionChanged(s: Suggestion): void { this.broadcast({ t: 'suggestion', suggestion: s }); }
  showSession(s: SessionInfo): void { this.broadcast({ t: 'session', session: s }); }

  /** Something about nodes, accounts or sessions changed (the Lysica keeper listens). */
  private changed(): void { this.bus.emit('changed'); }

  markHuman(sessionId: string): void { this.humanActive.set(sessionId, Date.now()); }

  /**
   * The owner's keys for a session's terminal. What xterm sends by itself (focus, the mouse, its answers: typedKeys) goes in too, and is
   * no typing: the owner is not taken to be writing there for it (arbitration, a card's answer, a task's retry, a release), here alone.
   */
  type(s: SessionInfo, data: string): Promise<unknown> {
    const sent = this.rpc(s.nodeId, 'session.input', { sessionId: s.id, data });
    if (typedKeys(data)) {
      this.markHuman(s.id);
      this.terminalTyped.set(s.id, Date.now());
      this.olderHub.typed(s.id);
      this.bus.emit('typed', s.id, data);
    }
    return sent;
  }
  /** The owner typed in this session within humanActiveMs, or holds the browser it works in (ADR-040); right after a hand-over, every session counts (unknown). */
  humanIsActive(sessionId: string): boolean {
    if (browserHeldAmong(this.sessions.get(sessionId), this.sessions.values())) return true;
    return Date.now() - Math.max(this.humanActive.get(sessionId) ?? 0, this.activatedAt) < this.cfg.humanActiveMs;
  }

  /** This hub is handing its peers over to a new release: a new socket is told to go there (1012). */
  get handingOver(): boolean { return this.standingBy; }

  // ================================================================== sockets
  acceptNode(ws: WebSocket): void { this.links.accept(ws); }
  acceptBrowser(ws: WebSocket): void { this.relay.accept(ws); this.views.accept(ws); }

  /**
   * Hub shutdown: tell every peer, so nodes redial at once and browsers show "reconnecting", and end the long polls
   * (they answer timedOut, as on standby, instead of holding the stop until its grace and being cut).
   */
  closeAll(): void {
    this.recall.stop();
    this.prompts.stop();
    this.links.closeAll(1001, 'hub shutting down');
    this.relay.closeAll(1001, 'hub shutting down');
    this.waits.stop();
  }

  /**
   * Another hub took the public port (ADR-006): close every socket with 1012 (service restart) so nodes and browsers
   * redial it at once, and end the long polls (they answer timedOut and the caller asks the new hub).
   */
  standby(): void {
    this.recall.flush();
    this.standingBy = true;
    this.releases.standby();
    this.links.handOver(1012, 'hub replaced by a new release', HAND_OVER_MS);
    this.relay.closeAll(1012, 'hub replaced by a new release');
    this.waits.end();
  }

  /** The public port is routed here: nodes are redialling, so an RPC waits a moment for its node before failing. */
  activate(): void {
    this.standingBy = false;
    // A link the hand-over kept open (an RPC in flight) still shows its node's sessions: not left.
    this.budget.serving(this.links.linked());
    this.activatedAt = Date.now();
    this.recall.load();
    this.domains.load();
    this.releases.resume(RECONNECT_GRACE_MS);
    this.links.expectReconnects(RECONNECT_GRACE_MS);
    this.resumePending();
    // A link the hand-over had not closed yet (an RPC in flight on it) sends no new inventory: its sessions are current.
    for (const nodeId of this.links.linked()) { this.rotation.rotateMissed(nodeId); this.placeFreed(nodeId); }
  }

  /** This hub serves now: it sends the resume prompts of rotations a hub before it started, and records the domains of the sessions on links it still has. */
  resumePending(): void { this.rotation.resumePending(); this.domains.serving(); }

  /** Its computer has reported and does not list it: gone. Not in `sessions` alone is no proof (`unread`). */
  gone(nodeId: string, sessionId: string): boolean { return this.reported.has(nodeId) && !this.sessions.has(sessionId) && !this.unread.has(sessionId); }

  /** The ids of the nodes linked to this hub right now. */
  linkedNodes(): string[] { return this.links.linked(); }

  /** Those of them that answer a ping within `ms`, and how long each took (the keeper's canary: a node asleep is not waited for). */
  respondingNodes(ms: number): Promise<Map<string, number>> { return this.links.responding(ms); }

  // ================================================================== nodes
  private nodeHello(m: NodeHello, again: boolean): void {
    const info = nodeInfo(m, new Date().toISOString());
    this.nodes.set(info.id, info);
    // A new hello means a new link: its sessions are known again only from its next inventory (also when the hub never
    // saw the old link close).
    this.reported.delete(info.id);
    this.db.saveNode(info);
    this.broadcast({ t: 'node', node: info });
    this.event({ kind: 'node.connected', nodeId: info.id, actor: 'system', data: { name: m.name, claudeVersion: m.claudeVersion, release: info.release, ...(again ? { again } : {}) } });
    this.changed();
  }

  private nodeClosed(nodeId: string): void {
    const n = this.nodes.get(nodeId);
    if (n) this.nodes.set(n.id, { ...n, online: false, lastSeen: new Date().toISOString() });
    this.reported.delete(nodeId);
    this.resources.gone(nodeId);
    this.relay.nodeGone(nodeId);
    this.changed();
    // Handed over to the hub that replaced this one: not offline. The database is shared with that hub, which records
    // the node as linked; writing here would undo it.
    if (this.standingBy) return;
    if (n) this.broadcast({ t: 'node', node: this.nodes.get(n.id)! }); // first: the pages hear of it also when it cannot be written
    // The supervisor's workers there count as last seen from now, for two days at most if it never comes back (V-4).
    this.budget.offline(nodeId);
    if (n) this.db.saveNode(this.nodes.get(n.id)!);
    const release = this.releases.restartsInto(nodeId);
    this.event({ kind: 'node.disconnected', nodeId, actor: 'system', data: { name: n?.name, ...(release ? { update: true, reason: `restarting into release ${release.slice(0, 12)}` } : {}) } });
  }

  private onNodeMessage(nodeId: string, m: FromNode): void {
    switch (m.t) {
      case 'inventory': {
        this.unread.inventory(nodeId, m.listed.unread);
        for (const [id, a] of this.accounts) if (a.nodeId === nodeId && !m.listed.accounts.has(id)) this.accountGone(id);
        for (const [id, s] of this.sessions) if (s.nodeId === nodeId && !m.listed.sessions.has(id)) this.sessionGone(id);
        for (const a of m.accounts) this.setAccount(a);
        // Every session is recorded before any reacts (a rotation counts every account's sessions, H-3).
        const prevs = m.sessions.map((s) => this.heard(s.id));
        // The supervisor's workers on this node are known from here on (V-4); not on standby: the database is the new hub's.
        if (!this.standingBy) this.budget.inventory(nodeId, m.starting);
        for (const s of m.sessions) this.setSession(s, false);
        this.reported.add(nodeId); // before any reacts: to a rotation, a session this report does not list is gone (Hub.gone)
        m.sessions.forEach((s, k) => this.sessionChanged(prevs[k], s));
        for (const s of m.listed.unread) this.unread.take(nodeId, s);
        this.relay.reattach([...m.listed.sessions]);
        this.recall.inventory(nodeId, m.listed.sessions, m.listed.accounts);
        // Choices of sessions it no longer has (removed while this hub was not listening) go too, as grants do, and domains.
        if (!this.standingBy) this.db.profiles.prune(nodeId, m.listed.sessions);
        this.domains.prune(nodeId, m.listed.sessions);
        this.rotation.rotateMissed(nodeId);
        this.placeFreed(nodeId); // it may have dropped sessions that held places under the cap
        this.changed();
        break;
      }
      case 'account': this.setAccount(m.account); break;
      case 'account.removed': this.accountGone(m.accountId); this.recall.forgetAccount(m.accountId); this.changed(); break;
      case 'session': this.setSession(m.session); break;
      case 'session.unread': this.unread.take(nodeId, m.session); this.changed(); break;
      case 'session.removed': this.sessionGone(m.sessionId); this.forget(m.sessionId); this.placeFreed(nodeId); this.changed(); break;
      case 'resources': this.resources.take(nodeId, m.reading); break;
      // The link says which node this is: an event naming another one (a rollout outcome, say) is not taken from it.
      case 'event':
        if (!this.words.takes(nodeId, m.event)) break;
        if (m.event.kind === 'session.exited' && m.event.sessionId) {
          if (m.event.data?.requested) this.stopRequested.add(m.event.sessionId); else this.stopRequested.delete(m.event.sessionId);
        }
        this.event({ ...m.event, nodeId, data: this.prompts.signed(nodeId, m.event) });
        break;
      case 'digest.ask': this.links.send(nodeId, { t: 'digest', id: m.id, text: this.digestFor(nodeId, m) }); break;
      case 'presence': this.bus.emit('presence', nodeId, m); break; // for ../presence/ (E-11). Hello again, or rpc.result: the links settle those
    }
  }

  // What is gone is told to whoever shows it or waits for it first, and only then written: a database that takes no write hides it
  // from nobody, and what stays written goes with its computer's next inventory.
  private accountGone(id: string): void {
    this.accounts.delete(id);
    this.broadcast({ t: 'account.removed', accountId: id });
  }

  private sessionGone(id: string): void {
    this.sessions.delete(id);
    this.unread.forget(id);
    this.stopRequested.delete(id);
    this.broadcast({ t: 'session.removed', sessionId: id });
    this.bus.emit(`session:${id}`);
    this.bus.emit('session.removed', id);
  }

  /** A session as its computer last told this hub; undefined for one only recalled, whose first report is news. */
  private heard(id: string): SessionInfo | undefined { return this.recall.known(id) ? this.sessions.get(id) : undefined; }

  private setAccount(a: AccountInfo): void {
    this.recall.account(this.accounts.get(a.id), a);
    this.accounts.set(a.id, a);
    this.broadcast({ t: 'account', account: a });
    this.changed();
  }

  /** Deletes what is written of a removed session, never on standby: the hub that replaced this one shares the database and may know it still. */
  private forget(id: string): void {
    this.recall.forgetSession(id);
    this.domains.forget(id);
    if (!this.standingBy) { this.db.profiles.forgetSession(id); this.budget.gone(id); }
  }

  private setSession(s: SessionInfo, react = true): void {
    const prev = this.heard(s.id);
    this.domains.mark(s); // on the object itself: an RPC's answer, given on to whoever asked, carries it too
    this.sessions.set(s.id, s);
    this.recall.session(prev, s);
    // A session with a named profile and no chooser on record: the spawn whose id it carries (one the node did not
    // answer, started after all) gives it its chooser; with no such spawn it counts as the supervisor's (fails closed).
    if (s.browser?.profile && !this.standingBy) this.db.profiles.adopt(s);
    if (!this.standingBy) this.budget.seen(s);
    this.broadcast({ t: 'session', session: s });
    this.domains.keep(s);
    this.bus.emit(`session:${s.id}`, s);
    this.changed();
    if (react) this.sessionChanged(prev, s);
  }

  /** What a session's change sets off: a rotation when it runs out, a blocked rotation when it frees a place. */
  private sessionChanged(prev: SessionInfo | undefined, s: SessionInfo): void {
    this.rotation.changed(prev, s);
    if (this.caps.changed(prev, s)) this.placeFreed(s.nodeId);
  }

  rpc<M extends RpcMethod>(nodeId: string, method: M, params: RpcParams<M>, timeoutMs = 30_000): Promise<RpcResults[M]> {
    const words = method === 'session.submit' || method === 'session.marked' ? params as RpcParams<'session.marked'> : null;
    if (words?.text !== undefined && this.telling.has(words.sessionId)) return Promise.reject(new HttpError(409, NOTE_FIRST, true));
    // The per-account cap (H-3) is checked here, the one way every spawn, revive and handoff reaches a node, and the
    // start holds its place until the node answers.
    let held: ReturnType<AccountCaps['hold']>;
    try { held = this.caps.hold(method, params as Record<string, unknown>); } catch (e) { return Promise.reject(e); }
    // Register returned entities right away: the node's own (batched) update may arrive a few ms later,
    // and API callers (UI navigation, supervisor) expect read-after-write.
    return this.links.rpc(nodeId, method, params, timeoutMs, (r) => {
      try {
        if (SESSION_RESULTS.has(method)) this.setSession(r as SessionInfo);
        else if (ACCOUNT_RESULTS.has(method)) this.setAccount(r as AccountInfo);
      } finally { if (held) this.caps.release(held); held = null; } // never held forever by a listener that throws
    }).catch((e: unknown) => {
      if (held) this.caps.failed(held, e instanceof HttpError && e.unsent, () => this.placeFreed(nodeId));
      throw e;
    });
  }

  /** A place under the per-account cap freed up on this node: blocked rotations are tried again (rotation.ts). */
  private placeFreed(nodeId: string): void { this.rotation.placeFreed(nodeId); }

  /** Accounts at their session cap (H-3, caps.ts), starts in flight included but for `except`'s own; none without a cap. */
  fullAccounts(except?: string): Set<string> { return this.caps.full(except); }

  // ================================================================== rotation (rotation.ts)
  /** Ready account on the node with the most headroom (rules/rotation.ts), skipping those at their session cap. */
  pickAccount(nodeId: string, exclude: string[] = []): AccountInfo | null {
    return pickAccount(this.accounts.values(), nodeId, [...exclude, ...this.fullAccounts()]);
  }

  /** Why `actor` may not start this session again on its browser profile or in the browser it joined, or null (hosts.ts). */
  relaunchRefused(s: SessionInfo, actor: Actor): SpawnRefusal | null { return relaunchRefused(this, s, actor); }

  async handoff(sessionId: string, toAccountId: string | undefined, actor: Actor): Promise<SessionInfo> {
    // Every refusal before the node is asked is `unsent`: nothing was started (the supervisor's budget gives its start back).
    const s = this.sessions.get(sessionId);
    if (!s) throw new HttpError(404, 'no such session', true);
    const refused = this.handoffRefusal(s);
    if (refused) throw new HttpError(409, refused, true);
    const closed = this.relaunchRefused(s, actor);
    if (closed) throw new HttpError(closed.status, closed.error, true);
    const profile = s.browser?.join === undefined ? s.browser?.profile ?? null : null; // one that joined a browser holds no profile itself (ADR-040)
    // Its browser profile must not be another live session's (ADR-010).
    const holder = profileHolder(this.sessions.values(), s.nodeId, profile, s.id);
    if (holder) throw new HttpError(409, `its browser profile ${profile} is in use by session ${holder} on that node`, true);
    const target = toAccountId ? this.accounts.get(toAccountId) : this.pickAccount(s.nodeId, [s.accountId]);
    if (!target) throw new HttpError(409, 'no ready account with headroom on this node', true);
    if (target.nodeId !== s.nodeId) throw new HttpError(400, 'handoff only works between accounts on the same node', true);
    // Refused before it is audited: the hub never asks the node.
    const full = target.id !== s.accountId ? this.caps.refusal(target.id, sessionId) : null;
    if (full) throw new HttpError(full.status, full.message, true);
    const record = this.audit(actor, 'handoff', { sessionId, accountId: target.id, nodeId: s.nodeId }, { from: s.accountId, to: target.id });
    const launch = this.relaunchFor(s);
    const moved = await outcome(record, () => this.rpc(s.nodeId, 'session.handoff', { sessionId, toAccountId: target.id, ...launch }, 60_000));
    this.relaunched(moved, launch);
    return moved;
  }

  /** Records (or with null forgets) the prompt that carries a rotated session's work on (rotation.ts). */
  queueResume(sessionId: string, text: string | null): void { this.rotation.queueResume(sessionId, text); }

  /** Sends a rotated session's resume prompt once it is idle on its new account (rotation.ts). */
  sendResume(sessionId: string): Promise<boolean | null> { return this.rotation.sendResume(sessionId); }

  /** A rotation's resume prompt still waits to be sent to this session (here, or by the hub that replaces this one). */
  hasPendingResume(sessionId: string): boolean { return this.rotation.hasPendingResume(sessionId); }

  /** Resolves true when pred holds; false on timeout, removal or abort, and when this hub stops or stands by (waits.ts). */
  waitSession(sessionId: string, pred: (s: SessionInfo) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    return this.waits.wait(sessionId, pred, timeoutMs, signal);
  }
}
