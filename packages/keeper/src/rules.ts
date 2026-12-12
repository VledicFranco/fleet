// The keeper's decisions, as pure functions (ADR-006): which refs it accepts, what it tries to run at start, how long
// it waits before restarting a process that died, when a release that keeps dying goes back to the one before, whether
// a new hub passed its canary, and which release directories it may delete.

/** A ref the keeper hands to git: a branch, tag, sha or `HEAD~n`-style name, never an option or a range. */
export function validRef(ref: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._/@^~-]{0,199}$/.test(ref) && !ref.includes('..');
}

/** What to run at start, in order: the committed release, the one before it, then the source checkout (null). */
export function startChain(current: string | null, previous: string | null): Array<string | null> {
  const out: Array<string | null> = [current];
  if (previous !== current) out.push(previous);
  if (!out.includes(null)) out.push(null);
  return out;
}

/** The wait before restarting a process after its nth consecutive failure: 1 s, doubling, at most 30 s. */
export function restartDelay(failures: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, failures - 1));
}

/** Three exits within two minutes: this release cannot stay up. */
export function crashLoop(exits: number[], now: number, windowMs = 120_000, limit = 3): boolean {
  return exits.filter((t) => now - t <= windowMs).length >= limit;
}

/** What a hub says about itself when asked (`health?`). */
export interface HubHealth { ok: boolean; detail: string; nodes?: string[] }

/** The hub canary: the new hub answers its health check and has every node the old hub had before the switch. */
export function hubVerdict(before: string[], after: HubHealth): { ok: boolean; reason: string } {
  if (!after.ok) return { ok: false, reason: `the new hub is not healthy: ${after.detail || 'no answer'}` };
  const linked = new Set(after.nodes ?? []);
  const missing = before.filter((id) => !linked.has(id));
  if (missing.length) return { ok: false, reason: `${missing.length} of ${before.length} node(s) did not reconnect to the new hub` };
  return { ok: true, reason: `${linked.size} node(s) linked` };
}

/** Release directories to delete: every one not in use, past the `keep` newest. */
export function releasesToDelete(dirs: Array<{ name: string; mtimeMs: number }>, inUse: Set<string>, keep = 3): string[] {
  return [...dirs]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .filter((d, i) => i >= keep && !inUse.has(d.name))
    .map((d) => d.name);
}

/** A release, as people read it: its first 12 characters, or "source" for the checkout the keeper runs from. */
export function label(release: string | null): string {
  return release ? release.slice(0, 12) : 'source';
}
