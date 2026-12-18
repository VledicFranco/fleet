// A session's browser (ADR-009): the `playwright` MCP server entry for the code this daemon runs now (this node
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

/**
 * A profile folder made under its name before folders were keyed (`browser-profiles/Work` on a case-sensitive file
 * system) is moved to its key, so its logins are not left behind. Where the key's folder exists already, or the file
 * system ignores case (the two are one folder), nothing moves.
 */
export function adoptLegacyProfile(dataDir: string, profile: string): void {
  const legacy = path.join(dataDir, 'browser-profiles', profile);
  const keyed = profileDir(dataDir, profile);
  if (legacy === keyed || !fs.existsSync(legacy) || fs.existsSync(keyed)) return;
  fs.renameSync(legacy, keyed);
}

/** The `playwright` server for one start: its profile folder made (0700) first, or isolated when it has none. */
export function browserServer(dataDir: string, b: SessionBrowser, browser?: string | null): BrowserEntry {
  let dir: string | null = null;
  if (b.profile) {
    dir = profileDir(dataDir, b.profile);
    adoptLegacyProfile(dataDir, b.profile);
    for (const d of [path.dirname(dir), dir]) {
      fs.mkdirSync(d, { recursive: true, mode: 0o700 });
      // mkdir leaves a folder that already exists as it was, and the umask applies to a new one.
      if (process.platform !== 'win32') fs.chmodSync(d, 0o700);
    }
  }
  return playwrightServer({ node: process.execPath, cli: playwrightCli() }, dir, browser);
}
