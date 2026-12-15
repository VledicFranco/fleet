import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { TaskStore } from '../store/index.ts';
import { TaskRunner } from './index.ts';

type Call = { method: string; params: Record<string, unknown> };

/** A hub with one computer and one ready account; `check` answers the done-check, `spawnFails` fails spawns. */
function world(o: { check?: (n: number) => unknown; spawnFails?: boolean } = {}) {
  let clock = Date.UTC(2026, 11, 14, 10, 0);
  const calls: Call[] = [];
  const events: FleetEvent[] = [];
  const sessions = new Map<string, SessionInfo>();
  const reported = new Set(['n1']);
  const nodes = new Map([['n1', { id: 'n1', name: 'laptop', online: true }]]);
  let spawned = 0;
  let checks = 0;
  const bus = new EventEmitter();
  const hub = {
    bus, sessions, nodes, reported,
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', status: 'ready' }]]),
    pickAccount: () => ({ id: 'a1' }),
    event: (e: FleetEvent) => { events.push(e); return e; },
    rpc: async (_node: string, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'session.spawn') {
        if (o.spawnFails) throw new Error('node said no');
        const s = { id: `w${++spawned}`, nodeId: 'n1', cwd: params.cwd, role: 'worker', state: 'busy' } as SessionInfo;
        sessions.set(s.id, s);
        return s;
      }
      if (method === 'session.check') { const a = o.check?.(++checks); if (a instanceof Error) throw a; return a; }
      return { accepted: true };
    },
  } as unknown as Hub;
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const runner = new TaskRunner(hub, store, { now: () => clock, log: () => {}, tickMs: 3_600_000 });
  runner.start(); // listens for Stop hooks; its own timer is an hour away (ticks are driven by hand)
  const stop = async (sessionId: string) => { bus.emit('event', { kind: 'hook.Stop', sessionId } as FleetEvent); await new Promise((r) => setTimeout(r, 0)); };
  return {
    hub, store, runner, calls, events, sessions, reported, nodes, stop,
    advance: (ms: number) => { clock += ms; },
    kinds: () => events.map((e) => e.kind),
  };
}

const brief = { objective: 'Write the release notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w/app', done: { kind: 'file', path: 'NOTES.md', contains: 'v1.2' } };
const found = { exists: true, bytes: 40, contains: true, refused: null };
const missing = { exists: false, bytes: null, contains: null, refused: null };

test('a task goes to a worker with its brief and is solved only when its check passes', async () => {
  const w = world({ check: () => found });
  const { task } = w.runner.create(brief, 'supervisor');
  assert.equal(task.status, 'queued');
  await w.runner.tick();
  const spawn = w.calls.find((c) => c.method === 'session.spawn')!;
  assert.equal(spawn.params.prompt, 'Write the release notes');
  assert.match(String(spawn.params.appendSystemPrompt), /Done when: the file NOTES\.md exists in your folder and contains «v1\.2»/);
  assert.equal(spawn.params.role, 'worker');
  assert.equal(w.store.get(task.id)!.status, 'working');
  await w.stop('w1');
  const t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.verified, t.reason], ['solved', true, 'file found']);
  assert.deepEqual(w.calls.find((c) => c.method === 'session.check')!.params, { sessionId: 'w1', path: 'NOTES.md', contains: 'v1.2' });
  assert.deepEqual(w.kinds(), ['task.created', 'task.started', 'task.verifying', 'task.solved']);
});

test('a worker that says done without doing it is sent back once, then the task ends residual', async () => {
  const w = world({ check: () => missing });
  const { task } = w.runner.create(brief, 'owner');
  await w.runner.tick();
  await w.stop('w1');
  let t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.attempts, t.reason], ['working', 2, 'file missing']);
  assert.match(String(w.calls.find((c) => c.method === 'session.submit')!.params.text), /not done yet \(file missing\)/);
  await w.stop('w1');
  t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.verified, t.reason], ['residual', false, 'check_failed']);
  await w.stop('w1');
  assert.equal(w.store.get(task.id)!.status, 'residual', 'a final task stays final');
});

test('a worker that goes away is replaced after its lease; the second loss ends the task; an absent computer never lapses it', async () => {
  const w = world({ check: () => found });
  const { task } = w.runner.create(brief, 'owner');
  await w.runner.tick();
  w.sessions.get('w1')!.state = 'exited';
  w.reported.delete('n1');
  w.advance(10 * 60_000);
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.status, 'working', 'the computer has not reported: held, not lapsed');
  w.reported.add('n1');
  w.advance(10 * 60_000);
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.status, 'queued', 'lapsed: back in the queue');
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.sessionId, 'w2', 'a new worker');
  w.sessions.get('w2')!.state = 'exited';
  w.advance(3 * 60_000);
  await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.reason], ['residual', 'worker_exited']);
});

test('deadlines, failed spawns and an old computer without the check end a task with their own reason', async () => {
  const late = world();
  const a = late.runner.create({ ...brief, deadlineMinutes: 5 }, 'owner').task;
  late.advance(6 * 60_000);
  await late.runner.tick();
  assert.equal(late.store.get(a.id)!.reason, 'deadline');

  const broken = world({ spawnFails: true });
  const b = broken.runner.create({ ...brief, maxAttempts: 2 }, 'owner').task;
  await broken.runner.tick();
  assert.deepEqual([broken.store.get(b.id)!.status, broken.store.get(b.id)!.reason], ['queued', 'spawn_failed']);
  await broken.runner.tick();
  assert.deepEqual([broken.store.get(b.id)!.status, broken.store.get(b.id)!.reason], ['residual', 'spawn_failed']);

  const old = world({ check: () => new Error('unknown method session.check') });
  const c = old.runner.create(brief, 'owner').task;
  await old.runner.tick();
  await old.stop('w1');
  assert.deepEqual([old.store.get(c.id)!.status, old.store.get(c.id)!.reason], ['residual', 'check_unavailable']);
});

test('an owner check waits for the owner; cancel stops tracking; refusals: one task per folder, same key is the same task, bad input', async () => {
  const w = world();
  const { task } = w.runner.create({ ...brief, done: { kind: 'owner' } }, 'supervisor');
  await w.runner.tick();
  await w.stop('w1');
  assert.equal(w.store.get(task.id)!.status, 'suspended');
  assert.deepEqual([w.runner.confirm(task.id, true).status, w.store.get(task.id)!.verified], ['solved', true]);
  assert.throws(() => w.runner.confirm(task.id, true), /not waiting/);

  const k = w.runner.create({ ...brief, cwd: '/w/other', key: 'notes-1' }, 'supervisor');
  assert.equal(w.runner.create({ ...brief, cwd: '/w/other', key: 'notes-1' }, 'supervisor').existing, true);
  assert.throws(() => w.runner.create({ ...brief, cwd: '/w/other' }, 'supervisor'), (e: { status?: number }) => e.status === 409, 'a task already works there');
  w.sessions.set('h1', { id: 'h1', nodeId: 'n1', cwd: '/w/hand', role: 'worker', state: 'idle' } as SessionInfo);
  assert.throws(() => w.runner.create({ ...brief, cwd: '/w/hand' }, 'owner'), (e: { status?: number }) => e.status === 409, 'a worker already runs there');
  assert.equal(w.runner.cancel(k.task.id).status, 'canceled');
  assert.throws(() => w.runner.create({ ...brief, done: { kind: 'shell', run: 'rm -rf /' } }, 'owner'), (e: { status?: number }) => e.status === 400, 'no command checks');
  assert.throws(() => w.runner.create({ ...brief, nodeId: 'nope', cwd: '/w/x' }, 'owner'), (e: { status?: number }) => e.status === 404);
  assert.throws(() => w.runner.create({ ...brief, objective: ' ' }, 'owner'), (e: { status?: number }) => e.status === 400);
});
