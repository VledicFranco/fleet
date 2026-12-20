// Small helpers the whole node shares (a leaf: it imports no other part of the node): sleep, ISO time, random ids and
// secrets, atomic JSON writes, predicate waiters, and a folder's one spelling and the containment check for workdir roots.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const now = () => new Date().toISOString();
export const randomId = (prefix: string, bytes = 4) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
export const secret = () => crypto.randomBytes(24).toString('base64url');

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

/**
 * The one spelling of a path that exists: links followed and, on Windows, as the disk has it. That is the system's word
 * (`native`); Node's own walk along the path leaves a short name as it is (`BAKERY~1`), and so gives one folder two
 * spellings. But of a folder on a mapped drive (`Z:\work`) the system says the server's path, and cmd.exe cannot run in one
 * of those: it runs in C:\Windows instead and reports success. Such a folder keeps its drive, as Node walks it.
 */
export function realPath(p: string, native: (p: string) => string = fs.realpathSync.native, walk: (p: string) => string = fs.realpathSync): string {
  let said: string | null = null;
  try { said = native(p); } catch { /* nothing there, or a drive that cannot say: the walk tells which */ }
  return usable(p, said) ?? walk(p);
}

/** `realPath` without holding the thread up: the system may look for a folder on a server that is off for 20 s. */
export async function realPathAsync(p: string, native: (p: string) => Promise<string> = fs.promises.realpath, walk: (p: string) => Promise<string> = promisify(fs.realpath)): Promise<string> {
  return usable(p, await native(p).catch(() => null)) ?? walk(p);
}

const usable = (p: string, said: string | null) => (said?.startsWith('\\\\') && !p.startsWith('\\\\') ? null : said);

export function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
