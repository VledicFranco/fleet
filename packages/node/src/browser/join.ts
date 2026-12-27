// How a session that works in another's browser finds it (ADR-040 §6). Its `@playwright/mcp --endpoint fleet-<host>`
// looks that name up in a folder, loads the Playwright the file there names and connects where it says: so that folder
// is the joiner's own, never the host's, and the one file in it is written by the node from what the node itself judged.
// Of the host's file only two things pass, each through `findBrowser`: a pipe or socket of this computer, and one of
// three browser kinds. The code to load is the node's own Playwright, always. The node writes the file when the host's
// browser appears and takes it away when it goes (browsers.ts looks every two seconds), so a joiner works again after
// the host's browser started again, with nothing started anew.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { bindName, readPlain, registryDir, type Found } from './registry.ts';

let lib: { root: string; version: string } | null = null;

/** The Playwright `@playwright/mcp` ships, which the node runs too: its folder, as Playwright's own lookup loads it, and its version. */
export function ownPlaywright(): { root: string; version: string } {
  if (lib) return lib;
  const req = createRequire(import.meta.resolve('@playwright/mcp/package.json'));
  const pkg = req.resolve('playwright-core/package.json');
  lib = { root: path.dirname(pkg), version: (JSON.parse(fs.readFileSync(pkg, 'utf8')) as { version: string }).version };
  return lib;
}

/** The file Playwright's lookup reads for a browser bound to `hostId`: every field the node's own. */
export function descriptor(hostId: string, found: Found): string {
  const pw = ownPlaywright();
  return JSON.stringify({
    playwrightVersion: pw.version, playwrightLib: pw.root, title: bindName(hostId),
    browser: { guid: bindName(hostId), browserName: found.kind, launchOptions: {} },
    endpoint: found.endpoint,
  });
}

/**
 * Brings the joiner's folder up to date: with `found` (the host's browser as the node found it) it holds the node's one
 * file for it, without it none. Whatever else lies there is removed: nothing but the node writes a file a joiner trusts.
 */
export function shareBrowser(dataDir: string, joinerId: string, hostId: string, found: Found | null): void {
  const dir = registryDir(dataDir, joinerId), name = bindName(hostId);
  // Only a real folder is cleared and written into: through a link in its place, what is removed and made would be somewhere else.
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) throw new Error('the folder a joining session finds its browser in is not a folder (a link, or a file): move it aside');
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { if (!found) return; names = []; }
  for (const n of names) if (n !== name || !found) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  if (!found) return;
  const text = descriptor(hostId, found), file = path.join(dir, name);
  if (readPlain(file) === text) return;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.rmSync(file, { recursive: true, force: true }); // a link or a pipe under that name is never written through
  fs.writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
}
