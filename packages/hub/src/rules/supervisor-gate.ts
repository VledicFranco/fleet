// The supervisor's provenance gate (RFC 002 §2), pure: how far a supervisor's conversation can be trusted, read off its
// own hook events, and what the harness kernel's rule (@fleet/harness `decideEffect`) says about a write made from it.
// A conversation starts trusted (`principal`) when Claude Code starts it fresh (`SessionStart` from `startup` or
// `clear`); every tool result it read since lowers it, for good, to the integrity of what that tool returns, because
// Claude Code keeps what it read in context across prompts, resumes and compactions: a worker's screen or reply, a web
// page, a search hit is `untrusted` (a repository can put words in a worker's mouth), the kept facts are as trusted as
// the least trusted fact standing, and a fleet tool that only acts returns nothing that steers. A write from an
// `untrusted` conversation is held for the owner, CreditComex's measured rule (ADR-206 there). Unknown tools, other MCP
// servers' tools and a conversation whose start is out of sight count as untrusted: the gate fails closed.
import { decideEffect, meet, type EffectRules, type EffectVerdict, type Integrity } from '@fleet/harness';
import type { FleetEvent } from '@fleet/protocol';

/** Fleet's tools whose results carry nothing that could steer the next call (they act, or answer with ids and states). */
const ACTS_ONLY = new Set([
  'fleet_spawn', 'fleet_send_prompt', 'fleet_answer_permission', 'fleet_interrupt', 'fleet_keys', 'fleet_handoff',
  'fleet_probe_usage', 'fleet_kill', 'memory_remember', 'memory_forget', 'gemini_design_image', 'gemini_edit_image',
]);
/** Claude Code's own tools that read nothing from outside. */
const BUILTIN_ACTS_ONLY = new Set(['TodoWrite']);
const MCP_FLEET_TOOL = 'mcp__fleet__';

/** The integrity of what a tool returns to the model; `factsFloor` is the least trusted standing fact's. */
export function toolIntegrity(tool: string, factsFloor: Integrity = 'untrusted'): Integrity {
  if (BUILTIN_ACTS_ONLY.has(tool)) return 'principal';
  if (!tool.startsWith(MCP_FLEET_TOOL)) return 'untrusted';
  const name = tool.slice(MCP_FLEET_TOOL.length);
  if (ACTS_ONLY.has(name)) return 'principal';
  if (name === 'memory_facts') return factsFloor;
  return 'untrusted';
}

/** Where Claude Code starts a conversation with an empty context. A resume or a compaction keeps what was read. */
const FRESH = new Set(['startup', 'clear']);

/**
 * The integrity of a session's conversation from its events (oldest first): the lowest integrity of every tool result
 * since Claude Code last started it fresh. Prompts (the owner's, Lysica's, the hub's `continue`) do not reset it. With
 * no fresh start in sight, `untrusted`.
 */
export function conversationTaint(events: readonly FleetEvent[], factsFloor: Integrity = 'untrusted'): Integrity {
  let taint: Integrity = 'principal';
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const d = (e.data ?? {}) as Record<string, unknown>;
    if (e.kind === 'hook.SessionStart' && FRESH.has(String(d.source ?? ''))) return taint;
    if (e.kind === 'hook.PostToolUse') taint = meet(taint, toolIntegrity(String(d.tool ?? ''), factsFloor));
  }
  return 'untrusted';
}

/** Fleet's rule for a supervisor's writes: allowed from a conversation at `model` or above, held for the owner below. */
export const SUPERVISOR_EFFECTS: EffectRules = {
  write: { minTaint: 'model', endorse: 'below' },
  external: { minTaint: 'principal', endorse: 'always' },
};

/** What the rule says about a supervisor write (`action`, such as `prompt` or `kill`) made from a conversation this trusted. */
export function supervisorVerdict(action: string, taint: Integrity): EffectVerdict {
  return decideEffect(SUPERVISOR_EFFECTS, { capability: `fleet.${action}`, taint }, 'write', true, false);
}

/** The least trusted of several integrities (`principal` for none). */
export const lowest = (xs: readonly Integrity[]): Integrity => xs.reduce<Integrity>((low, t) => meet(low, t), 'principal');

/** How the hub applies the gate: `shadow` audits what it would do and changes nothing; `off` skips it. */
export type GateMode = 'shadow' | 'off';
export const gateModeOf = (v: string | undefined): GateMode => (v === 'off' ? 'off' : 'shadow');
