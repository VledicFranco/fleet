// The session state machine (RFC §4.1, docs/spec.md «State transitions»), as pure functions: what a Claude Code hook
// means for the session, what the screen classifier's reading means, and whether the node may restart under the
// session now (ADR-006). ManagedSession applies the results; this file decides them, so every transition is tested
// without a PTY.
import type { SessionInfo, SessionState } from '@fleet/protocol';
import type { ScreenClass } from '@fleet/claude';

/** The short form of a tool call's input an event and a permission prompt show. */
export const summarize = (input: unknown): string => {
  if (!input || typeof input !== 'object') return '';
  const o = input as Record<string, unknown>;
  const v = o.file_path ?? o.command ?? o.url ?? o.path ?? o.pattern ?? '';
  return String(v).slice(0, 200);
};

export interface HookOutcome {
  /** The event's data (`hook.<name>`). */
  data: Record<string, unknown>;
  patch: Partial<SessionInfo> | null;
  /** UserPromptSubmit: the prompt was taken (submit() waits for this). */
  promptTaken: boolean;
  /** A limit notice the prompt moved past; the classifier must not fire on it again. */
  clearedLimit: string | null;
  /** The account ran out: the session becomes limited with this message. */
  limited: string | null;
}

/** What a hook means, or null for a hook Fleet does not follow. `hubReadsWhole`: the hub on the link reads a long prompt's `whole`. */
export function hookOutcome(info: SessionInfo, p: Record<string, unknown>, hubReadsWhole = false): HookOutcome | null {
  const ev = String(p.hook_event_name ?? '');
  const o: HookOutcome = { data: {}, patch: null, promptTaken: false, clearedLimit: null, limited: null };
  const data = o.data;
  switch (ev) {
    case 'SessionStart':
      o.patch = { transcriptPath: typeof p.transcript_path === 'string' ? p.transcript_path : info.transcriptPath, ...(['spawning', 'gate'].includes(info.state) ? { state: 'idle' as SessionState, gate: null } : {}) };
      data.source = p.source;
      break;
    case 'UserPromptSubmit':
      o.promptTaken = true;
      data.prompt = String(p.prompt ?? '').slice(0, 2000);
      // Of a long one of a supervisor's, the whole of it too, for a hub that checks it against what was sent and keeps it
      // nowhere (A-17, hub fleet/prompts.ts). An older hub would record it; a worker's prompts no hub tells apart.
      if (hubReadsWhole && info.role === 'supervisor' && typeof p.prompt === 'string' && p.prompt.length >= 2000) data.whole = p.prompt;
      if (info.limitHit) o.clearedLimit = info.limitHit.message;
      o.patch = { state: 'busy', lastPrompt: String(p.prompt ?? ''), limitHit: null, pendingPermission: null, gate: null };
      break;
    case 'PreToolUse':
      data.tool = p.tool_name; data.input = summarize(p.tool_input);
      if (info.state !== 'awaiting-permission') o.patch = { state: 'busy' };
      break;
    case 'PermissionRequest':
      data.tool = p.tool_name; data.input = summarize(p.tool_input);
      o.patch = { state: 'awaiting-permission', pendingPermission: { tool: String(p.tool_name ?? 'tool'), summary: summarize(p.tool_input) } };
      break;
    case 'PostToolUse':
      data.tool = p.tool_name;
      o.patch = { state: 'busy', pendingPermission: null };
      break;
    case 'Stop': {
      const msg = typeof p.last_assistant_message === 'string' ? p.last_assistant_message : null;
      data.lastMessage = msg?.slice(0, 4000);
      o.patch = { state: 'idle', lastMessage: msg ?? info.lastMessage, pendingPermission: null };
      break;
    }
    case 'StopFailure': {
      const errText = `${p.error ?? ''} ${p.error_message ?? ''}`;
      data.error = p.error; data.message = p.error_message;
      if (/rate.?limit|limit/i.test(errText)) o.limited = String(p.error_message ?? 'Usage limit reached');
      else o.patch = { state: 'idle' };
      break;
    }
    case 'Notification':
      data.message = p.message; data.type = p.notification_type;
      break;
    case 'SessionEnd':
      data.reason = p.reason;
      break;
    default:
      return null;
  }
  return o;
}

/**
 * What the classifier's reading of the screen means. Gates (trust, onboarding, login) come before hooks run; an idle
 * prompt box ends a gate or a start; a permission dialog while busy is a permission wait; a limit notice is new only
 * if it is not the one the owner already moved past (`clearedLimit`).
 */
export function screenOutcome(info: SessionInfo, c: ScreenClass, clearedLimit: string | null): { patch: Partial<SessionInfo>; limited: string | null } {
  const st = info.state;
  const patch: Partial<SessionInfo> = {};
  let limited: string | null = null;
  if (st !== 'exited') {
    if (c.gate && ['spawning', 'gate', 'idle'].includes(st)) { patch.state = 'gate'; patch.gate = c.gate; }
    else if (!c.gate && st === 'gate') { patch.state = c.idlePrompt ? 'idle' : 'spawning'; patch.gate = null; }
    else if (st === 'spawning' && c.idlePrompt) patch.state = 'idle';
    if (c.permission && st === 'busy') { patch.state = 'awaiting-permission'; patch.pendingPermission = c.permission; }
    const recentlyCleared = st !== 'limited' && info.limitHit === null && clearedLimit === c.limit;
    if (c.limit && (st !== 'limited' || info.limitHit?.message !== c.limit) && !recentlyCleared) limited = c.limit;
  }
  return { patch, limited };
}

/**
 * A session's exit code as Fleet records it. A process killed by a signal (a crash, the OOM killer) is 128 + the
 * signal, as a shell says it: node-pty reports it as exit code 0, which would read as stopped cleanly.
 */
export function exitCodeOf(e: { exitCode: number; signal?: number }): number {
  return e.signal ? 128 + e.signal : e.exitCode;
}

/** What a node update knows about a session beyond its info (restartBlocker). */
export interface RestartFacts {
  /** Since its state last changed. */
  stateAgeMs?: number;
  /** Since it ran out of usage (its limitHit). */
  limitedAgoMs?: number;
  /** A handoff to another account is under way. */
  handingOff?: boolean;
  /** It started on a new account, whose folder-trust question Fleet answers once (lost if the node restarts first). */
  autoTrust?: boolean;
}

/** After a state change, how long a session must stay as it is to count as between turns (a queued prompt goes in). */
export const SETTLE_MS = 3000;
/** A rotating session that ran out of usage this recently is about to be handed to another account by the hub. */
export const ROTATE_GRACE_MS = 60_000;

/**
 * Why the node may not restart under this session now (ADR-006), or null if it may. A restart resumes a conversation,
 * so a session between turns (idle, limited, at a gate, exited) is fine. A turn, a permission question or a start under
 * way would be cut, a login or a usage probe cannot be resumed, and a prompt being typed (input within `humanActiveMs`,
 * the hub's "the owner is typing" window) would be lost. An account rotation would be cut too: the handoff, the new
 * account's start and its trust question, and the moment between running out and the hub's handoff. And a turn that
 * ended under SETTLE_MS ago may have a prompt queued behind it.
 */
export function restartBlocker(s: Pick<SessionInfo, 'name' | 'role' | 'state'> & Partial<Pick<SessionInfo, 'autoRotate' | 'gate'>>, running: boolean, typedAgoMs = Infinity, humanActiveMs = 0, f: RestartFacts = {}): string | null {
  if (f.handingOff) return `${s.name} (switching accounts)`;
  if (!running && s.state !== 'spawning') return null;
  // Someone is typing the next prompt into it: a restart would lose what is not sent yet (the owner wins).
  if (typedAgoMs < humanActiveMs) return `${s.name} (being typed in)`;
  if (s.role === 'login') return `${s.name} (a login)`;
  if (s.role === 'probe') return `${s.name} (a usage check)`;
  if (s.state === 'busy') return `${s.name} (working)`;
  if (s.state === 'awaiting-permission') return `${s.name} (waiting for permission)`;
  if (s.state === 'spawning') return `${s.name} (starting)`;
  // Its new account's trust question, which Fleet answers in a moment. The answer may stay unused (a folder that
  // account trusted asks nothing): only the question itself holds an update.
  if (f.autoTrust && s.state === 'gate' && s.gate === 'trust') return `${s.name} (starting on its new account)`;
  if (s.state === 'limited' && s.autoRotate && (f.limitedAgoMs ?? Infinity) < ROTATE_GRACE_MS) return `${s.name} (about to switch accounts)`;
  if ((f.stateAgeMs ?? Infinity) < SETTLE_MS) return `${s.name} (its turn just ended)`;
  return null;
}

/** A session this start resumed, as the keeper's canary sees it (`undefined`: removed since, which is no failure). */
export interface ResumedSession { name: string; running: boolean; killRequested: boolean; exitCode?: number | null }

/**
 * The node's answer to its keeper's canary (ADR-006): linked to the hub, and every session this start resumed still
 * running, or stopped on purpose (killed, or exited 0 by itself, as after /exit). One that died is a failed release.
 */
export function canaryHealth(linked: boolean, resumed: Array<ResumedSession | undefined>): { ok: boolean; detail: string } {
  if (!linked) return { ok: false, detail: 'not linked to the hub' };
  const down = resumed.filter((s): s is ResumedSession => s !== undefined && !s.running && !s.killRequested && s.exitCode !== 0);
  if (down.length) return { ok: false, detail: `${down.length} of ${resumed.length} resumed session(s) not running: ${down.map((s) => s.name).join(', ')}` };
  return { ok: true, detail: `${resumed.length} session(s) resumed and running` };
}
