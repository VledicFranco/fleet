// What a node's sessions take (O-12): the reading each node sends its hub every few seconds. Numbers and session ids
// only: no program is named here (those the owner listed are told in a message of their own, presence.ts). A hub from before it
// ignores the message (it drops what its schema does not know), and a node from before it sends none.
import { z } from 'zod';

/** One running session: its `claude` and everything it started. 1 MB is 1024 x 1024 bytes, everywhere here. */
export const SessionUse = z.object({
  sessionId: z.string(),
  /** Memory its processes hold for themselves, in RAM or paged out: program files shared with others are left out, so sessions can be added up. */
  memMb: z.number(),
  /** CPU since the reading before, in % of one core (250 is two and a half cores); null in its first reading. */
  cpuPct: z.number().nullable(),
  /** How many processes it is. */
  procs: z.number(),
});
export type SessionUse = z.infer<typeof SessionUse>;

/** The whole computer, or the container the node runs in where that has a limit of its own. `memMb` is its RAM in use. */
export const NodeUse = z.object({
  memMb: z.number(),
  totalMb: z.number(),
  cpuPct: z.number().nullable(),
  cores: z.number(),
  /** All its sessions together, and the most the owner lets them take (FLEET_MAX_MEMORY_MB); null: no limit. */
  sessionsMb: z.number(),
  limitMb: z.number().nullable(),
  /**
   * Why it would refuse a new worker now, in its own words, or null: past that limit (with a check of Fleet's own that did not end, too), what just started or a short check of
   * Fleet's own keeps the rest of it, or a limit the owner wrote, this one or FLEET_MAX_SESSIONS, cannot be read (`limitMb` is null then too). No session's name is in it.
   */
  refuses: z.string().nullable().optional(),
});
export type NodeUse = z.infer<typeof NodeUse>;

export const ResourceReading = z.object({
  /** On the node's clock. */
  at: z.string(),
  /** How long asking the operating system took. */
  tookMs: z.number(),
  node: NodeUse,
  sessions: z.array(SessionUse),
});
export type ResourceReading = z.infer<typeof ResourceReading>;

/** node -> hub, only while linked: a reading is never queued, the next one replaces it. */
export const ResourcesMessage = z.object({ t: z.literal('resources'), reading: ResourceReading });

/** One node in `GET /api/resources`: its latest reading. */
export interface NodeResources extends ResourceReading { nodeId: string }
