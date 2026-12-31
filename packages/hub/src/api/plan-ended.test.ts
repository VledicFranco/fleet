// A session whose account Claude Code refuses for its plan, as the hub acts on it: moved to another account of its computer as one out of usage is, never onto a refused one, and
// where none is free left in peace, however many notes and prompts of Fleet's there would be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteRefusal } from '../fleet/index.ts';
import { arrived, sleep, until, world } from './world.testkit.ts';

const ENDED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due", limitHit = { at: '2026-01-01T10:00:00.000Z', message: ENDED };
const refused = (id: string) => ({ id, status: 'depleted', depletedUntil: null, depletedReason: ENDED });
const HER = { name: 'Lysica', role: 'supervisor' } as const;

test('PLAN-ENDED: work goes on on another account of that computer that has usage left, and never on one that is refused too, though its figures are the best', async () => {
  const w = await world();
  try {
    const n = await w.node('busy', { session: HER, accounts: [{ id: 'a2', status: 'ready' }, { ...refused('a3'), usage: { weekPct: 1, observedAt: new Date().toISOString(), source: 'probe' } } as never, { id: 'a4', status: 'ready' }] });
    n.send({ t: 'account', account: { nodeId: 'n1', name: 'a2', configDir: '/c/a2', ...refused('a2') } });
    n.session('limited', { limitHit });
    assert.equal((await arrived(n, 'session.handoff')).params.toAccountId, 'a4');
    n.session('idle', { accountId: 'a4', limitHit: null });
    const prompt = await arrived(n, 'session.submit');
    assert.deepEqual([prompt.params.text, n.calls.filter((c) => c.method === 'session.handoff').length], ['continue', 1]);
    n.close();
  } finally { await w.done(); }
});

test('PLAN-ENDED: with no other account free she is told nothing, limited or at rest there, and is told again once her own is ready or another is', async () => {
  const w = await world();
  try {
    const n = await w.node('busy', { session: HER, accounts: [refused('a2')] }), her = () => w.hub.sessions.get('s-n1')!;
    n.session('limited', { limitHit });
    const told = () => w.db.sessionEvents('s-n1').filter((e) => e.kind === 'rotation.unavailable').length;
    await until('the hub to find no other account', () => told() === 1);
    assert.equal(noteRefusal(w.hub, her()), 'it is not idle (limited)');
    // As one beside her was refused, and she has not been yet.
    n.session('idle');
    await until('her to be at rest', () => her().state === 'idle');
    assert.equal(noteRefusal(w.hub, her()), 'Claude Code refuses its account, whose plan has ended or is unpaid');
    await sleep(700);
    assert.deepEqual([n.calls.filter((c) => /handoff|submit|note/.test(c.method)), told()], [[], 1]);
    const account = async (a: object) => { n.send({ t: 'account', account: { nodeId: 'n1', name: 'x', configDir: '/c/x', ...a } }); await n.heard(); return noteRefusal(w.hub, her()); };
    assert.equal(await account({ id: 'a3', status: 'ready' }), null, 'what comes back unread has her moved to that one');
    assert.notEqual(await account(refused('a3')), null);
    assert.equal(await account({ id: 'a2', status: 'ready' }), null);
    n.close();
  } finally { await w.done(); }
});
