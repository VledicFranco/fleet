// A session's browser (ADR-010): the `playwright` MCP server entry for the code this daemon runs now (this node
// binary and the @playwright/mcp CLI of this release), and its persistent profile folder under the data dir, made
// private (0700) before the browser starts. A profile outlives its sessions: forgetting one never deletes it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileKey, VAULT_NAME, type SessionBrowser } from '@fleet/protocol';
import { playwrightServer, type BrowserEntry } from './launch.ts';

/**
 * Where a named profile lives: `<data>/browser-profiles/<profileKey(name)>`, so `Work` and `work` are one folder on
 * every file system, as they are one record on the hub. A name is never a path (VAULT_NAME).
 */
export function profileDir(dataDir: string, profile: string): string {
  if (!VAULT_NAME.test(profile)) throw new Error(`not a browser profile name: ${JSON.stringify(profile)}`);
  return path.join(dataDir, 'browser-profiles', profileKey(profile));
}

let cli: string | null = null;

/** The @playwright/mcp CLI this release installed, from its package.json's `bin`. */
export function playwrightCli(): string {
  if (cli) return cli;
  const pkgFile = fileURLToPath(import.meta.resolve('@playwright/mcp/package.json'));
  const bin = (JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === 'string' ? bin : bin?.['playwright-mcp'] ?? Object.values(bin ?? {})[0];
  if (!rel) throw new Error('@playwright/mcp has no bin in its package.json');
  cli = path.resolve(path.dirname(pkgFile), rel);
  return cli;
}

/** A folder's identity (device and inode), or null when nothing is there: two names for one folder have the same. */
function folderId(p: string): string | null {
  const st = fs.statSync(p, { bigint: true, throwIfNoEntry: false });
  return st ? `${st.dev}:${st.ino}` : null;
}

const nodeLog = (m: string) => console.error(`[fleet-node] ${m}`);

/**
 * A profile folder made under its name before folders were keyed (`browser-profiles/Work` on a case-sensitive file
 * system) is moved to its key, so its logins are not left behind, whatever case the spawn asks with: the folder named
 * as asked if there is one, else the only folder whose key matches (with several, which one holds the logins is the
 * owner's call: none moves). Where anything is at the key already (a folder, or a link even to nothing: never
 * replaced), or the file system ignores case (the two are one folder), nothing moves. A folder under another case of
 * the name that stays (`WORK` beside `work`) is not used: `log` names it (names only, no paths) at each start, so the
 * owner can merge or delete it.
 */
export function adoptLegacyProfile(dataDir: string, profile: string, log: (m: string) => void = nodeLog): void {
  const root = path.join(dataDir, 'browser-profiles');
  const key = profileKey(profile);
  const keyed = profileDir(dataDir, profile);
  let names: string[];
  try { names = fs.readdirSync(root); } catch { return; }
  let variants = names.filter((n) => n !== key && profileKey(n) === key && fs.lstatSync(path.join(root, n), { throwIfNoEntry: false })?.isDirectory());
  if (!fs.lstatSync(keyed, { throwIfNoEntry: false })) {
    const legacy = variants.includes(profile) ? profile : variants.length === 1 ? variants[0] : null;
    if (legacy) {
      fs.renameSync(path.join(root, legacy), keyed);
      variants = variants.filter((n) => n !== legacy);
    }
  }
  const keyedId = folderId(keyed);
  for (const n of variants) {
    // The key's own folder under the case it was made with (a case-insensitive file system): the same folder.
    if (keyedId !== null && folderId(path.join(root, n)) === keyedId) continue;
    log(`browser profile ${key}: the folder ${n} is the same name in another case and is not used (its logins stay there); merge it into ${key} or delete it`);
  }
}

/** The `playwright` server for one start: its profile folder made (0700) first, or isolated when it has none. */
export function browserServer(dataDir: string, b: SessionBrowser, browser?: string | null): BrowserEntry {
  let dir: string | null = null;
  if (b.profile) {
    dir = profileDir(dataDir, b.profile);
    adoptLegacyProfile(dataDir, b.profile);
    // Something at the key that is no folder (a file, a link to nothing): refused by name, rather than an mkdir error.
    if (fs.lstatSync(dir, { throwIfNoEntry: false }) && !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`browser profile ${profileKey(b.profile)}: its folder under browser-profiles is not a folder (a file, or a link to nothing); move it aside`);
    }
    for (const d of [path.dirname(dir), dir]) {
      fs.mkdirSync(d, { recursive: true, mode: 0o700 });
      // mkdir leaves a folder that already exists as it was, and the umask applies to a new one.
      if (process.platform !== 'win32') fs.chmodSync(d, 0o700);
    }
  }
  return playwrightServer({ node: process.execPath, cli: playwrightCli() }, dir, browser);
}
