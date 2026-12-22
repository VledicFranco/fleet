// One Claude Code process in a PTY, with its screen mirror and its state (RFC §4.1): start and resume, a stop that
// takes everything it started along, prompts as bracketed pastes acknowledged by UserPromptSubmit, and the state
// machine (signals.ts, and questions.ts for what it asks) fed by hooks and by the screen classifier. The trust gate is
// answered only on the owner's word.
import fs from 'node:fs';
import path from 'node:path';
import type { Asked, RpcResults, SessionInfo, Usage } from '@fleet/protocol';
import { bracketedPaste, KEYS, pasteable, typedKeys } from '@fleet/protocol';
import { TerminalMirror, stopPty, terminateTree, type PtyProcess, type PtySpawner, type ProcInfo } from '@fleet/terminal';
import { buildClaudeArgs, buildClaudeEnv, buildSessionSettings, classifyScreen, findExecutable, usageFromStatusline, type ScreenClass } from '@fleet/claude';
import { Waiters, now, secret, sleep } from '../util.ts';
import type { LaunchExtras, ResolvedLaunch } from './launch.ts';
import { NoteGuard, TURN_MS } from './note.ts';
import { answerKeys, DIALOG_GONE_MS, Questions } from './questions.ts';
import { exitCodeOf, hookOutcome, screenOutcome, sealOutcome } from './signals.ts';

/** How long the Enter of a prompt waits for the prompt box once nothing is asked any more. */
const HELD_ENTER_MS = 10 * 60_000;
/** How long an answer waits for a dialog whose hook came before it was drawn. */
const DRAWN_MS = 2000;
/** What a process that ended can leave on a screen: the other screen of a full-screen program, colours, a scroll region, its last picture. */
const WIPE = '\x1b[?1049l\x1b[m\x1b[r\x1b[2J\x1b[H';

/** The trust dialog's cursor (❯) is on the accept option. */
const TRUST_YES_SELECTED = /❯\s*(?:\d\.\s*)?Yes, I trust this folder/;

export interface SessionHost {
  claudeBin: string;
  dataDir: string;
  hookBaseUrl: () => string;
  spawner: PtySpawner;
  configDirFor(accountId: string): string;
  chainStatuslineFor(accountId: string): string | null;
  changed(s: ManagedSession): void;
  event(s: ManagedSession, kind: string, data: Record<string, unknown>): void;
  /** The hub on the current link reads a long prompt's `whole` (its welcome says `digest`): only such a hub is sent it. */
  hubReadsWhole(): boolean;
  usage(s: ManagedSession, u: Usage): void;
  limit(s: ManagedSession, message: string): void;
  exited(s: ManagedSession): void;
  /** What a start runs with, from the saved extras: the browser's MCP server and the vault grant added (ADR-010). */
  launch(extras: LaunchExtras): ResolvedLaunch;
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
  private lastPreviewAt = 0;
  /** Whether a note of Fleet's may go in now, and whether one is on its way (note.ts). */
  private readonly notes = new NoteGuard({ mirror: () => this.mirror, info: () => this.info, sealed: () => this.sealed, look: () => this.classify(),
    wait: (until, ms) => this.waiters.wait(until, ms), changed: () => this.waiters.notify() });
  /** A sealed session was given its text: from then on its screen shows other people's words, and only hooks count. */
  private given = false;
  private lastAutoTrust = 0;
  private stopping = false;
  private outlived: PtyProcess | null = null; // the claude whose stop is over: on Windows it runs on (`place`)
  private stopPromise: Promise<void> | null = null;
  /** Set when the process is being replaced (handoff, node shutdown) so exit doesn't mark the session exited. */
  private replacing = false;
  private disposed = false;
  /** What this claude has started, as of the daemon's last process scan (pid + command line). */
  knownTree: ProcInfo[] = [];
  get lastHumanInputAt(): number { return this.notes.inputAt; } // a node update waits for typing too (daemon/update.ts)
  /** When its state last changed: a turn that just ended may have a prompt queued behind it (a node update waits). */
  stateChangedAt = Date.now();
  /** A handoff to another account is under way (the daemon's): a second one is refused, and a node update waits. */
  handingOff = false;
  /**
   * Accept the folder-trust gate once. Set on handoff: trust is stored per CLAUDE_CONFIG_DIR, so the
   * target account asks again for a folder the owner already trusted on the source account.
   */
  autoTrustOnce = false;
  /** A sealed session's last whole answer; any other's is in info.lastMessage. */
  answer: string | null = null;
  private autoTrustReason = 'folder already trusted by the owner on the previous account';

  constructor(private readonly host: SessionHost, public info: SessionInfo, private extras: LaunchExtras = {}) {
    this.mirror = new TerminalMirror(info.cols, info.rows);
  }

  get id(): string { return this.info.id; }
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
   * Starts (or restarts, e.g. after handoff) the claude process. resume=true uses --resume <id>.
   * Throws with a readable reason if it cannot start (node-pty itself would only report "exited 1").
   */
  start(resume: boolean): void {
    if (this.disposed) throw new Error('session was removed');
    if (this.pty) throw new Error('session is already running');
    let cwdOk = false;
    try { cwdOk = fs.statSync(this.info.cwd).isDirectory(); } catch { /* missing */ }
    if (!cwdOk) throw new Error(`working directory no longer exists: ${this.info.cwd}`);
    const launch = this.host.launch(this.extras);
    const env = buildClaudeEnv(process.env, this.host.configDirFor(this.info.accountId), launch.env);
    // The PATH the child gets (Windows usually spells it Path).
    const childPath = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1];
    const claudeFile = findExecutable(this.host.claudeBin, childPath);
    if (!claudeFile) {
      const hint = process.platform === 'win32' ? " to Claude Code's .exe; an npm .cmd or sh shim is refused" : '';
      throw new Error(`claude binary not found: ${this.host.claudeBin} (set FLEET_CLAUDE_BIN${hint})`);
    }
    fs.mkdirSync(this.dir, { recursive: true });
    const base = this.host.hookBaseUrl();
    const settingsFile = path.join(this.dir, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify(buildSessionSettings({
      hookUrl: `${base}/hook/${this.id}`,
      statuslineUrl: `${base}/statusline/${this.id}`,
      secret: this.secret,
      nodeBin: process.execPath,
      chainStatusline: this.host.chainStatuslineFor(this.info.accountId),
    }), null, 1));
    let mcpConfigFile: string | undefined;
    if (launch.mcpConfig) {
      mcpConfigFile = path.join(this.dir, 'mcp.json');
      fs.writeFileSync(mcpConfigFile, JSON.stringify(launch.mcpConfig, null, 1), { mode: 0o600 });
    }
    const args = buildClaudeArgs({
      sessionId: this.id,
      resume,
      name: this.info.name,
      model: this.info.model,
      permissionMode: this.info.permissionMode,
      settingsFile,
      mcpConfigFile,
      appendSystemPrompt: launch.appendSystemPrompt,
      allowedTools: launch.allowedTools,
      sealed: launch.sealed,
    });
    this.stopping = false;
    this.stopPromise = null;
    this.replacing = false;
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
    this.mirror.write(WIPE);
    this.set({ state: 'spawning', gate: null, pid: p.pid, exitCode: null, pendingPermission: null });
    p.onData((d) => { this.mirror.write(d); this.scheduleClassify(); });
    p.onExit((e) => {
      if (this.pty !== p) return;
      this.pty = null;
      this.notes.ended();
      // It exited by itself (/exit, a crash): the session is over and nobody can reach what it left running,
      // so that goes too, as on a stop. (A stop does this itself, with a fresher view of the tree.)
      if (!this.stopping) terminateTree(p.pid, { known: this.knownTree, rootExited: true }).catch(() => undefined);
      this.knownTree = [];
      if (this.replacing) return;
      const exitCode = exitCodeOf(e);
      this.set({ state: 'exited', exitCode, pid: null, pendingPermission: null });
      this.host.event(this, 'session.exited', { exitCode, requested: this.stopping });
      this.host.exited(this);
    });
    this.host.event(this, 'session.started', { resume, pid: p.pid, accountId: this.info.accountId });
  }

  /**
   * Stops the process and everything it started. Idempotent: a second call joins the stop under way.
   * A kill always wins over a replace (handoff, node shutdown) already in progress, never the other way
   * round, so a session the owner stopped is never brought back by a concurrent handoff.
   */
  stop(opts: { replacing?: boolean } = {}): Promise<void> {
    const p = this.pty;
    if (!p) return Promise.resolve();
    if (this.stopping && this.stopPromise) {
      if (!opts.replacing) this.replacing = false;
      return this.stopPromise;
    }
    this.stopping = true;
    this.replacing = !!opts.replacing;
    this.waiters.notify(); // an Enter that is still held never comes (pressWhenFree)
    const over = () => { this.outlived = p; };
    this.stopPromise = stopPty(p).then(over, over);
    return this.stopPromise;
  }

  /**
   * What the memory limit counts (O-12): its claude, or its place between the two claudes of a handoff (pid -1: none),
   * since it comes back whatever started meanwhile. Null for one that exited, also while it is handed over. A hidden one
   * (a usage check, a reader) gives no name: nobody sees it in a list of sessions. `outlived`: its stop is over, and it runs on.
   */
  get place(): { id: string; name: string | null; pid: number; startedAt: number; outlived: boolean } | null {
    if (!this.pty && !(this.handingOff && this.info.state !== 'exited')) return null;
    return { id: this.id, name: this.info.role === 'probe' ? null : this.info.name, pid: this.pty?.pid ?? -1, startedAt: this.startedAt, outlived: this.pty !== null && this.pty === this.outlived };
  }

  /** True once stop() was called without replacing (the owner, or the supervisor, ended the session). */
  get killRequested(): boolean { return this.stopping && !this.replacing; }

  /** Records that the process could not be (re)started. */
  failed(reason: string, error: string): void {
    this.set({ state: 'exited', pid: null, exitCode: null, pendingPermission: null, gate: null });
    this.host.event(this, 'session.start.failed', { reason, error });
  }

  set(patch: Partial<SessionInfo>): void {
    const prev = this.info.state;
    const at = now(), turned = patch.state !== undefined && patch.state !== prev;
    this.info = { ...this.info, ...patch, updatedAt: at, ...(turned ? { stateAt: at } : {}) };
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

  // ------------------------------------------------------------------ control
  write(data: string, opts: { human?: boolean } = {}): void {
    if (!this.pty) throw new Error('session is not running');
    this.notes.keys(opts.human === true && typedKeys(data) !== ''); // what xterm sends by itself (focus, the mouse) is no key typed there
    this.pty.write(data); // at once, the owner's too, also while a prompt of Fleet's goes in: never held (docs/spec.md «Submitting a prompt»)
  }

  /**
   * Types a choice into the permission dialog that is open. Never blind: with none open the digit would land in the prompt, and
   * with another one open the owner would allow what they never read.
   */
  async answerPermission(choice: number, asked?: Asked): Promise<void> {
    // Judged against the card the caller saw: a dialog that takes its place meanwhile is another one's.
    asked ??= this.info.pendingPermission ?? undefined;
    await this.classify();
    await this.waiters.wait(() => this.lastClass?.menu === true || this.info.state !== 'awaiting-permission', DRAWN_MS);
    const settle = this.questions.settlesIn(Date.now());
    if (settle > 0) { await sleep(settle); await this.classify(); }
    const refused = this.info.state === 'awaiting-permission' ? this.questions.refusesAnswer(asked, Date.now()) : 'It asks for nothing now';
    if (refused) throw new Error(refused);
    this.write(answerKeys(choice, this.lastClass?.options ?? []));
    this.questions.answer(choice !== 3, Date.now());
  }

  /** Why nothing may be typed into it, as last read. */
  private asking(): string | null { return this.questions.refusesPrompt(this.info); }

  /** Whether an Enter can do no more than send what stands in the prompt, as last read. A sealed one can ask nothing, and is not read. */
  private enterIsSafe(): boolean {
    return !this.asking() && (this.sealed || this.lastClass?.box === true);
  }

  /** The screen as it is this moment, not as it was when it was last read: what is typed next must not answer a question. */
  private async asks(): Promise<string | null> {
    await this.classify();
    return this.asking();
  }

  /**
   * The Enter of words that stand in `p`'s prompt while a question is open: pressed once the prompt box is back, which is looked at
   * again just before, and into `p` alone (after a handoff another process runs here, and those words are not in its prompt).
   */
  private async pressWhenFree(p: PtyProcess): Promise<void> {
    let until = Date.now() + HELD_ENTER_MS;
    const gone = () => this.pty !== p || this.stopping || this.disposed;
    do {
      await this.classify();
      if (this.enterIsSafe() && !gone()) { p.write(KEYS.enter); return; }
      // Never given up beside the question: the words would stay in the prompt and go in with whatever is typed there next.
      if (this.asking()) until = Date.now() + HELD_ENTER_MS;
    } while (!gone() && (await this.waiters.wait(() => gone() || this.enterIsSafe(), until - Date.now()) || this.asking()));
    // Whoever sent it was told never to send it again: this is all that says it never arrived.
    this.host.event(this, 'session.submit.undelivered', { reason: gone() ? 'its claude stopped before the question was answered' : `its prompt box was not seen again for ${HELD_ENTER_MS / 60_000} minutes` });
  }

  /**
   * Types the prompt, then sends Enter separately (spike C5); waits for UserPromptSubmit as the ack. Refused while Claude Code
   * asks something (promptRefusal): the question stays open and the words stay with whoever wrote them. `emptyBox`: a note of
   * Fleet's (session.note), refused unless its box is empty (note.ts), looked at last in the same step as the paste. Any other is on its
   * way from its start, so no note slips in, and first waits for its turn, or is refused (note.ts, inTurn): one at a time, never one prompt with another.
   * `wait: false`: refused at once where it is not its turn, nothing typed: its sender may lose the right to prompt it while it waits.
   */
  async submit(text: string, only: { emptyBox?: boolean; wait?: boolean } = {}): Promise<RpcResults['session.submit']> {
    if (only.emptyBox) {
      await this.notes.firstLook();
      const p = await this.typable(), refused = this.notes.refusal();
      if (refused) throw new Error(refused);
      return this.typeIn(p, text, true);
    }
    return this.notes.inTurn(() => this.asking() !== null, () => this.typable(), (p) => this.typeIn(p, text, false), only.wait === false ? 0 : TURN_MS);
  }

  /** Its process, if nothing is asked by the screen as it is this moment; throws why not. */
  private async typable(): Promise<PtyProcess> {
    const open = await this.asks(), p = this.pty;
    if (!p) throw new Error('session is not running');
    if (open) throw new Error(open);
    return p;
  }

  /** The paste (of a note of Fleet's: `note`), its Enter and the wait for it to be taken; typed (note.ts) until it is in, or queued. Nothing in it throws. */
  private async typeIn(p: PtyProcess, text: string, note: boolean): Promise<RpcResults['session.submit']> {
    const sent = pasteable(text), take = this.notes.watch(sent), taken = take.taken; // by its own UserPromptSubmit alone (note.ts)
    const wasLimited = this.info.state === 'limited', working = this.info.state === 'busy';
    const settled = () => taken() || this.info.state === 'exited' || (!wasLimited && this.info.state === 'limited');
    // Nothing below may throw once the text is pasted: the hub reads an error answer as "not typed" and offers the
    // suggestion again (hub errors.ts, unsent). All of it goes to the process that got the words, and is nothing once that ended.
    // Always a bracketed paste: if the TUI is busy (startup, MCP init) it may read the text and the Enter in one
    // chunk; without paste markers it would treat the whole thing as a paste and turn the Enter into a newline.
    this.given = true;
    if (note) this.notes.pasted(sent);
    const typed = this.notes.typed(), pastedAt = Date.now();
    p.write(bracketedPaste(text));
    try {
      await sleep(250);
      const queued = await this.notes.queuing(pastedAt); // at work: once its box shows them, 2 s at most, as only then where its Enter sends them shows
      if (await this.asks() && this.pty === p) {
        // A question opened in that moment: the Enter waits until it is answered. (A box that is only not recognised holds nothing back here,
        // or a new Claude Code could stop every prompt.)
        void this.pressWhenFree(p).finally(this.notes.typed(true));
        return { accepted: false, queued: true };
      }
      const entered = take.entered();
      p.write(KEYS.enter);
      let behind = false; // seen behind another prompt that took its turn: its box drawn without its words while it waits
      await this.waiters.wait(() => { behind ||= take.others() && this.notes.boxWithout(); return settled() || queued(); }, 4000);
      const inQueue = !settled() && queued();
      if (inQueue) { typed(); await this.waiters.wait(settled, entered + 4000 - Date.now()); }
      const swallowed = () => !inQueue && !settled() && this.pty === p && this.info.state === 'idle';
      if (swallowed()) await this.classify();
      if (swallowed() && this.enterIsSafe()) {
        // Still idle, no UserPromptSubmit: confirm once more. In an empty prompt box an Enter is a no-op; in what the first one opened
        // (/resume) it would take the marked entry.
        this.host.event(this, 'session.submit.retry', {});
        take.entered();
        p.write(KEYS.enter);
        await this.waiters.wait(settled, 6000);
      }
      if (taken()) return { accepted: true };
      // Typed while it works, or behind another prompt that took its turn, its box seen without its words then or now (its Enter
      // went into no dialog): it stands in Claude Code's own queue, also when a question of that turn came meanwhile.
      const other = working || inQueue || behind || (take.others() && (await this.classify(), this.notes.boxWithout()));
      return { accepted: false, ...(other && (this.info.state === 'busy' || this.info.state === 'awaiting-permission') ? { queued: true } : {}) };
    } finally { typed(); }
  }

  /** A spawn's first prompt (SpawnParams.prompt), typed once the session is idle. */
  promptWhenReady(prompt: string): Promise<void> { return this.notes.carrying(() => this.promptOnceIdle(prompt), true); }

  private async promptOnceIdle(prompt: string): Promise<void> {
    const ok = await this.waitFor((i) => i.state === 'idle', 5 * 60_000);
    if (!ok) { this.host.event(this, 'session.initial-prompt.skipped', { reason: 'session never became idle' }); return; }
    await sleep(300);
    const r = await this.submit(prompt).catch(() => ({ accepted: false }));
    this.host.event(this, 'session.initial-prompt', { accepted: r.accepted });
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
    const o = hookOutcome(this.info, p, this.host.hubReadsWhole());
    if (!o) return;
    if (this.extras.sealed) this.answer = sealOutcome(o) ?? this.answer;
    if (o.promptTaken) this.notes.took(typeof p.prompt === 'string' ? p.prompt : '');
    if (o.clearedLimit !== null) this.clearedLimitMessage = o.clearedLimit;
    this.questions.hook(o, Date.now());
    const patch = this.withCard(o.patch ?? {});
    if (Object.keys(patch).length) this.set(patch);
    if (o.limited !== null) this.markLimited(this.sealed ? 'Usage limit reached' : o.limited);
    // What the screen says of a question may draw nothing new: look again, or nobody is shown it, or it is never over.
    if (this.lastClass?.menu || this.info.state === 'awaiting-permission') this.scheduleClassify();
    this.host.event(this, `hook.${String(p.hook_event_name)}`, o.data);
  }

  /** `patch`, and over the state it says what the session asks: while a question waits, it waits for that. */
  private withCard(patch: Partial<SessionInfo>): Partial<SessionInfo> {
    const { state = this.info.state, ...rest } = patch, was = this.info.pendingPermission ?? null;
    const card = state === 'busy' || state === 'idle' || state === 'awaiting-permission' ? this.questions.card : null;
    if (card) return this.info.state === 'awaiting-permission' && was === card ? rest : { ...rest, state: 'awaiting-permission', pendingPermission: card };
    return { ...patch, ...(state === 'awaiting-permission' ? { state: this.questions.next } : {}), ...(was ? { pendingPermission: null } : {}) };
  }

  hookLost(): void {
    this.questions.lost(Date.now());
    this.host.event(this, 'hook.lost', {});
  }

  handleStatusline(j: Record<string, unknown>): void {
    const u = usageFromStatusline(j);
    if (u) this.host.usage(this, u);
  }

  markLimited(message: string): void {
    if (this.info.state === 'limited' && this.info.limitHit?.message === message) return;
    this.set({ state: 'limited', limitHit: { at: now(), message }, pendingPermission: null });
    this.host.limit(this, message);
  }

  // ------------------------------------------------------------------ screen classification
  /**
   * The owner accepted the folder-trust question from the Fleet UI. Answered through the same verified
   * path as handoffs: Enter is pressed only once "Yes, I trust this folder" is the highlighted option.
   */
  trustFolder(): void {
    if (this.info.gate !== 'trust') throw new Error('this session is not asking to trust a folder');
    this.autoTrustOnce = true;
    this.autoTrustReason = 'accepted by the owner in Fleet';
    this.scheduleClassify();
  }

  private scheduleClassify(): void {
    if (this.classifyTimer || this.disposed) return;
    this.classifyTimer = setTimeout(() => { this.classifyTimer = null; void this.classify(); }, 120);
  }

  /** The screen as last read. */
  get lastClass(): ScreenClass | null { return this.questions.screen; }

  private async classify(): Promise<void> {
    await this.mirror.flush();
    // «Weekly limit reached» in somebody's message is not Claude Code's notice.
    if (this.disposed || (this.sealed && this.given)) return;
    const text = this.mirror.screenText();
    const c = classifyScreen(text);
    if (this.questions.see(c, Date.now())) setTimeout(() => this.scheduleClassify(), DIALOG_GONE_MS);
    const { patch: seen, limited } = screenOutcome(this.info, c, this.clearedLimitMessage);
    if (limited !== null) this.markLimited(limited);
    const patch = this.withCard(seen);
    // Fleet-owned scratch sessions (login/probe) run in dirs Fleet created: trust them automatically.
    // Handoffs carry the owner's earlier trust decision over to the new account (once).
    // Never press Enter blind: the dialog defaults to "No, exit" and an early keystroke can be dropped while
    // it mounts. Move down until "Yes, I trust this folder" is the highlighted line, then confirm.
    if (c.gate === 'trust' && (this.info.role === 'login' || this.info.role === 'probe' || this.autoTrustOnce) && Date.now() - this.lastAutoTrust > 600) {
      this.lastAutoTrust = Date.now();
      if (TRUST_YES_SELECTED.test(text)) {
        if (this.autoTrustOnce) { this.autoTrustOnce = false; this.host.event(this, 'session.trust.auto', { reason: this.autoTrustReason }); this.autoTrustReason = 'folder already trusted by the owner on the previous account'; }
        this.pty?.write(KEYS.enter);
      } else {
        this.pty?.write(KEYS.down);
      }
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

  /** A limit notice stays on screen after the user moves on; screenOutcome re-triggers only on a new notice. */
  clearedLimitMessage: string | null = null;

  /** Called after handoff/new prompt: remember the old notice so the classifier doesn't re-fire on it. */
  clearLimit(): void {
    this.clearedLimitMessage = this.info.limitHit?.message ?? this.lastClass?.limit ?? null;
    this.set({ limitHit: null });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.waiters.notify();
    if (this.classifyTimer) clearTimeout(this.classifyTimer);
    this.classifyTimer = null;
    this.mirror.dispose();
  }
}
