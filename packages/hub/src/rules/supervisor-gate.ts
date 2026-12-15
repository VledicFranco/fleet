// The supervisor's provenance gate (RFC 002 §2), pure: how far a supervisor's current turn can be trusted, read off
// its own hook events, and what the harness kernel's rule (@fleet/harness `decideEffect`) says about a write made
// from it. A turn starts at the prompt it took (`principal`); every tool result it read since lowers it to the integrity
// of what that tool returns: a worker's screen or reply, a web page, a search hit is `untrusted` (a repository can put
// words in a worker's mouth), the kept facts are `model`, and a tool that only acts returns nothing that steers. A
// write from an `untrusted` turn is held for the owner, CreditComex's measured rule (ADR-206 there). Unknown tools and
// a turn whose start is out of sight count as untrusted: the gate fails closed.
import { decideEffect, meet, type EffectRules, type EffectVerdict, type Integrity } from '@fleet/harness';
import type { FleetEvent } from '@fleet/protocol';

/** Tools whose results carry nothing that could steer the next call (they act, or answer with ids and states only). */
const ACTS_ONLY = new Set([
  'fleet_spawn', 'fleet_send_prompt', 'fleet_answer_permission', 'fleet_interrupt', 'fleet_keys', 'fleet_handoff',
  'fleet_probe_usage', 'fleet_kill', 'memory_remember', 'memory_forget', 'gemini_design_image', 'gemini_edit_image',
  'TodoWrite',
]);
/** Tools whose results are text a model wrote under the owner's and Lysica's own caps (the kept facts). */
const MODEL_TEXT = new Set(['memory_facts']);

/** A tool's short name: `mcp__fleet__fleet_kill` → `fleet_kill`; a built-in (`WebFetch`) stays as it is. */
export const toolName = (tool: string): string => tool.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '');

/** The integrity of what a tool returns to the model. */
export function toolIntegrity(tool: string): Integrity {
  const name = toolName(tool);
  if (ACTS_ONLY.has(name)) return 'principal';
  if (MODEL_TEXT.has(name)) return 'model';
  return 'untrusted';
}

/**
 * The integrity of a session's current turn from its events (oldest first): the lowest integrity of every tool result
 * since the last prompt it took. With no prompt in sight, `untrusted`.
 */
export function turnTaint(events: readonly FleetEvent[]): Integrity {
  let taint: Integrity = 'principal';
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'hook.UserPromptSubmit') return taint;
    if (e.kind === 'hook.PostToolUse') taint = meet(taint, toolIntegrity(String((e.data as Record<string, unknown> | undefined)?.tool ?? '')));
  }
  return 'untrusted';
}

/** Fleet's rule for a supervisor's writes: allowed from a turn at `model` or above, held for the owner below it. */
export const SUPERVISOR_EFFECTS: EffectRules = {
  write: { minTaint: 'model', endorse: 'below' },
  external: { minTaint: 'principal', endorse: 'always' },
};

/** What the rule says about a supervisor write (`action`, such as `prompt` or `kill`) made from a turn this trusted. */
export function supervisorVerdict(action: string, taint: Integrity): EffectVerdict {
  return decideEffect(SUPERVISOR_EFFECTS, { capability: `fleet.${action}`, taint }, 'write', true, false);
}

/** How the hub applies the gate: `shadow` audits what it would do and changes nothing; `off` skips it. */
export type GateMode = 'shadow' | 'off';
export const gateModeOf = (v: string | undefined): GateMode => (v === 'off' ? 'off' : 'shadow');
