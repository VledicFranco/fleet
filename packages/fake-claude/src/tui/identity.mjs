// Who this fake-claude is before anything else is read: its version, its arguments and the account folder it plays
// in (CLAUDE_CONFIG_DIR) with the fake files in it. Nothing here reads the working directory, so the non-interactive
// commands (commands.mjs) answer even from a directory that no longer exists, as the real binary does.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const VERSION = '2.1.999';
export const argv = process.argv.slice(2);
export const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.fake-claude');
export const FILES = {
  onboarded: path.join(configDir, '.fake-onboarded'),
  creds: path.join(configDir, '.fake-credentials.json'),
  trusted: path.join(configDir, '.fake-trusted.json'),
  usage: path.join(configDir, '.fake-usage.json'),
  goesOn: path.join(configDir, '.fake-goes-on.json'),
};
export const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
/** Whom a test logged this folder in as, or null: then its address is one made of the folder's name (commands.mjs). */
export const email = () => readJson(FILES.creds, null)?.email ?? null;
