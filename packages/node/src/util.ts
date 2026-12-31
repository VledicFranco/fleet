// Small helpers the whole node shares (a leaf: it imports no other part of the node): sleep, ISO time, random ids and
// secrets, atomic JSON writes, predicate waiters, and the containment check for workdir roots.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const now = () => new Date().toISOString();
export const randomId = (prefix: string, bytes = 4) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
export const secret = () => crypto.randomBytes(24).toString('base64url');

/**
 * What the system refused, for whoever is not at this computer: its code alone, for its own words hold the file's path, home folder and all, and
 * what the node answers is shown on the page and kept in the hub's log. Those words go in this node's own log, after `what`: they say which file it
 * was, or, as a folder was to go with all in it, which folder.
 */
export function loggedCode(what: string, e: unknown): string {
  console.error(`[fleet-node] ${what}: ${e instanceof Error ? e.message : String(e)}`);
  return String((e as { code?: unknown } | null)?.code ?? 'unknown');
}

/** Removes a session's folder and all in it, its images too. */
export function removeFiles(dir: string): void {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { throw new Error(`could not remove its files from its computer (${loggedCode('a session\'s files could not be removed', e)})`); }
}

/** `mode` for a file that holds tokens (state.json: a supervisor's API token, a session's vault token). */
export function writeJsonAtomic(file: string, data: unknown, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), mode === undefined ? undefined : { mode });
  // A tmp file a crash left behind keeps its old mode through writeFileSync.
  if (mode !== undefined && process.platform !== 'win32') fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

/** For a stop: one step that fails is logged and the next ones still run. */
export function safely(what: string, fn: () => void): void {
  try { fn(); } catch (e) { console.error(`[fleet-node] ${what} failed:`, e); }
}

/** Deletes what a kill in the middle of writeJsonAtomic left in `dir` (it may quote prompts or hold a token). Only the daemon that holds the data dir calls it. */
export function dropTemps(dir: string): void {
  for (const f of fs.readdirSync(dir)) if (/\.json\.\d+\.tmp$/.test(f)) try { fs.rmSync(path.join(dir, f), { force: true }); } catch { /* held by another program: the next start tries again */ }
}

/** Resolves when pred() is true (checked on every notify()) or after timeoutMs (resolves false). */
export class Waiters {
  private list: Array<{ pred: () => boolean; resolve: (ok: boolean) => void; t: NodeJS.Timeout }> = [];
  wait(pred: () => boolean, timeoutMs: number): Promise<boolean> {
    if (pred()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const entry = { pred, resolve, t: setTimeout(() => { this.list = this.list.filter((e) => e !== entry); resolve(false); }, timeoutMs) };
      this.list.push(entry);
    });
  }
  notify(): void {
    for (const e of [...this.list]) if (e.pred()) { clearTimeout(e.t); this.list = this.list.filter((x) => x !== e); e.resolve(true); }
  }
}

export function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
