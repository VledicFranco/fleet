// One Claude Code process in a PTY + its screen mirror + hook-driven state machine (RFC §4.1).
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo, SessionState, Usage } from '@fleet/protocol';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { TerminalMirror, stopPty, terminateTree, type PtyProcess, type PtySpawner, type ProcInfo } from '@fleet/terminal';
import { buildClaudeArgs, buildClaudeEnv, buildSessionSettings, classifyScreen, findExecutable, usageFromStatusline, type ScreenClass } from '@fleet/claude';
import { Waiters, now, secret, sleep } from './util.ts';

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
  usage(s: ManagedSession, u: Usage): void;
  limit(s: ManagedSession, message: string): void;
  exited(s: ManagedSession): void;
}

export interface LaunchExtras {
  mcpConfig?: Record<string, unknown>;
  appendSystemPrompt?: string;
  allowedTools?: string[];
}

const summarize = (input: unknown): string => {
  if (!input || typeof input !== 'object') return '';
  const o = input as Record<string, unknown>;
  const v = o.file_path ?? o.command ?? o.url ?? o.path ?? o.pattern ?? '';
  return String(v).slice(0, 200);
};

export class ManagedSession {
  readonly mirror: TerminalMirror;
  readonly secret = secret();
  pty: PtyProcess | null = null;
  private waiters = new Waiters();
  private classifyTimer: NodeJS.Timeout | null = null;
  private lastPreviewAt = 0;
  private promptSubmits = 0;
  private lastAutoTrust = 0;
  private stopping = false;
  private stopPromise: Promise<void> | null = null;
  /** Set when the process is being replaced (handoff, node shutdown) so exit doesn't mark the session exited. */
  private replacing = false;
  private disposed = false;
  /** What this claude has started, as of the daemon's last process scan (pid + command line). */
  knownTree: ProcInfo[] = [];
  lastHumanInputAt = 0;
  /**
   * Accept the folder-trust gate once. Set on handoff: trust is stored per CLAUDE_CONFIG_DIR, so the
   * target account asks again for a folder the owner already trusted on the source account.
   */
  autoTrustOnce = false;
  private autoTrustReason = 'folder already trusted by the owner on the previous account';

  constructor(private readonly host: SessionHost, public info: SessionInfo, private readonly extras: LaunchExtras = {}) {
    this.mirror = new TerminalMirror(info.cols, info.rows);
  }

  get id(): string { return this.info.id; }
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
    const env = buildClaudeEnv(process.env, this.host.configDirFor(this.info.accountId));
    if (!findExecutable(this.host.claudeBin, env.PATH)) throw new Error(`claude binary not found: ${this.host.claudeBin} (set FLEET_CLAUDE_BIN)`);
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
    if (this.extras.mcpConfig) {
      mcpConfigFile = path.join(this.dir, 'mcp.json');
      fs.writeFileSync(mcpConfigFile, JSON.stringify(this.extras.mcpConfig, null, 1), { mode: 0o600 });
    }
    const args = buildClaudeArgs({
      sessionId: this.id,
      resume,
      name: this.info.name,
      model: this.info.model,
      permissionMode: this.info.permissionMode,
      settingsFile,
      mcpConfigFile,
      appendSystemPrompt: this.extras.appendSystemPrompt,
      allowedTools: this.extras.allowedTools,
    });
    this.stopping = false;
    this.stopPromise = null;
    this.replacing = false;
    let p: PtyProcess;
    try {
      p = this.host.spawner({ file: this.host.claudeBin, args, cwd: this.info.cwd, env, cols: this.info.cols, rows: this.info.rows });
    } catch (e) {
      throw new Error(`could not start ${this.host.claudeBin}: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.pty = p;
    this.set({ state: 'spawning', gate: null, pid: p.pid, exitCode: null, pendingPermission: null });
    p.onData((d) => { this.mirror.write(d); this.scheduleClassify(); });
    p.onExit((e) => {
      if (this.pty !== p) return;
      this.pty = null;
      // It exited by itself (/exit, a crash): the session is over and nobody can reach what it left running,
      // so that goes too, as on a stop. (A stop does this itself, with a fresher view of the tree.)
      if (!this.stopping) terminateTree(p.pid, { known: this.knownTree, rootExited: true }).catch(() => undefined);
      this.knownTree = [];
      if (this.replacing) return;
      this.set({ state: 'exited', exitCode: e.exitCode, pid: null, pendingPermission: null });
      this.host.event(this, 'session.exited', { exitCode: e.exitCode, requested: this.stopping });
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
    if (patch.state && patch.state !== prev) this.host.event(this, 'session.state', { from: prev, to: patch.state });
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
    const ev = String(p.hook_event_name ?? '');
    const data: Record<string, unknown> = {};
    switch (ev) {
      case 'SessionStart':
        this.set({ transcriptPath: typeof p.transcript_path === 'string' ? p.transcript_path : this.info.transcriptPath, ...(['spawning', 'gate'].includes(this.info.state) ? { state: 'idle' as SessionState, gate: null } : {}) });
        data.source = p.source;
        break;
      case 'UserPromptSubmit':
        this.promptSubmits++;
        data.prompt = String(p.prompt ?? '').slice(0, 2000);
        if (this.info.limitHit) this.clearedLimitMessage = this.info.limitHit.message;
        this.set({ state: 'busy', lastPrompt: String(p.prompt ?? ''), limitHit: null, pendingPermission: null, gate: null });
        break;
      case 'PreToolUse':
        data.tool = p.tool_name; data.input = summarize(p.tool_input);
        if (this.info.state !== 'awaiting-permission') this.set({ state: 'busy' });
        break;
      case 'PermissionRequest':
        data.tool = p.tool_name; data.input = summarize(p.tool_input);
        this.set({ state: 'awaiting-permission', pendingPermission: { tool: String(p.tool_name ?? 'tool'), summary: summarize(p.tool_input) } });
        break;
      case 'PostToolUse':
        data.tool = p.tool_name;
        this.set({ state: 'busy', pendingPermission: null });
        break;
      case 'Stop': {
        const msg = typeof p.last_assistant_message === 'string' ? p.last_assistant_message : null;
        data.lastMessage = msg?.slice(0, 4000);
        this.set({ state: 'idle', lastMessage: msg ?? this.info.lastMessage, pendingPermission: null });
        break;
      }
      case 'StopFailure': {
        const errText = `${p.error ?? ''} ${p.error_message ?? ''}`;
        data.error = p.error; data.message = p.error_message;
        if (/rate.?limit|limit/i.test(errText)) this.markLimited(String(p.error_message ?? 'Usage limit reached'));
        else this.set({ state: 'idle' });
        break;
      }
      case 'Notification':
        data.message = p.message; data.type = p.notification_type;
        break;
      case 'SessionEnd':
        data.reason = p.reason;
        break;
      default:
        return;
    }
    this.host.event(this, `hook.${ev}`, data);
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

  lastClass: ScreenClass | null = null;

  private async classify(): Promise<void> {
    await this.mirror.flush();
    if (this.disposed) return;
    const text = this.mirror.screenText();
    const c = classifyScreen(text);
    this.lastClass = c;
    const st = this.info.state;
    const patch: Partial<SessionInfo> = {};
    if (st !== 'exited') {
      if (c.gate && ['spawning', 'gate', 'idle'].includes(st)) { patch.state = 'gate'; patch.gate = c.gate; }
      else if (!c.gate && st === 'gate') { patch.state = c.idlePrompt ? 'idle' : 'spawning'; patch.gate = null; }
      else if (st === 'spawning' && c.idlePrompt) patch.state = 'idle';
      if (c.permission && st === 'busy') { patch.state = 'awaiting-permission'; patch.pendingPermission = c.permission; }
      if (c.limit && (st !== 'limited' || this.info.limitHit?.message !== c.limit) && !this.recentlyCleared(c.limit)) this.markLimited(c.limit);
    }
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
      patch.preview = this.mirror.preview(12);
    } else {
      setTimeout(() => this.scheduleClassify(), 900);
    }
    if (Object.keys(patch).length) this.set(patch);
  }

  /** A limit notice stays on screen after the user moves on; only re-trigger on a new notice. */
  private recentlyCleared(message: string): boolean {
    return this.info.state !== 'limited' && this.info.limitHit === null && this.clearedLimitMessage === message;
  }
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
