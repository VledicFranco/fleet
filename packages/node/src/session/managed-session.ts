// One Claude Code process in a PTY, with its screen mirror and its state (RFC §4.1): start and resume, a stop that
// takes everything it started along, and the state machine (signals.ts, and questions.ts for what it asks) fed by hooks
// and by the screen classifier. What goes into its terminal, and when, is typing.ts's; the trust gate is answered only on
// the owner's word (trust.ts).
import fs from 'node:fs';
import path from 'node:path';
import { pasteable, promptWords, TRUSTS, WORDS_KEPT, type Asked, type MoreWords, type RpcResults, type SessionInfo, type Usage } from '@fleet/protocol';
import { TerminalMirror, stopPty, terminateTree, type PtyProcess, type PtySpawner, type ProcInfo } from '@fleet/terminal';
import { buildClaudeArgs, buildClaudeEnv, classifyScreen, findExecutable, resumeRefused, usageFromStatusline, type ScreenClass } from '@fleet/claude';
import { Waiters, now, secret } from '../util.ts';
import { Conversations, type Conversation } from './conversations.ts';
import { cutOf, type Cut } from './cut.ts';
import type { Hers } from './hers.ts';
import type { LaunchExtras, ResolvedLaunch } from './launch.ts';
import { Marks } from './marks.ts';
import { holdsWords, type NoteGuard } from './note.ts';
import { Pictures, picturesDir } from './pictures.ts';
import { DIALOG_GONE_MS, Questions } from './questions.ts';
import { NO_WORDS, exitCodeOf, hookOutcome, IdleSince, limitedBy, screenOutcome, sealOutcome } from './signals.ts';
import { writeSettings } from './settings.ts';
import { Stands } from './stands.ts';
import { TrustGate } from './trust.ts';
import { Typing } from './typing.ts';
import { Words } from './words.ts';

/** How many of the limits it went on after are known, and saved with it: a conversation that shows an older one is not looked for. */
const PAST_LIMITS = 50;
/** The hook of a turn that a limit ended comes within this of the notice on its screen (Claude Code gives it 5 s): one that comes later tells of another turn, so of another limit, also in the same words. */
const HOOK_COMES_MS = 60_000;
/** What a process that ended can leave on a screen: the other screen of a full-screen program, colours, a scroll region, its last picture. */
const WIPE = '\x1b[?1049l\x1b[m\x1b[r\x1b[2J\x1b[H';

export interface SessionHost {
  claudeBin: string;
  dataDir: string;
  hookBaseUrl: () => string;
  spawner: PtySpawner;
  configDirFor(accountId: string): string;
  chainStatuslineFor(accountId: string): string | null;
  /** The account's name in Fleet, and whom it is logged in as (null: not known). */
  loginFor(accountId: string): { account: string; email: string | null };
  changed(s: ManagedSession): void;
  event(s: ManagedSession, kind: string, data: Record<string, unknown>): void;
  /** The hub on the current link reads a long prompt's `whole` (its welcome says `digest`): only such a hub is sent it. */
  hubReadsWhole(): boolean;
  usage(s: ManagedSession, u: Usage): void;
  limit(s: ManagedSession, message: string): void;
  exited(s: ManagedSession): void;
  /** Claude Code would not go on in the conversation it was started in, and ended: starts it in another, and says whether it did. */
  again(s: ManagedSession, why: NonNullable<ReturnType<typeof resumeRefused>>): boolean;
  /** What a start of `s` runs with, from the saved extras: the browser's MCP server and the vault grant added (ADR-010). */
  launch(extras: LaunchExtras, s: ManagedSession): ResolvedLaunch;
  /** Whether the owner holds the browser `s` works in now (ADR-040): no yes is typed to a browser tool's question then. Absent: it has none to hold. */
  browserHeld?(s: ManagedSession): boolean;
  /** Where the words of a running turn go (words.ts). `told`: its Claude Code tells them. Absent: nowhere. */
  words?: { readonly told: boolean; read(): boolean; live(s: ManagedSession, said: MoreWords[]): void };
}

export class ManagedSession {
  readonly mirror: TerminalMirror;
  readonly secret = secret();
  pty: PtyProcess | null = null;
  /** When its claude last started, on the clock that never jumps (performance.now). */
  startedAt = 0;
  private waiters = new Waiters();
  private classifyTimer: NodeJS.Timeout | null = null;
  /** What it asks, and what its screen shows of that. */
  private questions = new Questions();
  /** A question that no hook tells of and that stands there a while (stands.ts), when to look at it again, and the state under it while it is told: null, none is. */
  private stands = new Stands();
  private standsTimer: NodeJS.Timeout | null = null;
  private under: SessionInfo['state'] | null = null;
  private lastPreviewAt = 0;
  /** All that goes into its terminal: keys, prompts and their Enter, an answer to what it asks (typing.ts). */
  private readonly typing = new Typing({ mirror: () => this.mirror, info: () => this.info, base: () => this.base, sealed: () => this.sealed, pty: () => this.pty, questions: () => this.questions,
    look: () => this.classify(), lookSoon: () => this.scheduleClassify(), over: () => this.stopping || this.disposed, moved: (p) => this.handingOff || (this.pty !== null && this.pty !== p), browserHeld: () => this.host.browserHeld?.(this) === true,
    wait: (until, ms) => this.waiters.wait(until, ms), changed: () => this.waiters.notify(), event: (kind, data) => this.host.event(this, kind, data) });
  private stopping = false;
  private outlived: PtyProcess | null = null; // the claude whose stop failed: it runs on (`place`)
  private stopPromise: Promise<void> | null = null;
  /** Set when the process is being replaced (handoff, node shutdown) so exit doesn't mark the session exited. */
  private replacing = false;
  /** Tells the end of a claude whose place another was to take, which nobody was told: called by a stop that comes before that one is started. */
  private untold: (() => void) | null = null;
  private disposed = false;
  /** When a hook last said that its turn goes on, and what the stop that replaces its claude cut, from the moment it began (`cut`). */
  private workedAt = 0;
  private cutByStop: Cut | null = null;
  /** What this claude has started, as of the daemon's last process scan (pid + command line). */
  knownTree: ProcInfo[] = [];
  /** Whether a note of Fleet's may go in now (note.ts), and what of the supervisor's may be typed into it (hers.ts). */
  private get notes(): NoteGuard { return this.typing.notes; }
  get hers(): Hers { return this.typing.hers; }
  get lastHumanInputAt(): number { return this.notes.inputAt; } // a node update waits for typing too (daemon/update.ts)
  /** When its state last changed: a turn that just ended may have a prompt queued behind it (a node update waits). */
  stateChangedAt = Date.now();
  private readonly idle = new IdleSince();
  /** A handoff to another account is under way (the daemon's): a second one is refused, a node update waits, and no prompt goes in. */
  get handingOff(): boolean { return this.moving; }
  set handingOff(now: boolean) { this.moving = now; this.waiters.notify(); }
  private moving = false;
  /** Its folder's trust question, and this start's one yes to it: trust is kept per CLAUDE_CONFIG_DIR, so after a handoff the new account asks again. */
  readonly trust = new TrustGate();
  /** The messages that came with a mark, each typed once (marks.ts), and the pictures the owner sent it (pictures.ts). */
  readonly marks = new Marks(() => path.join(this.dir, 'marks.json'), () => this.lastHumanInputAt);
  readonly pictures = new Pictures(() => picturesDir(this.dir));
  /** A sealed session's last whole answer; any other's is in info.lastMessage. */
  answer: string | null = null;
  /** What Claude writes in its running turn (words.ts); null: nobody is told, as of a sealed one or of any that is no worker. */
  readonly words: Words | null;
  /** The conversations of Claude Code's it was in: a start goes on in the last one (conversations.ts). */
  readonly conversations: Conversations;
  /** What a resume printed before its start hook came; null: it began, or resumes nothing. */
  private printed: string | null = null;

  /** `past`: the limits it had gone on after as the node last ran (`pastLimits`); `conversations`: the ones it was in then; `login`: whom its claude was last started as, null where that is not known. */
  constructor(private readonly host: SessionHost, public info: SessionInfo, private extras: LaunchExtras = {}, past: readonly string[] = [], conversations?: readonly Conversation[], public login: string | null = null) {
    this.mirror = new TerminalMirror(info.cols, info.rows);
    this.past = new Set(past);
    this.conversations = new Conversations(info.id, conversations);
    const to = host.words;
    this.words = to && info.role === 'worker' && !this.sealed ? new Words({ read: () => to.read(), live: (said) => to.live(this, said), file: (data) => host.event(this, WORDS_KEPT, data), conversation: () => this.conversations.last }) : null;
  }

  get id(): string { return this.info.id; }
  /** What it is told to be but for a question that only stands in its terminal (stands.ts): its turn goes on, or is over, under that. */
  get base(): SessionInfo { return this.under === null ? this.info : { ...this.info, state: this.under, gate: null, otherFolder: undefined }; }
  /** A reader of other people's words: its screen is nobody's to open. */
  get sealed(): boolean { return this.extras.sealed === true; }
  /** Calls `fn` with all it prints, until what this returns is called. A sealed one is nobody's to watch. */
  watch(fn: Parameters<TerminalMirror['onChunk']>[0]): (() => void) | null { return this.sealed ? null : this.mirror.onChunk(fn); }

  /** The next start uses these (a revive with what the hub sends now: ADR-008). Not while running. */
  relaunchWith(extras: LaunchExtras): void {
    if (this.pty) throw new Error('session is running');
    this.extras = extras;
  }
  get dir(): string { return path.join(this.host.dataDir, 'sessions', this.id); }

  /**
   * Starts (or restarts, e.g. after handoff) the claude process in the last of its conversations. resume=true uses --resume <its id>.
   * Throws with a readable reason if it cannot start (node-pty itself would only report "exited 1"). `trusted`: this
   * start, and no later one, may say yes to its folder's trust question (a handoff of a session past it).
   */
  start(resume: boolean, trusted = false): void {
    if (this.disposed) throw new Error('session was removed');
    if (this.pty) throw new Error('session is already running');
    let cwdOk = false;
    try { cwdOk = fs.statSync(this.info.cwd).isDirectory(); } catch { /* missing */ }
    if (!cwdOk) throw new Error(`working directory no longer exists: ${this.info.cwd}`);
    const launch = this.host.launch(this.extras, this);
    const env = buildClaudeEnv(process.env, this.host.configDirFor(this.info.accountId), launch.env);
    // The PATH the child gets (Windows usually spells it Path).
    const childPath = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1];
    const claudeFile = findExecutable(this.host.claudeBin, childPath);
    if (!claudeFile) {
      const hint = process.platform === 'win32' ? " to Claude Code's .exe; an npm .cmd or sh shim is refused" : '';
      throw new Error(`claude binary not found: ${this.host.claudeBin} (set FLEET_CLAUDE_BIN${hint})`);
    }
    const settingsFile = writeSettings(this.dir, this.id, this.host.hookBaseUrl(), { secret: this.secret, holdTimeoutS: launch.holdHookS, chainStatusline: this.host.chainStatuslineFor(this.info.accountId), words: this.words !== null && this.host.words!.told });
    const mcpConfigFile = launch.mcpConfig ? path.join(this.dir, 'mcp.json') : undefined;
    if (mcpConfigFile) fs.writeFileSync(mcpConfigFile, JSON.stringify(launch.mcpConfig, null, 1), { mode: 0o600 });
    const args = buildClaudeArgs({
      sessionId: this.conversations.last,
      resume,
      name: this.info.name,
      model: this.info.model,
      permissionMode: this.info.permissionMode,
      settingsFile,
      mcpConfigFile,
      appendSystemPrompt: launch.appendSystemPrompt,
      allowedTools: launch.allowedTools,
      sealed: launch.sealed, check: launch.check,
    });
    this.stopping = false;
    this.stopPromise = null;
    this.replacing = false;
    this.cutByStop = null;
    this.printed = resume ? '' : null;
    let p: PtyProcess;
    try {
      p = this.host.spawner({ file: claudeFile, args, cwd: this.info.cwd, env, cols: this.info.cols, rows: this.info.rows });
    } catch (e) {
      throw new Error(`could not start ${claudeFile}: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.pty = p;
    this.startedAt = performance.now();
    // What the old process asked and drew is nothing of the new one's: its menu would refuse the prompt that carries the work on.
    this.questions = new Questions();
    this.stands = new Stands();
    this.hers.starts();
    this.trust.starts(trusted);
    this.mirror.write(WIPE);
    this.set({ ...this.uncovered(), state: 'spawning', gate: null, pid: p.pid, exitCode: null, pendingPermission: null });
    p.onData((d) => {
      if (this.printed !== null && this.pty === p) this.printed = (this.printed + d).slice(0, 4096);
      this.mirror.write(d);
      this.scheduleClassify();
    });
    p.onExit((e) => {
      if (this.pty !== p) return;
      this.pty = null;
      this.words?.over();
      this.notes.ended();
      // It exited by itself (/exit, a crash): the session is over and nobody can reach what it left running,
      // so that goes too, as on a stop. (A stop does this itself, with a fresher view of the tree.)
      if (!this.stopping) terminateTree(p.pid, { known: this.knownTree, rootExited: true }).catch(() => undefined);
      this.knownTree = [];
      const refused = this.stopping || exitCodeOf(e) !== 1 ? null : resumeRefused(this.printed ?? '');
      if (refused && this.host.again(this, refused)) return;
      ended(e);
    });
    const ended = (e: Parameters<typeof exitCodeOf>[0]) => {
      this.untold = this.replacing ? () => { ended(e); } : null;
      if (this.replacing) { this.waiters.notify(); return; } // its state stays, for the start that follows; who waits for this claude need not
      this.typing.stopped();
      const exitCode = exitCodeOf(e);
      this.set({ ...this.uncovered(), state: 'exited', exitCode, pid: null, pendingPermission: null });
      this.host.event(this, 'session.exited', { exitCode, requested: this.stopping });
      this.host.exited(this);
    };
    this.host.event(this, 'session.started', { resume, pid: p.pid, accountId: this.info.accountId });
    // Told once a move, whatever made it, and as it starts: nothing was sent yet (ADR-036). The daemon asked whom the account is logged in as just before.
    const { account, email } = this.host.loginFor(this.info.accountId), before = this.login;
    this.login = email ?? before;
    if (resume && before && this.login !== before) this.host.event(this, 'session.login.changed', { account });
  }

  /**
   * Stops the process and everything it started. Idempotent: a second call joins the stop under way.
   * A kill always wins over a replace (handoff, node shutdown) already in progress, never the other way
   * round, so a session the owner stopped is never brought back by a concurrent handoff: also where its claude has ended
   * already, and what that one started is still being ended. Rejects when the process still
   * runs once the stop is over: the session stays as it is, and another stop tries again.
   */
  stop(opts: { replacing?: boolean } = {}): Promise<void> {
    const p = this.pty;
    if (!opts.replacing) this.typing.stopped();
    if (!p) {
      if (!opts.replacing) { this.replacing = false; this.untold?.(); }
      return this.stopPromise ?? Promise.resolve();
    }
    if (this.stopping && this.stopPromise) {
      if (!opts.replacing && this.replacing) { this.replacing = false; this.host.changed(this); } // (saved now, as below)
      return this.stopPromise;
    }
    this.cutByStop = opts.replacing ? this.cut : null;
    this.stopping = true;
    this.replacing = !!opts.replacing;
    if (!opts.replacing) this.host.changed(this); // saved now: should the node die before it is over, nothing goes on
    this.waiters.notify(); // an Enter that is still held never comes (held-enter.ts)
    this.stopPromise = stopPty(p).catch(() => p.exit).then((exit) => {
      if (exit) return;
      this.outlived = p;
      this.stopPromise = null;
      if (this.handingOff) this.replacing = false; // nothing takes its place now: if it ends after all, that is shown
      throw new Error(`the stop failed: its claude is still running on this computer (process ${p.pid})`);
    });
    return this.stopPromise;
  }

  /**
   * What the memory limit counts (O-12): its claude, or its place between the two claudes of a handoff (pid -1: none),
   * since it comes back whatever started meanwhile. Null for one that exited, also while it is handed over. A hidden one
   * (a usage check, a reader) gives no name: nobody sees it in a list of sessions. `outlived`: its stop failed, and it runs on.
   */
  get place(): { id: string; name: string | null; pid: number; startedAt: number; outlived: boolean } | null {
    if (!this.pty && !(this.handingOff && this.info.state !== 'exited')) return null;
    return { id: this.id, name: this.info.role === 'probe' ? null : this.info.name, pid: this.pty?.pid ?? -1, startedAt: this.startedAt, outlived: this.pty !== null && this.pty === this.outlived };
  }

  /** True once stop() was called without replacing (the owner, or the supervisor, ended the session). */
  get killRequested(): boolean { return this.stopping && !this.replacing; }
  /** Tells whether, since this was called, it was stopped for good or its claude ended and no other took its place: also where one runs there again. */
  overSince(): () => boolean { return this.typing.overSince(); }

  /**
   * What the node's end would cut of its work now (cut.ts). Once its claude is being ended for that, what was at work as the stop began: a
   * claude that goes away closes its dialog and its turn, which says nothing of the work.
   */
  get cut(): Cut | null {
    if (this.stopping && this.replacing) return this.cutByStop;
    return cutOf(this.base.state, { killed: this.killRequested, workedAt: this.workedAt, stopKeyAt: this.typing.stopKeyAt, spinner: this.lastClass?.busy === true });
  }

  /** Records that the process could not be (re)started. */
  failed(reason: string, error: string): void {
    this.set({ ...this.uncovered(), state: 'exited', pid: null, exitCode: null, pendingPermission: null, gate: null });
    this.host.event(this, 'session.start.failed', { reason, error });
    this.untold = null;
    this.typing.stopped();
  }

  set(patch: Partial<SessionInfo>): void {
    const prev = this.info.state, at = now(), turned = patch.state !== undefined && patch.state !== prev;
    this.info = { ...this.info, ...patch, updatedAt: at, ...(turned ? { stateAt: this.idle.turned(this.info, patch.state!, at, this.handingOff) } : {}) };
    if (turned) {
      this.stateChangedAt = Date.now();
      this.host.event(this, 'session.state', { from: prev, to: patch.state });
    }
    this.host.changed(this);
    this.waiters.notify();
  }

  waitFor(pred: (s: SessionInfo) => boolean, timeoutMs: number): Promise<boolean> {
    return this.waiters.wait(() => pred(this.info), timeoutMs);
  }

  // ------------------------------------------------------------------ control (typing.ts)
  write(data: string, opts: { human?: boolean } = {}): void { this.typing.write(data, opts); }
  interrupt(): void { this.typing.interrupt(); }
  answerPermission(choice: number, asked?: Asked): Promise<void> { return this.typing.answerPermission(choice, asked); }
  submit(text: string, only?: Parameters<Typing['submit']>[1]): Promise<RpcResults['session.submit']> { return this.typing.submit(text, only); }
  /** A spawn's first prompt (first-prompt.ts). Until its session took those words, whoever sent them, `info.firstPrompt` holds it, and why it did not go in once that is so: what everyone reads of it, and what is saved. */
  async promptWhenReady(prompt: string, hers = false, limitMs?: number): Promise<void> {
    const waits = () => { this.set({ firstPrompt: { text: prompt, why: null } }); };
    waits();
    const unsent = await this.typing.promptWhenReady(prompt, hers, limitMs, waits);
    if (!this.disposed && (unsent || this.info.firstPrompt)) this.set({ firstPrompt: unsent && { text: prompt, ...unsent } });
  }

  resize(cols: number, rows: number): void {
    this.pty?.resize(cols, rows);
    this.mirror.resize(cols, rows);
    if (cols !== this.info.cols || rows !== this.info.rows) { this.questions.resized(Date.now()); this.scheduleClassify(); }
    this.set({ cols, rows });
  }

  async screen(scrollback = false): Promise<string> {
    await this.mirror.flush();
    return this.mirror.screenText({ scrollback });
  }

  // ------------------------------------------------------------------ signals
  handleHook(p: Record<string, unknown>): void {
    if (this.words?.took(p)) return;
    const o = hookOutcome(this.base, p, this.host.hubReadsWhole(), !this.typing.wroteTag);
    if (!o) return;
    this.conversations.heard(p, () => this.host.configDirFor(this.info.accountId));
    if (p.hook_event_name === 'SessionStart') this.printed = null;
    if (this.extras.sealed) this.answer = sealOutcome(o) ?? this.answer;
    if (o.patch?.state === 'busy') this.workedAt = Date.now();
    if (p.hook_event_name === 'Stop' && this.cutByStop === 'turn') this.cutByStop = null; // it had just finished
    if (o.promptTaken) {
      const prompt = typeof p.prompt === 'string' ? p.prompt : '', first = this.info.firstPrompt;
      this.notes.took(prompt);
      this.trust.passed();
      if (first && holdsWords(promptWords(prompt), promptWords(pasteable(first.text)))) o.patch = { ...o.patch, firstPrompt: null };
    }
    if (o.clearedLimit !== null) this.wentOnAfter(o.clearedLimit);
    if (o.promptTaken || o.turnEnded || o.patch?.state === 'busy') this.untried = false;
    this.questions.hook(o, Date.now());
    const patch = this.withCard(o.patch ?? {});
    if (Object.keys(patch).length) this.set(patch);
    if (o.limited !== null) this.markLimited(this.sealed ? NO_WORDS : o.limited, new Date(Date.now() - HOOK_COMES_MS).toISOString());
    // What the screen says of a question may draw nothing new: look again, or nobody is shown it, or it is never over.
    if (this.lastClass?.menu || this.info.state === 'awaiting-permission') this.scheduleClassify();
    this.host.event(this, `hook.${String(p.hook_event_name)}`, { ...o.data, ...this.words?.before(p) });
  }

  /** `patch`, and over the state it says what the session asks: while a question waits, it waits for that. */
  private withCard(patch: Partial<SessionInfo>): Partial<SessionInfo> {
    const { state = this.base.state, ...rest } = patch, was = this.info.pendingPermission ?? null;
    const card = state === 'busy' || state === 'idle' || state === 'awaiting-permission' ? this.questions.card : null;
    if (card) return this.covered(this.info.state === 'awaiting-permission' && was === card ? rest : { ...rest, state: 'awaiting-permission', pendingPermission: card });
    return this.covered({ ...patch, ...(state === 'awaiting-permission' ? { state: this.questions.next } : {}), ...(was ? { pendingPermission: null } : {}) });
  }

  /** `patch`, and over the state it says the question that stands in its terminal with no card (stands.ts), at a prompt and at work: it waits for that. As that is over, the state under it is told again. */
  private covered(patch: Partial<SessionInfo>): Partial<SessionInfo> {
    const state = patch.state ?? this.base.state, asks = ['idle', 'busy', 'spawning'].includes(state) ? this.stands.asks : null;
    if (!asks && this.under === null) return patch;
    this.under = asks ? state : null;
    const next: Partial<SessionInfo> = { ...patch, ...(asks ? { state: 'gate', ...asks } : { state, gate: patch.gate ?? null, otherFolder: undefined }) };
    for (const k of ['state', 'gate', 'otherFolder'] as const) if (next[k] === this.info[k]) delete next[k]; // nothing is told again at every look
    return next;
  }
  /** What a state that is said whatever stands there takes back of it. */
  private uncovered(): Partial<SessionInfo> { const was = this.under; this.under = null; return was === null ? {} : { gate: null, otherFolder: undefined }; }

  hookLost(): void {
    this.questions.lost(Date.now());
    this.host.event(this, 'hook.lost', {});
  }

  handleStatusline(j: Record<string, unknown>): void {
    const u = usageFromStatusline(j);
    if (u) this.host.usage(this, u);
  }

  markLimited(message: string, since: string | null = null): void {
    const { state, limitHit: told } = this.info, { limitHit, news } = limitedBy(told, message, now(), since);
    if (!news && state === 'limited' && told?.message === limitHit.message) return;
    if (news && told) this.wentOnAfter(told.message);
    this.set({ ...this.uncovered(), state: 'limited', limitHit, pendingPermission: null });
    if (news) this.host.limit(this, message);
  }

  // ------------------------------------------------------------------ screen classification
  /**
   * The owner accepted a start's question whether to trust its folder from the Fleet UI: answered as a handoff's is (trust.ts), once. Refused where the screen, looked at in that
   * moment, does not ask it: answered already, or another folder is asked about, which is not the one the button names.
   */
  async trustFolder(): Promise<void> {
    await this.classify();
    const refused = this.lastClass?.gate === 'trust' ? this.trust.accept(Date.now()) : this.lastClass?.trusts ? TRUSTS : 'It is not asking whether to trust its folder: look at what it asks now';
    if (refused) throw new Error(refused);
    this.scheduleClassify();
  }

  private scheduleClassify(): void {
    if (this.classifyTimer || this.disposed) return;
    this.classifyTimer = setTimeout(() => { this.classifyTimer = null; void this.classify(); }, 120);
  }

  /** The screen as last read. */
  get lastClass(): ScreenClass | null { return this.questions.screen; }

  private async classify(): Promise<void> {
    const p = this.pty;
    await this.mirror.flush();
    // «Weekly limit reached» in somebody's message is not Claude Code's notice.
    if (this.disposed || (this.sealed && this.typing.given)) return;
    const text = this.mirror.screenText();
    const c = classifyScreen(text);
    if (this.questions.see(c, Date.now())) setTimeout(() => this.scheduleClassify(), DIALOG_GONE_MS);
    const again = this.stands.see(c, this.notes.inputAt, Date.now());
    if (this.standsTimer) clearTimeout(this.standsTimer);
    this.standsTimer = again === null ? null : setTimeout(() => this.scheduleClassify(), again);
    if (this.untried && c.limit !== null) this.wentOnAfter(c.limit);
    if (this.base.state === 'busy' && this.cut === null) this.words?.stopped(); // no hook tells of it
    const { patch: seen, limited } = screenOutcome(this.base, this.extras.check ? { ...c, limit: null } : c, this.pastLimits); // (of a check its panel speaks)
    if (limited !== null) this.markLimited(limited);
    const patch = this.withCard(seen);
    // Whether to trust its folder: Fleet's own scratch dirs always, else on the one yes this start may give (trust.ts).
    if (c.box && p !== null && this.pty === p) this.trust.passed();
    const trust = c.gate === 'trust' ? this.trust.key(this.info.role, text, Date.now()) : null;
    if (trust) {
      if (trust.used) this.host.event(this, 'session.trust.auto', { reason: trust.used });
      this.pty?.write(trust.key);
      setTimeout(() => this.scheduleClassify(), 700);
    }
    const t = Date.now();
    if (t - this.lastPreviewAt > 800 || Object.keys(patch).length) {
      this.lastPreviewAt = t;
      if (!this.extras.sealed) patch.preview = this.mirror.preview(12);
    } else {
      setTimeout(() => this.scheduleClassify(), 900);
    }
    if (Object.keys(patch).length) this.set(patch);
    else this.waiters.notify(); // a dialog that came or went is news even where the state stays
    this.notes.looked(); // a note that stands nowhere any more is not out, though no prompt asks now (note.ts)
  }

  /** The limit notices it went on after, the last one last: they stay in its conversation, which a start draws again, and screenOutcome tells only another one. */
  private readonly past: Set<string>;
  get pastLimits(): string[] { return [...this.past]; }
  /** (What is set after this has them saved.) */
  private wentOnAfter(notice: string): void {
    this.past.delete(notice);
    this.past.add(notice);
    if (this.past.size > PAST_LIMITS) this.past.delete(this.pastLimits[0]);
  }

  /** It goes on without a prompt (`clearLimit`), and no hook told of a turn since: no limit was hit there yet, so any notice on its screen is an old one. */
  private untried = false;

  /** It goes on without a prompt (a handoff, a revive): the notice it stopped at is an old one from here on, also one that was never read, or never told in those words. */
  clearLimit(): void {
    if (this.info.limitHit) this.wentOnAfter(this.info.limitHit.message);
    this.untried = true;
    this.set({ limitHit: null });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.typing.stopped(); // (tells all who wait: a first prompt waits for nothing any more)
    for (const t of [this.classifyTimer, this.standsTimer]) if (t) clearTimeout(t);
    this.classifyTimer = this.standsTimer = null;
    this.mirror.dispose();
  }
}
