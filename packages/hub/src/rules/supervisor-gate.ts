// The supervisor's provenance gate (RFC 002 §2), pure: how far a supervisor's conversation can be trusted, read off its
// own hook events, and what the harness kernel's rule (@fleet/harness `decideEffect`) says about a write made from it.
// A conversation starts trusted (`principal`) when Claude Code starts it fresh (`SessionStart` from `startup` or
// `clear`); every tool result it read since lowers it, for good, to the integrity of what that tool returns, because
// Claude Code keeps what it read in context across prompts, resumes and compactions: a worker's screen or reply, a web
// page, a search hit is `untrusted` (a repository can put words in a worker's mouth), kept facts are as trusted as the
// least trusted fact the hub served (its `memory.read` event, recorded when served, so forgetting the fact later changes
// nothing), and a fleet tool that only acts returns ids and states, nothing that steers. A write from an
// `untrusted` conversation is held for the owner, CreditComex's measured rule (ADR-206 there). Unknown tools, other MCP
// servers' tools and a conversation whose start is out of sight count as untrusted: the gate fails closed.
import { decideEffect, meet, type EffectRules, type EffectVerdict, type Integrity } from '@fleet/harness';
import { NOTE_FROM_FLEET, type FleetEvent } from '@fleet/protocol';

/** Fleet's tools whose results carry nothing that could steer the next call (they act, or answer with ids and states). */
const ACTS_ONLY = new Set([
  'fleet_workstream_open', 'fleet_workstream_add', 'fleet_workstream_next', 'fleet_workstream_close', 'fleet_workstream_reopen',
  'fleet_spawn', 'fleet_send_prompt', 'fleet_answer_permission', 'fleet_interrupt', 'fleet_keys', 'fleet_handoff',
  'fleet_probe_usage', 'fleet_kill', 'memory_remember', 'memory_forget', 'gemini_design_image', 'gemini_edit_image',
  'fleet_task_start', 'fleet_tasks', 'fleet_task', 'fleet_task_cancel',
]);
/** Claude Code's own tools that read nothing from outside. */
const BUILTIN_ACTS_ONLY = new Set(['TodoWrite']);
const MCP_FLEET_TOOL = 'mcp__fleet__';

/** Fleet tools whose words are counted by the hub's `memory.read` event, recorded as it served them. */
const COUNTED_BY_HUB = new Set(['memory_facts', 'fleet_digest']);
/** The kind of event the hub records on a running supervisor session when it serves it kept facts or the digest (A-17). */
export const MEMORY_READ = 'memory.read';

/** The integrity of what a tool returns to the model. */
export function toolIntegrity(tool: string): Integrity {
  if (BUILTIN_ACTS_ONLY.has(tool)) return 'principal';
  if (!tool.startsWith(MCP_FLEET_TOOL)) return 'untrusted';
  const name = tool.slice(MCP_FLEET_TOOL.length);
  if (ACTS_ONLY.has(name)) return 'principal';
  if (COUNTED_BY_HUB.has(name)) return 'principal';
  return 'untrusted';
}

/** Where Claude Code starts a conversation with an empty context. A resume or a compaction keeps what was read. */
const FRESH = new Set(['startup', 'clear']);

/**
 * The integrity of a session's conversation from its events (oldest first): the lowest integrity of every tool result
 * and every `memory.read` since Claude Code last started it fresh; Fleet's own note on a release counts as
 * `untrusted`, as `fleet_status` does, which shows the same: it quotes commit subjects and what a failed build printed. Prompts (the owner's, Lysica's, the hub's `continue`) do not reset it; nothing but a
 * fresh start does. With no fresh start in sight, `untrusted`.
 */
export function conversationTaint(events: readonly FleetEvent[]): Integrity {
  let taint: Integrity = 'principal';
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const d = (e.data ?? {}) as Record<string, unknown>;
    if (e.kind === 'hook.SessionStart' && FRESH.has(String(d.source ?? ''))) return taint;
    if (e.kind === 'hook.PostToolUse') taint = meet(taint, toolIntegrity(String(d.tool ?? '')));
    if (e.kind === 'hook.UserPromptSubmit' && String(d.prompt ?? '').startsWith(NOTE_FROM_FLEET)) taint = meet(taint, 'untrusted');
    if (e.kind === MEMORY_READ) taint = meet(taint, integrityOr(d.floor));
  }
  return 'untrusted';
}

const KNOWN: readonly string[] = ['untrusted', 'model', 'principal', 'record'];
const integrityOr = (v: unknown): Integrity => (typeof v === 'string' && KNOWN.includes(v) ? (v as Integrity) : 'untrusted');

/** Fleet's rule for a supervisor's writes: allowed from a conversation at `model` or above, held for the owner below. */
export const SUPERVISOR_EFFECTS: EffectRules = {
  write: { minTaint: 'model', endorse: 'below' },
  external: { minTaint: 'principal', endorse: 'always' },
};

/** What the rule says about a supervisor write (`action`, such as `prompt` or `kill`) made from a conversation this trusted. */
export function supervisorVerdict(action: string, taint: Integrity): EffectVerdict {
  return decideEffect(SUPERVISOR_EFFECTS, { capability: `fleet.${action}`, taint }, 'write', true, false);
}

/**
 * How far a record's words can be trusted: the owner's always; anyone else's as recorded when they were written, and
 * `untrusted` when nobody recorded it (an older hub).
 */
export const trustOfWords = (byOwner: boolean, integrity: Integrity | undefined): Integrity => (byOwner ? 'principal' : integrity ?? 'untrusted');

/** The least trusted of several integrities (`principal` for none). */
export const lowest = (xs: readonly Integrity[]): Integrity => xs.reduce<Integrity>((low, t) => meet(low, t), 'principal');

/** How the hub applies the gate: `shadow` audits what it would do and changes nothing; `off` skips it. */
export type GateMode = 'shadow' | 'off';
export const gateModeOf = (v: string | undefined): GateMode => (v === 'off' ? 'off' : 'shadow');
