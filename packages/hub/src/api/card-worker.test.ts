// The worker a card of Lysica's is about, where she asks leave to end one and does not name it (ADR-042): over the wire, with her credential. What the hub then
// asks of its own about that worker: idle-one-card.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AskedCard } from '@fleet/protocol';
import { asks, bare, fleet, HOUR } from './rules.testkit.ts';

test('ADR-042: the worker the hub takes from the act makes no other question of the same request: asked again she gets her card, with its answer too where that worker has ended since, and one she asked without a worker stands as she asked it', async () => {
  const f = await fleet();
  try {
    // Answered, she has not heard it, and the worker ended meanwhile: the same request is the same question still.
    const first = (await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's2'))).body;
    // Asked again while it waits, it is that card and differs in nothing. What she says of the worker herself is never mended: another word of hers differs.
    const twice = (await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's2'))).body;
    const other = (await f.her<AskedCard>('POST', '/api/cards', { ...asks('End the second?', 's2'), worker: { session: 's2', step: 'go-on', option: 'keep' } })).body;
    assert.deepEqual([twice.id, twice.already, twice.differs, other.id, other.differs], [first.id, true, [], first.id, ['worker']]);
    // Asked without its act it is that card too: what a request does not say of the worker is no difference.
    const plainly = (await f.her<AskedCard>('POST', '/api/cards', bare('End the second?'))).body;
    assert.deepEqual([plainly.id, plainly.already, plainly.differs], [first.id, true, []]);
    // The same words with an act that ends another worker are another question: the owner reads on her card that its yes is to ending the second.
    const another = (await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's-n1'))).body;
    assert.deepEqual([another.id, another.already, another.differs], [first.id, true, ['worker']]);
    // Nor does her own word about one worker pass beside an act that ends another, though that word is what the card she asks already says.
    const two = await f.her('POST', '/api/cards', { ...asks('End the second?', 's-n1'), worker: { session: 's2', step: 'end', option: 'end' } });
    assert.deepEqual([two.status, two.body.error], [400, '"worker" says something else than "act": the same session, the step "end" and the same option']);
    // An act that cannot be read is told what is wrong with it, there too: as before.
    const unread = await f.her('POST', '/api/cards', { ...bare('End the second?'), worker: { session: 's2', step: 'end', option: 'end' }, act: { kind: 'session.stop', session: 's-n1' } });
    const lacks = await f.her('POST', '/api/cards', { ...bare('End the second?'), worker: { session: 's2', step: 'end', option: 'end' }, act: { kind: 'session.stop', session: 's-n1', option: 'nope' } });
    assert.deepEqual([unread.status, unread.body.error, lacks.status, lacks.body.error], [400, 'not an act: "act.option" (the id of the option that is the yes to it) is missing', 400, 'not an act: "act.option" must be one of end, keep']);
    f.n1.session('busy', { id: 'her', name: 'Lysica', role: 'supervisor' });
    await f.n1.heard();
    assert.equal((await f.me('POST', `/api/cards/${first.id}/answer`, { option: 'end' })).status, 200);
    // What she says of the worker herself is checked as ever, also beside a card she asked: what the act names never mends it.
    const mended = await f.her('POST', '/api/cards', { ...asks('End the second?', 's2'), worker: { session: 's2', step: 'go-on', option: 'keep' } });
    assert.deepEqual([mended.status, mended.body.error], [400, '"worker" says something else than "act": the same session, the step "end" and the same option']);
    const twoAnswered = await f.her('POST', '/api/cards', { ...asks('End the second?', 's-n1'), worker: { session: 's2', step: 'end', option: 'end' } });
    assert.deepEqual([twoAnswered.status, twoAnswered.body.error], [400, '"worker" says something else than "act": the same session, the step "end" and the same option'], 'their yes to ending the second is handed to no act that ends another');
    f.n1.session('exited', { id: 's2', cwd: '/w2' });
    await f.n1.heard();
    const again = await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's2'));
    assert.deepEqual([again.status, again.body.id, again.body.already, again.body.state, again.body.differs], [200, first.id, true, 'answered', []]);
    const herself = await f.her<AskedCard>('POST', '/api/cards', { ...asks('End the second?', 's2'), worker: { session: 's2', step: 'end', option: 'end' } });
    assert.deepEqual([herself.status, herself.body.id, herself.body.state], [200, first.id, 'answered'], 'and where she names that worker herself, though it runs no more');
    const plainlyAgain = (await f.her<AskedCard>('POST', '/api/cards', bare('End the second?'))).body;
    assert.deepEqual([plainlyAgain.id, plainlyAgain.already, plainlyAgain.state], [first.id, true, 'answered'], 'and without its act: the owner is not asked it twice');
    // Their yes was to ending the second. For another worker the same words are a new card, which says which one its yes ends.
    const forAnother = (await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's-n1'))).body;
    assert.deepEqual([forAnother.id === first.id, forAnother.already, forAnother.state, forAnother.worker], [false, undefined, 'open', { session: 's-n1', step: 'end', option: 'end' }]);
    // One she asked without a worker, as before this release or without its act. Open, it is that card and in nothing another: the owner reads on it what they read before.
    const plain = (await f.her<AskedCard>('POST', '/api/cards', bare('End w?'))).body;
    const withAct = await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'));
    assert.deepEqual([withAct.body.id, withAct.body.already, withAct.body.differs, withAct.body.worker], [plain.id, true, [], undefined]);
    // Answered and not heard, she gets its answer: no second card asks the owner the same.
    assert.equal((await f.me('POST', `/api/cards/${plain.id}/answer`, { option: 'keep' })).status, 200);
    const answered = await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'));
    assert.deepEqual([answered.body.id, answered.body.already, answered.body.state], [plain.id, true, 'answered']);
    assert.deepEqual((await f.me<{ cards: AskedCard[] }>('GET', '/api/cards')).body.cards.map((c) => c.state), ['answered', 'open', 'answered']);
  } finally { await f.done(); }
});

test('ADR-042: a card of hers that asks leave to end a worker is about that worker, also where she did not say so; all else is left as she asked it, and refused in its own words as before', async () => {
  const f = await fleet();
  try {
    const made = await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'));
    assert.deepEqual([made.status, made.body.worker], [200, { session: 's-n1', step: 'end', option: 'end' }]);
    assert.deepEqual((await f.me<{ cards: AskedCard[] }>('GET', '/api/cards')).body.cards.map((c) => c.worker), [made.body.worker], 'which is what the owner reads on it');
    // Her own word about the worker is never mended: one that says something else than the act is refused.
    const other = await f.her('POST', '/api/cards', { ...asks('End the second?', 's2'), worker: { session: 's-n1', step: 'end', option: 'end' } });
    assert.deepEqual([other.status, other.body.error], [400, '"worker" says something else than "act": the same session, the step "end" and the same option']);
    // Nor is a worker made of what the act names wrongly: no option of the card, no session, Lysica herself, a worker that ended.
    const said = async (what: string, act: Record<string, unknown>) => { const r = await f.her('POST', '/api/cards', { ...asks(what, 's2'), act }); return [r.status, r.body.error]; };
    assert.deepEqual(await said('End the second, perhaps?', { kind: 'session.stop', option: 'stop', session: 's2' }), [400, 'not an act: "act.option" must be one of end, keep']);
    assert.deepEqual(await said('End one that is gone?', { kind: 'session.stop', option: 'end', session: 'nobody' }), [404, 'no such session']);
    assert.deepEqual(await said('End one with no name?', { kind: 'session.stop', option: 'end', session: '   ' }), [404, 'no such session']);
    assert.deepEqual(await said('End yourself?', { kind: 'session.stop', option: 'end', session: 'her' }), [400, 'a supervisor session is no worker: no rule covers it']);
    f.n1.session('exited', { id: 's9', stateAt: new Date(Date.now() - 48 * HOUR).toISOString() });
    await f.n1.heard();
    assert.deepEqual(await said('End one that ended?', { kind: 'session.stop', option: 'end', session: 's9' }), [409, 'that worker has ended already']);
    // What she writes in `worker` is hers to get right: the act mends nothing there, and the card says what is wrong.
    const malformed = await f.her('POST', '/api/cards', { ...asks('End the second, then?', 's2'), worker: 'the second' });
    assert.deepEqual([malformed.status, malformed.body.error], [400, 'not a decision card: Expected object, received string']);
    // A worker she names herself on a new card has to be one that runs.
    const gone = await f.her('POST', '/api/cards', { ...bare('What of one that ended?'), worker: { session: 's9', step: 'end', option: 'end' } });
    assert.deepEqual([gone.status, gone.body.error], [404, '"worker.session" names no worker that runs']);
    assert.equal((await f.me<{ cards: AskedCard[] }>('GET', '/api/cards')).body.cards.length, 1, 'and no card was made of those');
    // An act that ends no worker names none.
    const { rule: _rule, ...plain } = asks('Send the landlord the notice?', '');
    const toSomebody = await f.her<AskedCard>('POST', '/api/cards', { ...plain, act: { kind: 'message', option: 'end' } });
    assert.deepEqual([toSomebody.status, toSomebody.body.worker], [200, undefined]);
  } finally { await f.done(); }
});
