// A session's browser (ADR-010, ADR-040): which one a start has (the one it was asked with, else an isolated one of
// its own for a worker or the supervisor), the `playwright` MCP server entry for the code this daemon runs now (this
// node binary and the @playwright/mcp CLI of this release), its persistent profile folder under the data dir and the
// folder its browser is found in (registry.ts), both made private (0700) before the browser starts, as is the folder its
// socket file lies in. A session that joins another's gets a folder of its own, which the node alone writes (join.ts).
// A profile outlives its sessions: forgetting one never deletes it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileKey, VAULT_NAME, type SessionBrowser, type SessionInfo } from '@fleet/protocol';
import type { LaunchExtras } from '../session/index.ts';
import { shareBrowser } from './join.ts';
import { bindName, findBrowser, freshRegistry, privateDir, registryDir, socketsDir } from './registry.ts';

/** The `playwright` server entry: it inherits the session's environment, and `env` adds where its browser is found and where its socket file lies. */
export interface BrowserEntry { command: string; args: string[]; env: Record<string, string> }

/**
 * The browser one start has (W-1): the one saved with the session, else an isolated one of its own for a worker or the
 * supervisor while `auto` holds (FLEET_SESSION_BROWSER is not `off`). Never a login, a usage check or a reader.
 */
export function sessionBrowser(role: SessionInfo['role'], x: Pick<LaunchExtras, 'browser'>, auto: boolean): SessionBrowser | null {
  // By its role alone: a reader is a probe (ADR-017 §10), so no caller has to remember to say what it starts.
  if (role !== 'worker' && role !== 'supervisor') return null;
  return x.browser ?? (auto ? { profile: null } : null);
}

/**
 * `@playwright/mcp` run by this node binary (ADR-010, ADR-040). A named profile (`profileDir`) is started as before; an
 * isolated one without a window (`--headless`). Both are bound to their session's name in `registry`, where the node
 * finds the running browser. `join`: no browser is started, the server works in the one bound to that session, looked up
 * by name in `registry` at each tool call: the joiner's own folder (join.ts), never that session's. It may not close
 * that browser (`--shared-browser-context`: its close tool is refused by the server; without it that tool ends the
 * other session's tabs and logins, measured on 0.0.88). `sockets`: the node's
 * folder for socket files (none on Windows), so that none lies in a shared temp folder. The page is read as text: no
 * `--caps vision` (W-1 AC-2). What it names by itself (the page as text after each step, its console's lines, a
 * download) it writes to `.playwright-mcp` in the session's working folder, as Playwright MCP does by itself: there
 * Claude Code reads it without a question, and Fleet deletes none of it: a session's own worktree is kept for those
 * files as for any other git ignores (the owner's rule, ADR-025 decision 1). An isolated browser
 * is never closed by its server for want of a tool call (`--idle-timeout 0`): that server counts its own session's
 * calls alone, not the owner's hand nor a session that joined; the node closes one nobody uses (idle.ts).
 */
export function playwrightServer(cmd: { node: string; cli: string }, o: { sessionId: string; registry: string; sockets?: string | null; profileDir?: string | null; browser?: string | null; join?: string }): BrowserEntry {
  const env = { PWTEST_SERVER_REGISTRY: o.registry, ...(o.sockets ? { PWTEST_SOCKETS_DIR: o.sockets } : {}) };
  if (o.join) return { command: cmd.node, args: [cmd.cli, '--endpoint', bindName(o.join), '--shared-browser-context'], env };
  const args = [cmd.cli, ...(o.profileDir ? ['--user-data-dir', o.profileDir] : ['--isolated', '--headless', '--idle-timeout', '0'])];
  if (o.browser) args.push('--browser', o.browser);
  return { command: cmd.node, args: [...args, '--bind', bindName(o.sessionId)], env };
}

/**
 * What a session that works in another's browser is told with its charter: whose it is, when it is open, and what to do
 * while it is not. `runs` false: that session does not run as this one starts, or is no longer on this computer.
 */
export function joinPrompt(host: { id: string; name?: string; runs?: boolean; profile?: string | null }): string {
  return [
    `This session has no browser of its own: its browser tools work in the browser of the session ${host.name ? `«${host.name}» (${host.id})` : host.id} on this computer, in the same tabs, with the same logins.`,
    'What you do there that session sees, and what it does you see: take a snapshot before you act on a page. The browser is that session\'s to close: `browser_close` is refused here, so leave it open when you are done, and neither close nor move away a tab you did not open unless your task says so. If a tool answers «Page crashed» or «Target crashed», open a new tab with `browser_tabs` (action `new`) and work there, and leave the other tabs as they are. A file a page downloads there is saved in your working folder too.',
    `That browser opens when that session opens its first page, and ends with that session. ${host.profile ? `It keeps its logins in the profile ${host.profile}.` : 'While it runs it stays open as long as any session calls a browser tool in it or the owner watches or holds it: after an hour of neither, Fleet closes it, and its logins end with it.'} If a browser tool answers that it cannot connect (\`connect ENOENT ${bindName(host.id)}\`), the browser is not open: say so, ask for that session to open a page, and call the tool again then. Nothing needs to be started again.`,
    ...(host.runs === false ? ['As this session starts, that session does not run (it ended, or was removed from this computer): until it runs again and opens a page there is no browser here. Go on with the work that needs none, and say so where a task needs one.'] : []),
  ].join(' ');
}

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

/**
 * The `playwright` server for one start of session `sessionId`: its profile folder made (0700) first, or isolated when
 * it has none, and the folder its browser is found in made anew, as is the folder for its socket file. One that joins
 * another's starts no browser: its folder is made anew too, and holds the node's own file for that browser if it runs
 * (none while that session does not run, or is gone: its tools then say that no browser is open).
 */
export function browserServer(dataDir: string, sessionId: string, b: SessionBrowser, browser?: string | null): BrowserEntry {
  const cmd = { node: process.execPath, cli: playwrightCli() };
  const named = socketsDir(dataDir), sockets = named && privateDir(named);
  if (b.join) {
    const found = findBrowser(registryDir(dataDir, b.join), b.join, sockets);
    const registry = freshRegistry(dataDir, sessionId);
    shareBrowser(dataDir, sessionId, b.join, found);
    return playwrightServer(cmd, { sessionId, registry, sockets, join: b.join });
  }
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
  return playwrightServer(cmd, { sessionId, registry: freshRegistry(dataDir, sessionId), sockets, profileDir: dir, browser });
}
