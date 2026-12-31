// How a computer stands, from one reading to the next (E-11; pure): which of the owner's programs run, and whether memory is
// short. Each waits a while before it is over, so that a program that starts itself anew, or free memory that moves around the
// threshold, is not told over and over.
import { programKey, type LowMemory, type PresenceFile } from '@fleet/protocol';

/** A program is over once no reading has had it for this long. That it started is told at once. */
const STOPPED_MS = 60_000;
/** Memory is short once it has been under the threshold for this long, and enough again once it has been well above it for that long. */
const LOW_MS = 30_000;
const ENOUGH_MS = 60_000;

/** Times in milliseconds are on the clock that never jumps (`Seen.ms`). */
export interface Stand {
  /** Those of the list that run, by `programKey`. `goneAt`: since when no reading has it. */
  programs: ReadonlyMap<string, { name: string; since: string; goneAt: number | null }>;
  /** Null: not short, or no threshold. Undefined: not known yet, as when the node has just started. */
  low: LowMemory | null | undefined;
  /** What memory is turning to, and since when. */
  turning: { to: 'low' | 'enough'; ms: number } | null;
}

/** One reading. `running`: the `programKey` of every program that runs, whoever listed it; it goes no further than this. */
export interface Seen { running: ReadonlySet<string>; freeMb: number; totalMb: number; ms: number; at: string }

export const NOTHING: Stand = { programs: new Map(), low: undefined, turning: null };

export function next(was: Stand, list: PresenceFile, seen: Seen): Stand {
  return { programs: programsOf(was.programs, list.programs, seen), ...memoryOf(was, list.freeMemoryMb, seen) };
}

/** One that is taken off the list is over at once. */
function programsOf(was: Stand['programs'], list: readonly string[], { running, ms, at }: Seen): Stand['programs'] {
  const now = new Map<string, { name: string; since: string; goneAt: number | null }>();
  for (const name of list) {
    const key = programKey(name), before = was.get(key);
    if (now.has(key)) continue; // written twice, in two spellings
    if (running.has(key)) now.set(key, { name, since: before?.since ?? at, goneAt: null });
    else if (before && ms - (before.goneAt ?? ms) < STOPPED_MS) now.set(key, { ...before, name, goneAt: before.goneAt ?? ms });
  }
  return now;
}

function memoryOf({ low, turning }: Stand, belowMb: number | undefined, { freeMb, totalMb, ms, at }: Seen): Pick<Stand, 'low' | 'turning'> {
  if (belowMb === undefined) return { low: null, turning: null };
  // A quarter above the threshold, or halfway to all the memory there is where that is less: it can always be reached.
  const enoughMb = Math.min(belowMb * 1.25, (belowMb + totalMb) / 2);
  const to = freeMb < belowMb ? 'low' : freeMb >= enoughMb ? 'enough' : null;
  const stands = low === undefined ? null : low ? 'low' : 'enough';
  if (to === null || to === stands) return { low, turning: null };
  const from = turning?.to === to ? turning.ms : ms;
  if (ms - from < (to === 'low' ? LOW_MS : ENOUGH_MS)) return { low, turning: { to, ms: from } };
  return { low: to === 'low' ? { since: at, belowMb } : null, turning: null };
}
