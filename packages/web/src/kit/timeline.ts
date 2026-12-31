// What the timeline of one session says of its events: each thing once. A change of state is its badge's to say, a tool that
// has finished is one line and not two, and a prompt whose sender is on record is not said again as «received». Pure.
import type { FleetEvent } from '@fleet/protocol';
import { promptMadeOf, promptWords, withoutPictures } from '@fleet/protocol/browser';

/** Never said here; all stay in the hub's log. (What Claude wrote between two steps stands in the conversation, among them.) */
const NEVER = new Set(['session.state', 'audit.gate.shadow', 'hook.MessageDisplay', 'audit.picture']); // (of a picture, the message it goes with says it)
const ENDS = new Set(['hook.PostToolUse', 'hook.PostToolUseFailure']);
/** The node passes on the beginning of a prompt, so long (node session/signals.ts), with the line that stands for its pictures; its record has as much of the words alone. */
const PROMPT_CAP = 2000;

/** `events`: one session's, the oldest first, as the page has them. */
export function timelineOf(events: readonly FleetEvent[]): FleetEvent[] {
  const said = new Set<FleetEvent>();
  // Read from the newest: each end answers for the nearest start of the same tool before it. A tool that still runs, or
  // was refused, has no end: its start stays.
  const ends = new Map<unknown, number>();
  // A prompt and the record of who sent it are written a moment apart, in either order: each record answers for one prompt, and one prompt can be several that waited.
  let records = events.flatMap((e) => (e.kind === 'audit.prompt' && !e.data.refused && typeof e.data.text === 'string' ? [{ words: promptWords(e.data.text) }] : []));
  const add = (to: Map<unknown, number>, key: unknown) => to.set(key, (to.get(key) ?? 0) + 1);
  const take = (from: Map<unknown, number>, key: unknown, e: FleetEvent) => { const left = from.get(key) ?? 0; if (left) { from.set(key, left - 1); said.add(e); } };
  const recorded = (e: FleetEvent, prompt: string) => {
    const { words } = withoutPictures(prompt), none = records.find((r) => !r.words);
    const by = promptWords(words) ? promptMadeOf(words, records.filter((r) => r.words), (r) => r.words, { cut: prompt.length >= PROMPT_CAP }) : none && [none];
    if (by?.length) { said.add(e); records = records.filter((r) => !by.includes(r)); }
  };
  for (const e of [...events].reverse()) {
    if (ENDS.has(e.kind)) add(ends, e.data.tool);
    if (e.kind === 'hook.PreToolUse') take(ends, e.data.tool, e);
    if (e.kind === 'hook.UserPromptSubmit' && typeof e.data.prompt === 'string') recorded(e, e.data.prompt);
  }
  return events.filter((e) => !NEVER.has(e.kind) && !said.has(e));
}
