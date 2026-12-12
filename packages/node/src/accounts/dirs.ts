// Where an account lives. A new one gets its own CLAUDE_CONFIG_DIR, <data>/accounts/<id> (mode 0700), seeded from
// FLEET_ACCOUNT_TEMPLATE (settings, CLAUDE.md, skills, agents, commands, output styles). An adopted one is an existing,
// already logged-in config dir such as ~/.claude, used as it is and never deleted. Fleet never reads credentials (P-3).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo } from '@fleet/protocol';

export const TEMPLATE_ENTRIES = ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands', 'output-styles'];

export interface AccountDirInput { dataDir: string; id: string; adoptConfigDir?: string; template?: string | null; existing: AccountInfo[] }

export function prepareAccountDir(i: AccountDirInput): string {
  let configDir = path.join(i.dataDir, 'accounts', i.id);
  if (i.adoptConfigDir) {
    const abs = path.resolve(i.adoptConfigDir.replace(/^~(?=$|\/)/, os.homedir()));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`config dir not found: ${abs}`);
    if (i.existing.some((a) => a.configDir === abs)) throw new Error('that config dir is already an account');
    configDir = abs;
  } else fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  if (i.template && !i.adoptConfigDir) {
    for (const e of TEMPLATE_ENTRIES) {
      const src = path.join(i.template, e);
      if (fs.existsSync(src)) fs.cpSync(src, path.join(configDir, e), { recursive: true });
    }
  }
  return configDir;
}

/** The account's own statusLine command, if it has one, so Fleet's statusline relay can chain it (S-8). */
export function statuslineCommandOf(configDir: string): string | null {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
    return s?.statusLine?.type === 'command' && typeof s.statusLine.command === 'string' ? s.statusLine.command : null;
  } catch { return null; }
}
