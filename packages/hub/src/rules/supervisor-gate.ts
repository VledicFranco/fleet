// The supervisor's provenance gate (RFC 002 §2), pure: how far a supervisor's conversation can be trusted, read off its
// own hook events, and what the harness kernel's rule (@fleet/harness `decideEffect`) says about a write made from it.
// A conversation starts trusted (`principal`) when Claude Code starts it fresh (`SessionStart` from `startup` or
// `clear`, unless a resume came after it); every tool it called since lowers it, for good, to the integrity of what
// that tool returns, because Claude Code keeps what it read in context across prompts, resumes and compactions: a worker's
// screen or reply, a web page, a search hit is `untrusted` (a repository can put words in a worker's mouth), kept facts are
// as trusted as the least trusted fact the hub served (its `memory.read` event, recorded when served, so forgetting the
// fact later changes nothing), and a fleet tool that acts or tells states (`STATES_ONLY_TOOLS`, the status among them: A-3)
// returns ids, states and counts, nothing that steers; among the session tools, a worker's words come only through the two
// reads that count, and a search hit holds them too (its replies). The status counts by its tools' names alone, so the fleet's
// state the hub serves to a caller that does not say it answers states only (her MCP server from before A-3) counts as outside
// text (`fleet.read.unfiltered`, recorded when served). So does every
// prompt nobody sent through Fleet: a background agent's report, another session's message, and Fleet's own note on a
// release, whoever sent it (the hub does, as `system`): it quotes commit subjects and what a failed build printed. A write from an
// `untrusted` conversation is held for the owner, CreditComex's measured rule (ADR-206 there). Unknown tools, other MCP
// servers' tools and a conversation whose start is out of sight count as untrusted: the gate fails closed.
import { decideEffect, meet, type EffectRules, type EffectVerdict, type Integrity } from '@fleet/harness';
import { NOTE_FROM_FLEET, STATES_ONLY_TOOLS, type FleetEvent } from '@fleet/protocol';

/**
 * Fleet's tools whose results carry nothing that could steer the next call: the contract's list of those that act or tell
 * states (A-3, ADR-024: @fleet/mcp's states-only.test.ts feeds each of them planted words), and the board's two, which
 * answer with the id and state of a card of hers. Never `fleet_last_message` or `fleet_read_screen` (a worker's words,
 * fenced), `fleet_events` (written by anyone, ADR-020) nor
 * `fleet_card` (a decision card's question and labels, which whoever made it wrote, fenced; H-9).
 */
const ACTS_ONLY: ReadonlySet<string> = new Set<string>([...STATES_ONLY_TOOLS, 'board_pin', 'board_unpin']);
/**
 * Claude Code's own tools that read nothing from outside (https://code.claude.com/docs/en/tools-reference, read 2026-12-20):
 * they write her own checklist. TaskGet and TaskList are not here: they give back its words, which her agents write too. Nor
 * is ToolSearch: it returns the definitions of other servers, the account's claude.ai connectors among them, whose
 * descriptions their authors write and change (up to 16,384 characters each, https://code.claude.com/docs/en/mcp,
 * «Scale with MCP tool search»), and a server's connection error. Fleet's own tools never need it: they load with her
 * conversation (node daemon/launch.ts, `alwaysLoad`). WaitForMcpServers, its stand-in when tool search is off, is not here either: what it
 * answers of a server is not documented.
 */
const BUILTIN_ACTS_ONLY = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite']);
const MCP_FLEET_TOOL = 'mcp__fleet__';

/** Fleet tools whose words are counted by the hub's `memory.read` event, recorded as it served them (as are the facts in `memory_remember`'s answer, which acts: A-18). */
const COUNTED_BY_HUB = new Set(['memory_facts', 'fleet_digest', 'fleet_idle']);
/** The kind of event the hub records on a running supervisor session when it serves it kept facts or the digest (A-17). */
export const MEMORY_READ = 'memory.read';
/**
 * The kind of event the hub records on every running supervisor session when it serves the fleet's state, workers' words in
 * it, to a request with her API token that does not say its MCP server answers states only (`MCP_HEADER`): her `fleet` server
 * from before A-3, whose status quoted workers, runs from her computer's disk until that computer updates. The status tools
 * count as steering nothing by their names alone, so the hub fails closed here: such a read is `untrusted`, for good, as one
 * of `fleet_last_message` is (ADR-007, «Her MCP may be older than the hub»).
 */
export const UNFILTERED_READ = 'fleet.read.unfiltered';

/** The integrity of what a tool returns to the model. */
export function toolIntegrity(tool: string): Integrity {
  if (BUILTIN_ACTS_ONLY.has(tool)) return 'principal';
  if (!tool.startsWith(MCP_FLEET_TOOL)) return 'untrusted';
  const name = tool.slice(MCP_FLEET_TOOL.length);
  if (ACTS_ONLY.has(name)) return 'principal';
  if (COUNTED_BY_HUB.has(name)) return 'principal';
  return 'untrusted';
}

/**
 * Whose words a prompt to Lysica is, by who sent it through Fleet (its event's `sentBy`, the hub's word: fleet/prompts.ts):
 * the owner's are `principal`, the hub's `continue` after a rotation is `model`. Hers are `untrusted`, as a suggestion of
 * hers the owner accepted is: she may have written them after reading a worker. So are nobody's: a background agent's
 * report, another session's message, a scheduled task, and any prompt an older hub recorded. Fleet's own note on a release
 * is the hub's (`system`, fleet/note.ts), but it quotes commit subjects and what a failed build printed, as
 * `fleet_last_message` quotes a worker: a prompt that holds its mark `[Fleet]`, wherever it stands (keys typed as it went
 * in may come before it), is `untrusted` whoever sent it. The words decide that, never the sender, so that no way of sending one can lift it.
 */
export const promptIntegrity = (sentBy: unknown, prompt: unknown): Integrity =>
  (String(prompt ?? '').includes(NOTE_FROM_FLEET) ? 'untrusted' : sentBy === 'human' ? 'principal' : sentBy === 'system' ? 'model' : 'untrusted');

/**
 * The integrity of a session's conversation from its events (oldest first): the lowest integrity of every tool called,
 * every prompt, every `memory.read` and every `fleet.read.unfiltered` (always `untrusted`) since Claude Code last started it
 * fresh, with an empty context. A tool counts from
 * its call: one that fails has no PostToolUse, and Claude reads its whole output all the same. Fleet's own note on a release
 * (a prompt that holds its mark `[Fleet]`, wherever it stands: keys typed as it went in may come before it) counts as
 * `untrusted` whoever sent it (promptIntegrity), as `fleet_last_message` does: it quotes commit subjects and what a failed
 * build printed, which `fleet_status` only counts (A-3). A `startup` is
 * that always; a `clear` only until her process resumes one: that may be the conversation from before the /clear (a /resume
 * typed in her terminal, a /clear that was a background copy's, a node of an older release; the hook does not say which), with
 * all it had read, so the walk goes on past it, and past a `startup` that began the /clear's own conversation anew (a restart
 * with nothing said since). No prompt resets anything. With no fresh start in sight, `untrusted`.
 */
export function conversationTaint(events: readonly FleetEvent[]): Integrity {
  let taint: Integrity = 'principal';
  let resumed = false;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const d = (e.data ?? {}) as Record<string, unknown>;
    if (e.kind === 'hook.SessionStart') {
      if (d.source === 'startup' ? !resumed || !ofClear(events, i) : d.source === 'clear' && !resumed) return taint;
      if (d.source !== 'clear' && d.source !== 'compact') resumed = true;
    }
    // A tool that failed was read as well: its error can be anybody's words.
    if (e.kind === 'hook.PreToolUse' || e.kind === 'hook.PostToolUse' || e.kind === 'hook.PostToolUseFailure') taint = meet(taint, toolIntegrity(String(d.tool ?? '')));
    if (e.kind === 'hook.UserPromptSubmit') taint = meet(taint, promptIntegrity(d.sentBy, d.prompt));
    if (e.kind === MEMORY_READ) taint = meet(taint, integrityOr(d.floor));
    if (e.kind === UNFILTERED_READ) taint = meet(taint, 'untrusted');
  }
  return 'untrusted';
}

/** Whether the `startup` at `i` began a /clear's conversation anew: the start before it, other startups aside, is that `clear`. */
function ofClear(events: readonly FleetEvent[], i: number): boolean {
  const before = events.slice(0, i).findLast((e) => e.kind === 'hook.SessionStart' && (e.data as { source?: unknown } | undefined)?.source !== 'startup');
  return (before?.data as { source?: unknown } | undefined)?.source === 'clear';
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
