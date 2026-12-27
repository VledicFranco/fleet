// The non-interactive commands real Claude Code answers without a terminal: `--version` and `auth status` (the
// login state Fleet reads, P-3). Each prints and exits; anything else falls through to the TUI.
import path from 'node:path';
import { VERSION, argv, configDir, email, FILES, readJson } from './identity.mjs';

export function runNonInteractive() {
  if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(`${VERSION} (Claude Code)\n`); process.exit(0); }

  if (argv[0] === 'auth' && argv[1] === 'status') {
    const creds = readJson(FILES.creds, null);
    if (creds?.statusMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, creds.statusMs); // a test's slow answer
    const projectsDirectory = path.join(configDir, 'projects');
    const as = email() ?? `fake+${path.basename(configDir)}@example.com`;
    if (argv.includes('--text')) {
      if (creds) process.stdout.write(`Login method: Claude Max account\nEmail: ${as}\n`);
      else process.stdout.write('Not logged in\n');
    } else {
      const out = creds
        ? { loggedIn: true, authMethod: 'claude.ai', email: as, subscriptionType: 'max', planTier: 'max_20x', loginExpiresAt: new Date(Date.now() + 30 * 86400e3).toISOString(), configDirectory: configDir, projectsDirectory }
        : { loggedIn: false, authMethod: 'none', configDirectory: configDir, projectsDirectory, loginExpiresAt: null };
      process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    }
    process.exit(creds ? 0 : 1);
  }
}
