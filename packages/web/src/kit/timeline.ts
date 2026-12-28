// What the timeline of one session says of its events: each thing once. A change of state is its badge's to say, a tool that
// has finished is one line and not two, and a prompt whose sender is on record is not said again as «received». Pure.
import type { FleetEvent } from '@fleet/protocol';

/** Never said here; all stay in the hub's log. (What Claude wrote between two steps stands in the conversation, among them.) */
const NEVER = new Set(['session.state', 'audit.gate.shadow', 'hook.MessageDisplay']);
const ENDS = new Set(['hook.PostToolUse', 'hook.PostToolUseFailure']);

/** `events`: one session's, the oldest first, as the page has them. */
export function timelineOf(events: readonly FleetEvent[]): FleetEvent[] {
  const said = new Set<FleetEvent>();
  // Read from the newest: each end answers for the nearest start of the same tool before it. A tool that still runs, or
  // was refused, has no end: its start stays.
  const ends = new Map<unknown, number>();
  // A prompt and the record of who sent it are written a moment apart, in either order: each record answers for one prompt.
  const records = new Map<unknown, number>();
  const add = (to: Map<unknown, number>, key: unknown) => to.set(key, (to.get(key) ?? 0) + 1);
  const take = (from: Map<unknown, number>, key: unknown, e: FleetEvent) => { const left = from.get(key) ?? 0; if (left) { from.set(key, left - 1); said.add(e); } };
  const words = (v: unknown) => (typeof v === 'string' ? v.trim() : null);
  for (const e of events) if (e.kind === 'audit.prompt' && !e.data.refused && words(e.data.text)) add(records, words(e.data.text));
  for (const e of [...events].reverse()) {
    if (ENDS.has(e.kind)) add(ends, e.data.tool);
    if (e.kind === 'hook.PreToolUse') take(ends, e.data.tool, e);
    if (e.kind === 'hook.UserPromptSubmit') take(records, words(e.data.prompt), e);
  }
  return events.filter((e) => !NEVER.has(e.kind) && !said.has(e));
}
