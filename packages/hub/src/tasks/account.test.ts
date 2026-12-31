// Which account a task's worker starts on: the task's own (the one it was filed with, or its worker before was started on), but for one that was
// read as used up last and is ready by a guessed hour alone, where another there has usage left (ADR-047). By the hub's own pick (rules/rotation.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { pickAccount } from '../rules/index.ts';
import { brief, world } from './tasks.testkit.ts';

test('AUTO-USAGE: a task whose own account may still be out of usage starts its worker on one there with some left, and on its own where none has', async () => {
  let now = Date.UTC(2026, 11, 14, 10, 0); // as the kit's clock
  const read = (figures: object, minutes: number) => ({ usage: { ...figures, observedAt: new Date(now - minutes * 60_000).toISOString(), source: 'probe' } }) as Partial<AccountInfo>;
  /** The accounts its workers start on: the first while a1 has the most left, the next once that one ended and the figures are `own` for a1 and `other` for a2. */
  const starts = async (own: () => Partial<AccountInfo>, other: () => Partial<AccountInfo>, o: { full?: string[]; filed?: object } = {}) => {
    now = Date.UTC(2026, 11, 14, 10, 0);
    const full: string[] = [], w = world({ full }), accounts = w.hub.accounts;
    const reads = (id: string, more: Partial<AccountInfo>) => accounts.set(id, { id, name: id, nodeId: 'n1', status: 'ready', ...more } as AccountInfo);
    w.hub.pickAccount = (nodeId, exclude = []) => pickAccount(accounts.values(), nodeId, [...exclude, ...full], now);
    const { task } = await w.runner.create({ ...brief, ...o.filed }, 'owner');
    reads('a1', read({ weekPct: 10 }, 1)); reads('a2', read({ weekPct: 60 }, 1));
    await w.runner.tick();
    w.sessions.get('w1')!.state = 'exited';
    w.advance(600_000); now += 600_000;
    reads('a1', own()); reads('a2', other()); full.push(...o.full ?? []);
    await w.runner.tick(); // its worker is gone: queued again
    await w.runner.tick();
    assert.equal(w.store.get(task.id)!.sessionId, 'w2');
    const on = w.calls.filter((c) => c.method === 'session.spawn').map((c) => c.params.accountId);
    assert.equal(w.store.get(task.id)!.accountId, on.at(-1), 'the task says where its worker started');
    return on;
  };
  const empty = () => read({ weekPct: 100 }, 90), some = () => read({ weekPct: 60 }, 1);
  assert.deepEqual(await starts(empty, some), ['a1', 'a2'], 'it would stop at its first turn there, and be moved then');
  assert.deepEqual(await starts(empty, some, { filed: { accountId: 'a1' } }), ['a1', 'a2'], 'also one that was filed with that account');
  assert.deepEqual(await starts(() => read({ weekPct: 20, sessionPct: 100 }, 90), () => ({})), ['a1', 'a2'], 'its five hours; one that nobody ever read is the better guess');
  assert.deepEqual(await starts(empty, () => read({ weekPct: 100 }, 80)), ['a1', 'a1'], 'the other may be empty still too');
  assert.deepEqual(await starts(empty, some, { full: ['a2'] }), ['a1', 'a1'], 'the other is at its session cap');
  assert.deepEqual(await starts(() => read({ weekPct: 97 }, 1), () => read({ weekPct: 3 }, 1)), ['a1', 'a1'], 'nearly used up is not used up: it stays where it was');
  assert.deepEqual(await starts(() => read({ weekPct: 100 }, 8 * 24 * 60), () => read({ weekPct: 3 }, 1)), ['a1', 'a1'], 'that week is over');
});
