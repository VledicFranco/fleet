// The session state machine (RFC §4.1, docs/spec.md «State transitions»), as pure functions: what a Claude Code hook
// means for the session, what the screen classifier's reading means, and whether the node may restart under the
// session now (ADR-006). What a session asks is questions.ts, which goes over the state that is said here. ManagedSession
// applies the results; these files decide them, so every transition is tested without a PTY.
import { CHOOSES, planRefused, reportIn, spelledOut, type Asked, type SessionInfo, type SessionState } from '@fleet/protocol';
import { isNotice, limitNotice, oneNotice, planRefusal, type Given, type ScreenClass } from '@fleet/claude';

/** What a tool call is about: the file, the command, the address; of a tool Fleet does not know, what `otherwise` makes of all it was given. */
const inputOf = (input: unknown, otherwise: (o: object) => string): string => {
  if (!input || typeof input !== 'object') return '';
  const o = input as Record<string, unknown>;
  const v = o.file_path ?? o.command ?? o.url ?? o.path ?? o.pattern;
  return typeof v === 'string' ? v : Object.keys(o).length ? otherwise(o) : '';
};
/** Every text and number in it, however deep: what a dialog draws of a call whose tool Fleet does not know. Of a long one its start: no screen shows more. */
const valuesOf = (input: unknown): string[] =>
  typeof input === 'string' || typeof input === 'number' ? [String(input).slice(0, MAX_VALUE)] : input && typeof input === 'object' ? Object.values(input).flatMap(valuesOf).slice(0, MAX_VALUES) : [];
const MAX_VALUE = 10_000, MAX_VALUES = 1000;
const givenIn = (input: unknown): Given => {
  const own = input && typeof input === 'object' ? Object.entries(input) : [];
  return { values: valuesOf(input), ...(own.length <= MAX_VALUES ? { args: own.map(([k, v]) => [k, (JSON.stringify(v) ?? '').slice(0, MAX_VALUE)]) } : {}) };
};
/** The names alone, for what is written down (an event, the audit log): a value can be a password typed into a page (ADR-010 §4). */
const namesOnly = (o: object): string => `{${Object.keys(o).join(', ')}}`;

/** Its short form, for an event. */
const summarize = (input: unknown): string => { const s = inputOf(input, namesOnly); return s.length > 200 ? `${s.slice(0, 199)}…` : s; };

const MAX_ASKED = 4000;

/** All of it, what cannot be seen in it made visible, and where it is too long how much is missing, so that nobody takes the part for the whole. */
const whole = (s: string): string => {
  const shown = spelledOut(s.slice(0, MAX_ASKED));
  return s.length > MAX_ASKED ? `${shown}… (${s.length - MAX_ASKED} more characters: read them in the terminal)` : shown;
};

/** A question of Claude's own as it is read: each of its parts, and under it the answers it offers. Null where it was given something else. */
const choices = (input: unknown): string | null => {
  const line = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''), { questions } = (input ?? {}) as { questions?: unknown };
  const parts = Array.isArray(questions) ? questions.map((q: { question?: unknown; options?: unknown; multiSelect?: unknown } | null) => {
    const options = Array.isArray(q?.options) ? q.options.map((o: { label?: unknown; description?: unknown } | null) => [line(o?.label), line(o?.description)]) : [];
    return line(q?.question) && options.every(([label]) => label)
      ? [`${line(q?.question)}${q?.multiSelect === true ? ' (several can be chosen)' : ''}`, ...options.map(([label, more], i) => `${i + 1}. ${label}${more ? `: ${more}` : ''}`)].join('\n') : null;
  }) : [];
  return parts.length && parts.every((p) => p !== null) ? parts.join('\n\n') : null;
};

/** What a yes would allow, for whoever answers: a plan as its text, then whatever else was given with it, each cut by itself. (Where it is kept is nothing that a yes allows.) */
const askedFor = (tool: unknown, input: unknown): string => {
  const asks = tool === CHOOSES ? choices(input) : null;
  if (asks !== null) return whole(asks);
  const { plan, planFilePath: _, ...more } = (tool === 'ExitPlanMode' && input ? input : {}) as Record<string, unknown>;
  if (typeof plan !== 'string' || !plan.trim()) return whole(inputOf(input, JSON.stringify));
  return whole(plan.replaceAll('\r\n', '\n').trim()) + (Object.keys(more).length ? `\n\nWith it: ${whole(JSON.stringify(more))}` : '');
};
/** The same for the audit log, which keeps it. */
const briefOf = (input: unknown): string => whole(inputOf(input, namesOnly));

export interface HookOutcome {
  /** The event's data (`hook.<name>`). */
  data: Record<string, unknown>;
  patch: Partial<SessionInfo> | null;
  /** UserPromptSubmit: the prompt was taken (submit() waits for this). */
  promptTaken: boolean;
  /** A limit notice the prompt moved past; the classifier must not fire on it again. */
  clearedLimit: string | null;
  /** The account ran out, or Claude Code refuses its plan: the session becomes limited with this message. */
  limited: string | null;
  /** The turn ended, well or not. */
  turnEnded: boolean;
  /** A permission is asked for. */
  asked: Asked | null;
  /** What the call asked about or ended was given, to know its dialog and its question by (asksFor). It stays in the node: one can be a password typed
   *  into a page. */
  given: Given;
  /** The call that ended, done or failed, by the words it was asked about with. */
  ran: { tool: string; summary: string } | null;
}

/** What a hook means, or null for a hook Fleet does not follow. `hubReadsWhole`: the hub on the link reads a long prompt's `whole`. */
export function hookOutcome(info: SessionInfo, p: Record<string, unknown>, hubReadsWhole = false, mayReport = true): HookOutcome | null {
  const ev = String(p.hook_event_name ?? '');
  const o: HookOutcome = { data: {}, patch: null, promptTaken: false, clearedLimit: null, limited: null, turnEnded: false, asked: null, given: {}, ran: null };
  const data = o.data;
  switch (ev) {
    case 'SessionStart':
      // One that was at a limit is not called at rest before its screen was read, which says whether it still is: a prompt would go in.
      o.patch = { transcriptPath: typeof p.transcript_path === 'string' ? p.transcript_path : info.transcriptPath, ...(['spawning', 'gate'].includes(info.state) ? { state: (info.limitHit ? 'spawning' : 'idle') as SessionState, gate: null } : {}) };
      data.source = p.source;
      break;
    case 'UserPromptSubmit':
      o.promptTaken = true;
      data.prompt = String(p.prompt ?? '').slice(0, 2000);
      // (Judged here, where all of it is: it says how the page draws it, and nothing else. Never once Fleet typed the tag of one there: `mayReport`, typing.ts `wroteTag`.)
      const report = mayReport ? reportIn(String(p.prompt ?? '')) : null;
      if (report) data.reported = report.from;
      // Of a long one of a supervisor's, the whole of it too, for a hub that checks it against what was sent and keeps it
      // nowhere (A-17, hub fleet/prompts.ts). An older hub would record it; a worker's prompts no hub tells apart.
      if (hubReadsWhole && info.role === 'supervisor' && typeof p.prompt === 'string' && p.prompt.length >= 2000) data.whole = p.prompt;
      if (info.limitHit) o.clearedLimit = info.limitHit.message;
      o.patch = { state: 'busy', lastPrompt: String(p.prompt ?? ''), limitHit: null, gate: null };
      break;
    case 'PreToolUse':
      data.tool = p.tool_name; data.input = summarize(p.tool_input);
      o.patch = { state: 'busy' };
      break;
    case 'PermissionRequest':
      data.tool = p.tool_name; data.input = summarize(p.tool_input);
      o.asked = { tool: String(p.tool_name ?? 'tool'), summary: askedFor(p.tool_name, p.tool_input), brief: briefOf(p.tool_input) };
      o.given = givenIn(p.tool_input);
      break;
    case 'PostToolUse':
    case 'PostToolUseFailure':
      data.tool = p.tool_name;
      o.ran = { tool: String(p.tool_name ?? 'tool'), summary: askedFor(p.tool_name, p.tool_input) };
      o.given = givenIn(p.tool_input);
      // Claude reads what failed and goes on, unless the failure is that somebody stopped it.
      if (p.is_interrupt !== true) o.patch = { state: 'busy' };
      break;
    case 'Stop': {
      const msg = typeof p.last_assistant_message === 'string' ? p.last_assistant_message : null;
      data.lastMessage = msg?.slice(0, 4000);
      o.patch = { state: 'idle', lastMessage: msg ?? info.lastMessage };
      o.turnEnded = true;
      break;
    }
    case 'StopFailure': {
      // The error as the conversation shows it: of a limit the words that the screen's notice is known by, or that one would be told again as another.
      const said = typeof p.last_assistant_message === 'string' ? p.last_assistant_message : '';
      data.error = p.error; data.message = said ? said.slice(0, 4000) : undefined;
      o.limited = planRefusal(said) ?? limitNotice(said) ?? (/limit/i.test(String(p.error ?? '')) ? NO_WORDS : null);
      if (o.limited === null) o.patch = { state: 'idle' };
      o.turnEnded = true;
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
 * Takes every word said out of a sealed session's outcome (its prompt is other people's messages): what goes to the hub
 * says that a turn began or ended, never what was in it. Returns the answer, when this hook brought one.
 */
export function sealOutcome(o: HookOutcome): string | null {
  const answer = typeof o.patch?.lastMessage === 'string' ? o.patch.lastMessage : null;
  for (const k of ['prompt', 'reported', 'whole', 'lastMessage', 'message', 'input']) delete o.data[k];
  if (o.patch) { delete o.patch.lastPrompt; delete o.patch.lastMessage; }
  // A refused plan is another trouble than a limit, so that much is said: the words up to the first comma, which are always the same.
  if (o.limited !== null) o.limited = planRefused(o.limited) ? o.limited.split(',')[0] : NO_WORDS;
  return answer;
}

/** What a limit is told as whose own words Fleet does not know, or may not tell (a sealed session's). */
export const NO_WORDS = 'Usage limit reached';
/** The limit it knows, in the better words of the two, or null where the message is of another one: a refused plan is no limit, whatever words are missing. */
const sameLimit = (known: string, message: string): string | null => (planRefused(known) !== planRefused(message) ? null : message === NO_WORDS ? known : known === NO_WORDS ? message : oneNotice(known, message));
/**
 * What a session is limited by now that `message` says so. It is the limit it was told to have (`told`, gone once a prompt was taken) wherever the words can be of that one: that keeps its
 * time, also as a claude that started again draws its conversation, and is no news to its account. `since`, of a hook alone, a moment ago: a limit from before that is another one, as a hook tells
 * of a turn that ended just now.
 */
export function limitedBy(told: SessionInfo['limitHit'], message: string, at: string, since: string | null): { limitHit: { at: string; message: string }; news: boolean } {
  const words = told && !(since !== null && told.at < since) ? sameLimit(told.message, message) : null;
  return told && words !== null ? { limitHit: { ...told, message: words }, news: false } : { limitHit: { at, message }, news: true };
}

/**
 * What the classifier's reading of the screen means. Gates (trust, onboarding, login) come before hooks run; an idle
 * prompt box ends a gate or a start, unless the notice of the limit it is at stands above it; a limit notice is new only if it is none of those the session already went on
 * after (`past`), which stay on the screen or are scrolled to. Where only a hook without words told of the limit it is at, the notice under the last prompt is its own, though an
 * older one had the same words. A refused plan the screen never tells (claude refusal.ts): a session with one still told took no prompt since, so once it is started again, or a late hook
 * called it at work and it is not, it is at it still. A permission dialog is for questions.ts.
 */
export function screenOutcome(info: SessionInfo, c: ScreenClass, past: Iterable<string>): { patch: Partial<SessionInfo>; limited: string | null } {
  const st = info.state;
  const patch: Partial<SessionInfo> = {};
  let limited: string | null = null;
  if (st !== 'exited') {
    if (c.gate && ['spawning', 'gate', 'idle'].includes(st)) { patch.state = 'gate'; patch.gate = c.gate; }
    else if (!c.gate && st === 'gate') { patch.state = c.box ? 'idle' : 'spawning'; patch.gate = null; }
    else if (st === 'spawning' && c.box) patch.state = 'idle';
    const { limit } = c, shows = (notice: string) => limit !== null && isNotice(limit, notice), now = info.limitHit?.message;
    if (now !== undefined && shows(now)) limited = st !== 'limited' ? now : limit === now ? null : limit; // (its words can be better read now: sameLimit)
    else if ((now === NO_WORDS && c.limitUnderPrompt) || ![...past].some(shows)) limited = limit;
    if (limited === null && planRefused(now) && (patch.state === 'idle' || (st === 'busy' && c.box && !c.busy))) patch.state = 'limited';
    if (limited !== null && patch.state !== 'gate') delete patch.state; // it is limited, and at no moment at rest, where a prompt would go in, nor starting
  }
  return { patch, limited };
}

/**
 * Since when a session is in its state (`stateAt`). One that was idle as its computer's Fleet restarted, and is idle once it is resumed, did nothing in
 * between: it is so since before, or a computer that takes a release a day has no worker idle for longer (hub standing-rules/). Anything else
 * on the way (a prompt, a gate, an end) starts anew, and so does a move to another account (`moving`), which somebody wanted it for.
 */
export class IdleSince {
  private before: string | undefined;

  /** The `stateAt` of a session that turns from `was` into `to` at `at`. */
  turned(was: Pick<SessionInfo, 'state' | 'stateAt'>, to: SessionState, at: string, moving: boolean): string {
    const since = to === 'idle' && was.state === 'spawning' ? this.before : undefined;
    this.before = to === 'spawning' && was.state === 'idle' && !moving ? was.stateAt : undefined;
    return since ?? at;
  }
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
  /** The owner holds the browser it works in now: its own, or one it shares with a session that joined (ADR-040). A hold ends by itself three minutes after their last move. */
  browserHeld?: boolean;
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
 * ended under SETTLE_MS ago may have a prompt queued behind it. And the owner's hand in its browser is the owner at work
 * there as much as their keys in its terminal: a restart would end an isolated browser with the login they are typing.
 */
export function restartBlocker(s: Pick<SessionInfo, 'name' | 'role' | 'state'> & Partial<Pick<SessionInfo, 'autoRotate' | 'gate'>>, running: boolean, typedAgoMs = Infinity, humanActiveMs = 0, f: RestartFacts = {}): string | null {
  if (f.handingOff) return `${s.name} (switching accounts)`;
  if (!running && s.state !== 'spawning') return null;
  // Someone is typing the next prompt into it: a restart would lose what is not sent yet (the owner wins).
  if (typedAgoMs < humanActiveMs) return `${s.name} (being typed in)`;
  if (f.browserHeld) return `${s.name} (you hold its browser)`;
  if (s.role === 'login') return `${s.name} (a login)`;
  if (s.role === 'probe') return `${s.name} (a short check of Fleet\'s own)`;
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
