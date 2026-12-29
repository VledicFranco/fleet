// A handoff asks whom the other account is logged in as (docs/spec.md «A handoff and whose conversation it is»). Here that takes 3 s on both accounts, and nothing sent to the
// session meanwhile is lost to it: a first task is done on the new account, another prompt is refused, and a usage limit begins no second handoff.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';

const CHECK_MS = 3000, TURN_MS = 4000; // a turn begun in the check is not over as the check is: it would be cut
let fleet: Fleet, from: AccountInfo, to: AccountInfo;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'], nodeEnv: { FAKE_CLAUDE_DELAY_MS: String(TURN_MS) } });
  from = await fleet.loggedInAccount('alpha', 'from');
  to = await fleet.loggedInAccount('alpha', 'to');
  await fleet.waitFor((st) => !st.sessions.some((x) => x.role === 'login'), 30_000, 'the login sessions gone');
  for (const a of [from, to]) fs.writeFileSync(path.join(a.configDir, '.fake-credentials.json'), JSON.stringify({ email: 'one@example.com', statusMs: CHECK_MS }));
});
test.afterAll(async () => { await fleet?.stop(); });

/** A folder that the owner said yes to on both accounts before: a worker there is at its prompt box at once, and has its first task as soon. */
function folder(name: string): string {
  const cwd = path.join(fleet.root('alpha'), name);
  fs.mkdirSync(cwd, { recursive: true });
  for (const a of [from, to]) {
    const file = path.join(a.configDir, '.fake-trusted.json');
    fs.writeFileSync(file, JSON.stringify([...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as string[] : []), cwd]));
  }
  return cwd;
}
const move = (id: string) => fleet.api<SessionInfo & { error?: string }>('POST', `/api/sessions/${id}/handoff`, { accountId: to.id });
/** Handed off, and it took the whole check: these tests are about that time. */
const moved = async (id: string) => { const at = Date.now(), r = await move(id); expect([r.data.error, r.data.accountId]).toEqual([undefined, to.id]); expect(Date.now() - at).toBeGreaterThan(CHECK_MS - 500); };
const kinds = async (id: string) => (await fleet.state()).events.filter((e) => e.sessionId === id).map((e) => e.kind);

/**
 * A worker handed off `ms` after `start` gave it (its try's number), with its first words still on their way. On a computer slow at the wrong moment its claude can have taken them
 * before the handoff was asked for: that is a turn at work, which a handoff cuts. That worker is ended and another one started; each time so is a failure too.
 */
async function movedEarly(ms: number, start: (n: number) => Promise<SessionInfo>): Promise<SessionInfo> {
  for (let n = 1; n <= 5; n++) {
    const s = await start(n);
    await sleep(ms);
    await moved(s.id);
    const since = await kinds(s.id), asked = since.indexOf('audit.handoff'), took = since.indexOf('hook.UserPromptSubmit');
    expect(asked, 'the handoff is on record').toBeGreaterThan(-1);
    if (took < 0 || took > asked) return s;
    await fleet.ok('DELETE', `/api/sessions/${s.id}`);
    await fleet.waitFor((st) => st.sessions.every((x) => x.id !== s.id || x.state === 'exited'), 30_000, 'the late worker ended');
  }
  throw new Error('its claude took its first words before the handoff, each time');
}

for (const ms of [0, 300]) {
  test(`a worker handed off ${ms} ms after it was started with a first prompt has that done on the new account`, async () => {
    const { id, name } = await movedEarly(ms, async (n) => fleet.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), accountId: from.id, cwd: folder(`spawned-${ms}-${n}`), name: `spawned-${ms}-${n}`, prompt: 'build the shed' }));
    await expect.poll(async () => { const x = await fleet.session(name); return [x.accountId, x.state, x.lastMessage]; }).toEqual([to.id, 'idle', 'Echo: build the shed']);
    expect((await kinds(id)).filter((k) => k.startsWith('session.initial-prompt'))).toEqual(['session.initial-prompt']);
  });

  test(`a task whose worker is handed off ${ms} ms after it shows is done on the new account`, async () => {
    let task = 0;
    const { name } = await movedEarly(ms, async (n) => {
      if (task) await fleet.ok('POST', `/api/tasks/${task}/cancel`); // the one before, whose worker is ended
      task = (await fleet.ok<{ task: { id: number } }>('POST', '/api/tasks', { objective: `paint shed ${ms}`, output: 'a painted shed', nodeId: await fleet.nodeId('alpha'), accountId: from.id, cwd: folder(`task-${ms}-${n}`), done: { kind: 'owner' } })).task.id;
      await fleet.waitFor((st) => st.sessions.some((x) => x.name === `task-${task}`), 60_000, 'its worker');
      return fleet.session(`task-${task}`);
    });
    await expect.poll(async () => { const x = await fleet.session(name); return [x.accountId, x.lastMessage?.includes(`paint shed ${ms}`)]; }).toEqual([to.id, true]);
    await expect.poll(async () => (await fleet.ok<{ status: string }>('GET', `/api/tasks/${task}`)).status, 'it waits for the owner\'s yes').toBe('suspended');
  });
}

test('a prompt sent while a handoff waits for the check is refused, and nothing of it is typed', async () => {
  const s = await fleet.readyWorker('alpha', 'refused', { accountId: from.id, cwd: folder('refused') });
  const over = moved(s.id);
  await sleep(400);
  const r = await fleet.api<{ error?: string }>('POST', `/api/sessions/${s.id}/prompt`, { text: 'too early' });
  expect([r.status, r.data.error]).toEqual([409, 'a handoff of this session is already under way']);
  await over;
  await expect.poll(async () => (await fleet.session(s.name)).state).toBe('idle');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'sleep 100 in time' });
  await expect.poll(async () => (await fleet.session(s.name)).lastMessage).toBe('Echo: sleep 100 in time');
  expect((await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).text).not.toContain('too early');
});

test('a session that would run out of usage while the owner hands it off is moved once: no rotation of it begins, so none is said to have failed', async () => {
  const s = await fleet.readyWorker('alpha', 'dry', { accountId: from.id, cwd: folder('dry'), autoRotate: true });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'sleep 2000' });
  await expect.poll(async () => (await fleet.session(s.name)).state).toBe('busy');
  fleet.setFakeUsage(from, { weekPct: 100, sessionPct: 100 });
  await fleet.typeLine(s.id, 'and then this'); // in its queue: the limit is met there, within the check
  await moved(s.id);
  await expect.poll(async () => { const x = await fleet.session(s.name); return [x.accountId, x.state]; }).toEqual([to.id, 'idle']);
  expect((await kinds(s.id)).filter((k) => k.startsWith('rotation.') || k === 'session.handoff')).toEqual(['session.handoff']);
  fleet.setFakeUsage(from, { weekPct: 10, sessionPct: 5 });
});
