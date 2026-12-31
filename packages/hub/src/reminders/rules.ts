// When an open workstream comes back to Lysica (V-13), pure: the day it waits for has come, or nothing was written on it for
// three whole days, or as many as its domain has (V-17). Both go by the days on the owner's clock, so all that comes back on one day comes as that day begins, in
// one go. A to-do of the owner's (A-13) comes for its day alone, and the card that says it ends with it. The words are Fleet's own, a workstream's number and a day: nothing written on it is in them.
import { EVENT_LIMITS, type NewOutsideEvent, type OutsideEvent, type Workstream } from '@fleet/protocol';
import { dayIn } from '../days.ts';
import { COMES_BACK } from '../workstreams/index.ts';

const DAY_MS = 86_400_000;
/** So many whole days without a word, and it went quiet: where its domain sets no patience of its own (`quietDays`, V-17). */
const QUIET_DAYS = 3;
/**
 * For so many days a day that came is brought: ten fewer than the door remembers what was decided, so it still knows the day
 * when this ends, wherever the owner travelled meanwhile, and no day comes twice. After that only a silence brings one back.
 */
const DUE_DAYS = EVENT_LIMITS.decidedDays - 10;

export interface Back { origin: 'due' | 'quiet'; event: NewOutsideEvent }

/** From one day (YYYY-MM-DD) to another: 1 from today to tomorrow. */
const daysTo = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/**
 * Why `w`, an open one, has come back by now, on the clock in `zone`; `quietDays`: the patience of its domain. The same answer at every look while it stands: the key is
 * what the door keeps an event once by, so it holds the day itself, or when `w` was last written on, and nothing that a restart
 * or the same day set again would change.
 */
export function cameBack(w: Workstream, now: number, zone: string, quietDays: number = QUIET_DAYS): Back[] {
  const dayOf = dayIn(zone), today = dayOf(now), written = dayOf(Date.parse(w.updatedAt));
  const waited = w.waits?.kind === 'date' ? w.waits.what : null;
  const back = (origin: Back['origin'], key: string, day: string, summary: string): Back =>
    ({ origin, event: { kind: `workstream.${origin}`, key: `${w.id}:${key}`, summary, payload: { workstream: w.id, day } } });
  const out: Back[] = [];
  const over = waited === null ? -1 : daysTo(waited, today);
  if (waited !== null && over >= 0 && over < DUE_DAYS) out.push(back('due', waited, waited, `Workstream ${w.id} waited for ${waited}, and that day has come`));
  // The days before the one it waited for were no silence: they count from that day. A to-do of the owner's is theirs to do, and never asked after.
  if (w.todo !== 'owner' && Math.min(daysTo(written, today), daysTo(waited ?? written, today)) > quietDays) {
    out.push(back('quiet', w.updatedAt, written, `Workstream ${w.id} went quiet: nothing was written on it since ${written}`));
  }
  return out;
}

/** The workstream and the day that an event of the origin `due` says, as `cameBack` keyed it; null for any other. By its source, which the hub joins: a kind may be its sender's own word. */
export function saysDay({ source, key }: Pick<OutsideEvent, 'source' | 'key'>): { workstream: number; day: string } | null {
  const [, id, day] = (source === `${COMES_BACK}.due` && /^(\d+):(\d{4}-\d\d-\d\d)$/.exec(key)) || [];
  return id && day ? { workstream: Number(id), day } : null;
}

/**
 * Whether the to-do `w` needs no answer any more to a card asked at `asked` because its `day` had come: since then it was closed, or it is the
 * owner's and was given another day. What was so before she knew as she asked. One she does herself keeps its card until it is closed (there it
 * asks whether she may), and what is no to-do keeps it whatever becomes of it: a new step answers no question.
 */
export function endsCard(w: Workstream, day: string, asked: string): boolean {
  if (!w.todo) return false;
  if (w.closed) return w.closed.at >= asked;
  return w.todo === 'owner' && w.waits?.kind === 'date' && w.waits.what !== day && w.waits.at >= asked;
}
