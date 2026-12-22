// The keeper channel (ADR-006): what fleet-keeper and the hub or node process it runs say to each other over Node's IPC
// channel (child_process stdio 'ipc'). The keeper owns the hub's public port and the releases; the process it runs says
// when it is ready and whether it is healthy, and asks for a release (the hub) or for a restart into one (a node).
import { z } from 'zod';
import { Actor } from './model.ts';

// A node's exit codes for its keeper. Never renumber them: the keeper is not released (it runs from the checkout), and
// the node it runs is usually a release built from another commit, so a keeper reads the codes of nodes older and
// newer than itself (keeper.test.ts).
/** A node's exit code for a configuration it refuses (no token, another node on its data dir): its keeper stops. */
export const NODE_EXIT_REFUSED = 2;
/** A node's exit code for a data dir held by a node a keeper killed hard left, still stopping: its keeper retries. */
export const NODE_EXIT_HELD = 3;
/**
 * The hub's exit code for a configuration it refuses (a domains file with a mistake in it, ADR-021): no release's fault, so
 * its keeper tries the same release again until the file is right, and never goes back to an older one. The same rule: never
 * renumber it.
 */
export const HUB_EXIT_REFUSED = 2;

/** A release id: the full sha of the commit it was built from. */
export const RELEASE_ID = /^[0-9a-f]{40}$/;

/**
 * How long a node waits for its keeper to build a release (`prepare`). The keeper's slowest build fits in it, and the
 * hub's wait for the node outlasts it, so each side hears how the one inside it ended (ADR-006).
 */
export const RELEASE_PREPARE_MS = 45 * 60_000;

/**
 * How long the hub waits for its keeper to answer a release request: past the keeper's slowest answer (tested there).
 * A caller of POST /api/release waits longer, and under 300 s: Node's fetch gives up on a response's headers then.
 */
export const RELEASE_ANSWER_MS = 270_000;

/** Claude's credentials (P-3): never passed to a process Fleet starts, whether `claude` or a hub or node a keeper runs. */
export const CLAUDE_CREDENTIAL_ENV: readonly string[] = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

/** A ref the keeper hands to git: a branch, tag, sha or `HEAD~n`-style name, never an option, a range or `@{…}`. */
export function validRef(ref: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._/^~-]{0,199}$/.test(ref) && !ref.includes('..');
}

/** How many commit subjects a release's changes carry at most, newest first; `total` says how many there are. */
export const RELEASE_SUBJECTS = 30;

/**
 * What a release changes against the one it replaces, read from the repository by the keeper: the one-line subjects of
 * the commits it adds, newest first and at most RELEASE_SUBJECTS (merge commits left out: what they bring in is listed
 * itself), how many it adds, and how many the release before had that this one has not (an older commit, or another
 * branch, released). Only subjects, which are the owner's repository's own text: never a body, a pull request or an issue.
 */
export const ReleaseChanges = z.object({ subjects: z.array(z.string()), total: z.number().int(), dropped: z.number().int() });
export type ReleaseChanges = z.infer<typeof ReleaseChanges>;

/** From the hub or node process to its keeper. */
export const ToKeeper = z.discriminatedUnion('t', [
  /** Hub: initialised and serving on its private loopback `port`, where the keeper probes it before routing to it. */
  z.object({ t: z.literal('ready'), port: z.number().int() }),
  /** Node: the hub accepted its link (welcome), after the sessions it had to resume were started. */
  z.object({ t: z.literal('up') }),
  /**
   * The answer to `health?`. Hub: `nodes` are the ids of the nodes linked to it that answer a ping (within 2 s);
   * `restarting`, those not linked that told it they are restarting into a release (their own update), which take
   * longer to come back.
   */
  z.object({ t: z.literal('health'), id: z.number(), ok: z.boolean(), detail: z.string(), nodes: z.array(z.string()).optional(), restarting: z.array(z.string()).optional() }),
  /** Hub: the owner or the supervisor asks for a release of `ref` (a branch, tag or sha of the keeper's repository). */
  z.object({ t: z.literal('release'), id: z.number(), ref: z.string().refine(validRef), actor: Actor }),
  /** Node: build `release` on this computer; the keeper answers `prepared`. */
  z.object({ t: z.literal('prepare'), id: z.number(), release: z.string().regex(RELEASE_ID) }),
  /** Node: its sessions are quiet; may it stop now for the keeper to start `release`? The keeper answers `switched`. */
  z.object({ t: z.literal('switch'), id: z.number(), release: z.string().regex(RELEASE_ID) }),
]);
export type ToKeeper = z.infer<typeof ToKeeper>;

/** Hub: a step of a release, recorded as the event `release.<kind>`. One that ends it (failed, rolled-back) has an `id` in its data. */
const ReleaseStep = z.object({ t: z.literal('release.event'), kind: z.string(), data: z.record(z.unknown()) });
/**
 * The release you run is final (it passed its canary); `previous` is what ran before. The hub then updates the nodes.
 * Hub: `changes` is what it brings; absent when the keeper cannot tell (a checkout ran before) or is an older one. One
 * that does not read counts as absent: the message still ends the canary and starts the rollout. `id`: this end's;
 * absent when the release ran already, and from an older keeper.
 */
const Committed = z.object({ t: z.literal('committed'), release: z.string(), previous: z.string().nullable(), changes: ReleaseChanges.optional().catch(undefined), id: z.string().optional() });

/** From the keeper to the process it runs. A `conn` message carries the accepted socket as its handle. */
export const FromKeeper = z.discriminatedUnion('t', [
  /** Hub: a connection accepted on the public port, for you to serve. */
  z.object({ t: z.literal('conn') }),
  /** Hub: the public port is routed to you now (start, promotion, or a rollback back to you). */
  z.object({ t: z.literal('active') }),
  /** Hub: another hub took the public port: close your sockets with 1012 so every peer redials it, and serve no more. */
  z.object({ t: z.literal('standby') }),
  z.object({ t: z.literal('health?'), id: z.number() }),
  /** Hub: the answer to `release`: accepted (with the commit it resolved to; `current` when it already runs it) or why not. */
  z.object({ t: z.literal('release.answer'), id: z.number(), ok: z.boolean(), release: z.string().optional(), current: z.boolean().optional(), status: z.number().optional(), error: z.string().optional() }),
  ReleaseStep,
  /**
   * Hub: how a release before ended, and when (`at`), said to every hub that gets the port (O-18). Recorded only if no hub
   * recorded it yet. A message of its own: a hub from before it drops it, where it would record the end a second time.
   */
  z.object({ t: z.literal('release.again'), at: z.string(), ended: z.discriminatedUnion('t', [ReleaseStep, Committed]) }),
  /** Node: the answer to `prepare`. */
  z.object({ t: z.literal('prepared'), id: z.number(), ok: z.boolean(), error: z.string().optional() }),
  Committed,
  /**
   * Node: the answer to `switch`. `ok`: stop now, the keeper starts the release once you have exited. Otherwise
   * `error` says why not; `retry` when it is only not yet (the keeper is still watching this release's canary).
   */
  z.object({ t: z.literal('switched'), id: z.number(), ok: z.boolean(), retry: z.boolean().optional(), error: z.string().optional() }),
  /** Node: `release` failed its canary and you are what runs again. */
  z.object({ t: z.literal('rolled-back'), release: z.string(), reason: z.string() }),
]);
export type FromKeeper = z.infer<typeof FromKeeper>;
