// Who this fake-claude is before anything else is read: its version, its arguments and the account folder it plays
// in (CLAUDE_CONFIG_DIR) with the fake files in it. Nothing here reads the working directory, so the non-interactive
// commands (commands.mjs) answer even from a directory that no longer exists, as the real binary does.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** FAKE_CLAUDE_VERSION: play another version (an unknown major, for example) in `--version`, the header and the statusline. */
export const VERSION = process.env.FAKE_CLAUDE_VERSION || '2.1.999';
export const argv = process.argv.slice(2);
export const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.fake-claude');
export const FILES = {
  onboarded: path.join(configDir, '.fake-onboarded'),
  creds: path.join(configDir, '.fake-credentials.json'),
  trusted: path.join(configDir, '.fake-trusted.json'),
  usage: path.join(configDir, '.fake-usage.json'),
};
export const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
