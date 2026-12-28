// The settings file a start of a session's claude reads, in the session's own folder: its hooks and its statusline, with the session's secret.
import fs from 'node:fs';
import path from 'node:path';
import { buildSessionSettings, type SettingsInput } from '@fleet/claude';

/** Writes it into `dir` and says where it is. `base`: the node's hook receiver. */
export function writeSettings(dir: string, id: string, base: string, settings: Omit<SettingsInput, 'hookUrl' | 'statuslineUrl' | 'nodeBin' | 'holdUrl'>): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(buildSessionSettings({
    ...settings, hookUrl: `${base}/hook/${id}`, statuslineUrl: `${base}/statusline/${id}`, nodeBin: process.execPath, ...(settings.holdTimeoutS ? { holdUrl: `${base}/hold/${id}` } : {}),
  }), null, 1));
  return file;
}
