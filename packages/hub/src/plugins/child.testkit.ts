// What a child process of a plugin can do, told by one: run by reach.test.ts through runChild, with the flags and the
// environment a plugin's adapter gets.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const code = (f: () => unknown): unknown => { try { f(); return 'allowed'; } catch (e) { return (e as { code?: string }).code ?? String(e); } };
process.on('message', (m: { try?: string; die?: boolean; signal?: boolean }) => {
  if (m.die) process.exit(3);
  if (m.signal) { process.kill(process.ppid, 'SIGUSR1'); process.send!({ signalled: true }); return; }
  process.send!({
    release: fs.readFileSync(import.meta.filename, 'utf8').length > 0,
    other: code(() => fs.readFileSync(m.try!)), write: code(() => fs.writeFileSync(`${import.meta.filename}.x`, '')), spawn: code(() => { const r = spawnSync(m.try!, ['-v']); if (r.error) throw r.error; }),
    secret: process.env.FLEET_TEST_SECRET ?? null,
  });
});
process.send!({ ready: true });
