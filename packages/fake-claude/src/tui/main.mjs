// fake-claude's interactive start (after bin/ answered any non-interactive command): restore a resumed conversation,
// switch on the hygiene test helpers, take the terminal (raw mode, alternate screen, bracketed paste) and show the first screen.
import fs from 'node:fs';
import { FILES, argv, configDir, sessionId, cwd, log, readJson } from './config.mjs';
import { STUCK, startHygieneSwitches } from './hygiene.mjs';
import { S, restoreConversation } from './state.mjs';
import { render } from './render.mjs';
import { feed } from './input.mjs';
import { exit, nextAfterLogin } from './flows.mjs';

export function main() {
  restoreConversation();
  startHygieneSwitches();
  process.stdout.on('error', () => {});
  for (const sig of ['SIGHUP', 'SIGTERM']) process.on(sig, () => { if (!STUCK) exit(0, 'other'); });
  process.stdin.on('end', () => { if (!STUCK) exit(0, 'other'); });
  process.stdin.on('error', () => { if (!STUCK) exit(0, 'other'); });
  process.stdout.on('resize', () => render());
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', feed);
  process.stdout.write('\x1b[?1049h\x1b[?2004h');
  log('start', { argv, configDir, sessionId, cwd });

  if (!fs.existsSync(FILES.onboarded)) { S.screen = 'onboarding'; render(); }
  else if (!readJson(FILES.creds, null)) { S.screen = 'login-method'; render(); }
  else nextAfterLogin();
}
