// What the owner uses a computer for (E-11): the file in which they name the programs to look out for there and how much memory
// must stay free, and how that computer then stands, as its node tells the hub. The file lies on the computer it is about, and
// only names from it are ever in the message: what else runs there never leaves the computer. A hub from before it drops the
// message, and a node from before it sends none. Both grow by optional keys only.
import { z } from 'zod';

export const PRESENCE_LIMITS = { programs: 50, name: 100 } as const;

/** A program by its file's name alone: no folder, no control character. */
export const ProgramName = z.string().trim().min(1).max(PRESENCE_LIMITS.name).refine((n) => !/[\\/\p{Cc}]/u.test(n), 'a program is written by its file\'s name alone, such as game.exe, without its folder');

/** One program, however it is spelled: small letters, and no `.exe` at its end. The node and the hub both compare by it. */
export const programKey = (name: string): string => name.normalize('NFC').toLowerCase().replace(/\.exe$/, '');

/** `presence.json` in the node's data folder. */
export const PresenceFile = z.object({
  programs: z.array(ProgramName).max(PRESENCE_LIMITS.programs).default(() => []),
  /** Memory is short on this computer while less than this is free, in MB of 1024 x 1024 bytes. */
  freeMemoryMb: z.number().int().min(1).max(1_000_000).optional(),
}).strict();
export type PresenceFile = z.infer<typeof PresenceFile>;

const When = z.string().datetime().max(40);

/** node -> hub, only while linked and never queued: how the computer stands, whole, after each welcome and as it changes. */
export const PresenceMessage = z.object({
  t: z.literal('presence'),
  /** When it was read, on the node's clock. */
  at: When,
  /** There is a file. False: whatever this computer told before is over. */
  watching: z.boolean(),
  /** Those of the owner's list that run, each as they wrote it. */
  programs: z.array(z.object({ name: ProgramName, since: When })).max(PRESENCE_LIMITS.programs),
  /** Free at the last reading. A change of this alone is not sent. */
  freeMb: z.number().int().nonnegative(),
  /** Memory is short, since then, under that threshold. Null: it is not, or there is no threshold. Absent: not known yet (the node has just started), so what it told before stands. */
  low: z.object({ since: When, belowMb: z.number().int().positive() }).nullable().optional(),
  /** The file has a mistake on this line (null: it cannot be read), so `programs` and `low` say nothing. What it is stands in the node's log alone. */
  mistake: z.object({ line: z.number().int().min(1).nullable() }).optional(),
});
export type PresenceMessage = z.infer<typeof PresenceMessage>;
export type LowMemory = NonNullable<PresenceMessage['low']>;
