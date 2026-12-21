// One Claude Code process in a PTY, with its screen mirror and its state (RFC §4.1): start and resume, a stop that
// takes everything it started along, prompts as bracketed pastes acknowledged by UserPromptSubmit, and the state
// machine (signals.ts) fed by hooks and by the screen classifier. The trust gate is answered only on the owner's word.
import fs from 'node:fs';
import path from 'node:path';
import type { SessionBrowser, SessionInfo, Usage } from '@fleet/protocol';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { TerminalMirror, stopPty, terminateTree, type PtyProcess, type PtySpawner, type ProcInfo } from '@fleet/terminal';
import { buildClaudeArgs, buildClaudeEnv, buildSessionSettings, classifyScreen, findExecutable, usageFromStatusline, type ScreenClass } from '@fleet/claude';
import { Waiters, now, secret, sleep } from '../util.ts';
import { exitCodeOf, hookOutcome, screenOutcome } from './signals.ts';

export interface SessionHost {
  claudeBin: string;
  dataDir: string;
  hookBaseUrl: () => string;
  spawner: PtySpawner;
  configDirFor(accountId: string): string;
  chainStatuslineFor(accountId: string): string | null;
  changed(s: ManagedSession): void;
  event(s: ManagedSession, kind: string, data: Record<string, unknown>): void;
  usage(s: ManagedSession, u: Usage): void;
  limit(s: ManagedSession, message: string): void;
  exited(s: ManagedSession): void;
  /** What a start runs with, from the saved extras: the browser's MCP server and the vault grant added (ADR-010). */
  launch(extras: LaunchExtras): ResolvedLaunch;
}

/**
 * A vault grant (ADR-010): `token` goes into this session's environment only, beside FLEET_VAULT_URL (built from the
 * node's own FLEET_HUB_URL); `names` into its prompt.
 */
export interface VaultGrant { token: string; names: string[] }

/** What a session is launched with beyond its account, as saved with it (state.json) for resumes and handoffs. */
export interface LaunchExtras {
  mcpConfig?: Record<string, unknown>;
  appendSystemPrompt?: string;
  allowedTools?: string[];
  /** Its browser (ADR-010): the host adds the `playwright` server at each start, built for the code that runs then. */
  browser?: SessionBrowser;
  vault?: VaultGrant;
}

/** One start's MCP config, prompt, allowed tools and the variables only this session gets. */
export interface ResolvedLaunch {
  mcpConfig?: Record<string, unknown>;
  appendSystemPrompt?: string;
  allowedTools?: string[];
  env: Record<string, string>;
}

export class ManagedSession {
  readonly mirror: TerminalMirror;
  /** Its hooks' bearer token, new at each start: a late hook of the process before says nothing of this one. */
  secret = secret();
  pty: PtyProcess | null = null;
  private waiters = new Waiters();
  private classifyTimer: NodeJS.Timeout | null = null;
  private lastPreviewAt = 0;
  private promptSubmits = 0;
  /** When Fleet last pressed a key on the trust question, on the clock that never steps back (performance.now): the wall clock can. */
  private lastAutoTrust = -Infinity;
  /** How often it was stopped for good: a start that had to wait compares it, so a stop meanwhile stands. */
  kills = 0;
  private stopping = false;
  private stopPromise: Promise<void> | null = null;
  /** Set when the process is being replaced (handoff, node shutdown) so exit doesn't mark the session exited. */
  private replacing = false;
  private disposed = false;
  /** What this claude has started, as of the daemon's last process scan (pid + command line). */
  knownTree: ProcInfo[] = [];
  lastHumanInputAt = 0;
  /** When its state last changed: a turn that just ended may have a prompt queued behind it (a node update waits). */
  stateChangedAt = Date.now();
  /** A handoff to another account is under way (the daemon's): a second one is refused, and a node update waits. */
  handingOff = false;
  /**
   * Accept the folder-trust gate once. Set on handoff: trust is stored per CLAUDE_CONFIG_DIR, so the
   * target account asks again for what the owner already trusted on the source account. It lasts until
   * its first hook: the question only comes before any, and an account that trusts the folder never asks.
   */
  autoTrustOnce = false;
  /** A hook of this process came (SessionStart is the first, and can be lost): from here on, a trust question on the screen is text somebody quoted. */
  private started = false;
  private autoTrustReason = 'folder already trusted by the owner on the previous account';

  constructor(private readonly host: SessionHost, public info: SessionInfo, private extras: LaunchExtras = {}) {
    this.mirror = new TerminalMirror(info.cols, info.rows);
  }

  get id(): string { return this.info.id; }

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
    this.secret = secret();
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
    });
    this.stopping = false;
    this.stopPromise = null;
    this.replacing = false;
    this.started = false;
    let p: PtyProcess;
    try {
      p = this.host.spawner({ file: claudeFile, args, cwd: this.info.cwd, env, cols: this.info.cols, rows: this.info.rows });
    } catch (e) {
      throw new Error(`could not start ${claudeFile}: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.pty = p;
    // The screen of the process before says nothing of this one: clear it (the scrollback stays), read or not.
    if (this.classifyTimer) { clearTimeout(this.classifyTimer); this.classifyTimer = null; }
    this.mirror.write('\x1b[2J\x1b[H');
    this.set({ state: 'spawning', gate: null, pid: p.pid, exitCode: null, pendingPermission: null });
    p.onData((d) => { if (this.pty && this.pty !== p) return; this.mirror.write(d); this.scheduleClassify(); });
    p.onExit((e) => {
      if (this.pty !== p) return;
      this.pty = null;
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
    if (!opts.replacing) this.kills++;
    const p = this.pty;
    if (!p) {
      // Nothing to end, but the owner's word stands: one that waits to be resumed does not come back (saved.ts).
      if (!opts.replacing) { this.stopping = true; this.replacing = false; this.set({}); }
      return Promise.resolve();
    }
    if (this.stopping && this.stopPromise) {
      if (!opts.replacing) this.replacing = false;
      return this.stopPromise;
    }
    this.stopping = true;
    this.replacing = !!opts.replacing;
    this.stopPromise = stopPty(p).then(() => undefined, () => undefined);
    return this.stopPromise;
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
    this.info = { ...this.info, ...patch, updatedAt: now() };
    if (patch.state && patch.state !== prev) {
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
    if (opts.human) this.lastHumanInputAt = Date.now();
    this.pty.write(data);
  }

  /** Types the prompt, then sends Enter separately (spike C5); waits for UserPromptSubmit as the ack. */
  async submit(text: string): Promise<{ accepted: boolean }> {
    if (!this.pty) throw new Error('session is not running');
    const before = this.promptSubmits;
    const settled = () => this.promptSubmits > before || this.info.state === 'limited' || this.info.state === 'exited';
    // Nothing below may throw once the text is pasted: the hub reads an error answer as "not typed" and offers the
    // suggestion again (hub errors.ts, unsent); writes after the paste stay guarded with `this.pty?.`.
    // Always a bracketed paste: if the TUI is busy (startup, MCP init) it may read the text and the Enter in one
    // chunk; without paste markers it would treat the whole thing as a paste and turn the Enter into a newline.
    this.pty.write(bracketedPaste(text));
    await sleep(250);
    this.pty?.write(KEYS.enter);
    await this.waiters.wait(settled, 4000);
    if (!settled() && this.pty && this.info.state === 'idle') {
      // Still idle, no UserPromptSubmit: the Enter was swallowed. Confirm once more (Enter on an empty input is a no-op).
      this.host.event(this, 'session.submit.retry', {});
      this.pty.write(KEYS.enter);
      await this.waiters.wait(settled, 6000);
    }
    return { accepted: this.promptSubmits > before };
  }

  /** A spawn's first prompt (SpawnParams.prompt), typed once the session is idle. */
  async promptWhenReady(prompt: string): Promise<void> {
    const ok = await this.waitFor((i) => i.state === 'idle', 5 * 60_000);
    if (!ok) { this.host.event(this, 'session.initial-prompt.skipped', { reason: 'session never became idle' }); return; }
    await sleep(300);
    const r = await this.submit(prompt).catch(() => ({ accepted: false }));
    this.host.event(this, 'session.initial-prompt', { accepted: r.accepted });
  }

  resize(cols: number, rows: number): void {
    this.pty?.resize(cols, rows);
    this.mirror.resize(cols, rows);
    this.set({ cols, rows });
  }

  async screen(scrollback = false): Promise<string> {
    await this.mirror.flush();
    return this.mirror.screenText({ scrollback });
  }

  // ------------------------------------------------------------------ signals
  handleHook(p: Record<string, unknown>): void {
    const o = hookOutcome(this.info, p);
    if (!o) return;
    this.started = true;
    this.autoTrustOnce = false;
    if (o.promptTaken) this.promptSubmits++;
    if (o.clearedLimit !== null) this.clearedLimitMessage = o.clearedLimit;
    if (o.patch) this.set(o.patch);
    if (o.limited !== null) this.markLimited(o.limited);
    this.host.event(this, `hook.${String(p.hook_event_name)}`, o.data);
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
   * path as handoffs: Enter is pressed only once "Yes, I trust this folder" (or "repository") is the highlighted option.
   */
  trustFolder(): void {
    if (this.info.gate !== 'trust' || this.started) throw new Error('this session is not asking to trust a folder');
    this.autoTrustOnce = true;
    this.autoTrustReason = 'accepted by the owner in Fleet';
    this.scheduleClassify();
  }

  private scheduleClassify(): void {
    if (this.classifyTimer || this.disposed) return;
    this.classifyTimer = setTimeout(() => { this.classifyTimer = null; void this.classify(); }, 120);
  }

  lastClass: ScreenClass | null = null;

  private async classify(): Promise<void> {
    const p = this.pty;
    await this.mirror.flush();
    if (this.disposed || (this.pty && this.pty !== p)) return; // another process started meanwhile
    const c = classifyScreen(this.mirror.screenText());
    this.lastClass = c;
    const { patch, limited } = screenOutcome(this.info, c, this.clearedLimitMessage);
    if (limited !== null) this.markLimited(limited);
    // Fleet-owned scratch sessions (login/probe) run in dirs Fleet created: trust them automatically, but only the
    // folder: a question about a repository names one that holds Fleet's data folder, which is the owner's to trust.
    // Handoffs carry the owner's earlier trust decision over to the new account (once).
    // Never press Enter blind: the dialog defaults to "No, exit" and an early keystroke can be dropped while
    // it mounts. Move down until "Yes, I trust this folder" (or repository) is the highlighted line, then confirm.
    const scratch = (this.info.role === 'login' || this.info.role === 'probe') && c.trust?.about === 'folder';
    if (c.trust && !this.started && (scratch || this.autoTrustOnce) && performance.now() - this.lastAutoTrust > 600) {
      this.lastAutoTrust = performance.now();
      if (c.trust.yesSelected) {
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
      patch.preview = this.mirror.preview(12);
    } else {
      setTimeout(() => this.scheduleClassify(), 900);
    }
    if (Object.keys(patch).length) this.set(patch);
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
    if (this.classifyTimer) clearTimeout(this.classifyTimer);
    this.classifyTimer = null;
    this.mirror.dispose();
  }
}
