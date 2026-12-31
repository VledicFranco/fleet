// An objective in the owner's words: what is next, what it waits for, and each line of its timeline. Pure but for the
// commander's name, which Fleet's own words say by the name she goes by (`named`).
import type { WaitsFor, Workstream, WorkstreamEntry, WorkstreamSource } from '@fleet/protocol';
import { named } from '../data/index.ts';
import { taskReasonText, taskStatusText, whenText } from '../kit/index.ts';

const two = (n: number): string => String(n).padStart(2, '0');
/** The day it is where the owner is, as the hub writes a day. */
const dayOf = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** What it waits for, in one line. A day is a day wherever the owner is (`whenText`); one that is over is no wait any more, and says so. */
export function waitsText(w: Pick<WaitsFor, 'kind' | 'what'>, now = new Date(), locale?: string): string {
  if (w.kind !== 'date') return `Waits for ${w.what}`;
  const when = whenText(w.what, now, locale), today = dayOf(now);
  return w.what > today ? `Waits until ${when}` : w.what === today ? 'Its day is today' : `Its day was ${when}`;
}

export const nextText = (step: string): string => `Next: ${step}`;

/** The one line worth reading of it from afar: what holds it up comes before what is to be done then. */
export function gistOf(w: Pick<Workstream, 'next' | 'waits'>, now = new Date(), locale?: string): string {
  return w.waits ? waitsText(w.waits, now, locale) : w.next ? nextText(w.next.step) : 'No next step yet';
}

/** Of a to-do (A-13): that it is one, and who does it. */
export const todoText = (doer: NonNullable<Workstream['todo']>): string => (doer === 'owner' ? 'To-do, yours' : named("To-do, Lysica's"));

/** Who wrote something, by the credential it came with. */
export const whoText = (by: WorkstreamSource): string => (by === 'owner' ? 'You' : by === 'lysica' ? named('Lysica') : 'Fleet');

/** `#`: the task, by its number, so that the line of its end finds that of its start. */
const WHAT: Record<WorkstreamEntry['kind'], string> = {
  note: 'Note', event: 'Happened', decision: 'Decided', task_started: 'Task # started', plan: 'Plan', closed: 'Closed', reopened: 'Taken up again', task_finished: 'Task # ended',
};
/** The hub's own line for the end of a task (hub workstreams/store.ts, `end`), whose words are codes. */
const ENDED = /^Task \d+ ended: (\w+)(?: \((.+)\))?$/s;

/** A line of the timeline: what it is, whose hand it is in, its words, and whether these are somebody else's. */
export function entryWords(e: WorkstreamEntry): { what: string; who: string; text: string; outside: boolean } {
  const ended = e.kind === 'task_finished' ? ENDED.exec(e.text) : null;
  const text = ended ? `${taskStatusText(ended[1]).replace(/^ended /, '').replace(/^./, (c) => c.toUpperCase())}${ended[2] ? `: ${taskReasonText(ended[2])}` : ''}` : e.kind === 'reopened' ? '' : e.text;
  return { what: (WHAT[e.kind] ?? e.kind).replace('#', String(e.task ?? '')).replace('  ', ' '), who: whoText(e.source), text, outside: e.outside === true };
}
