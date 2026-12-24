// New session, left and come back to: why it cannot start stands where the owner looks, a wrong tap takes no words, and a
// start that ends after the owner went on takes them nowhere.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { ui } from '../data/index.ts';
import { wait } from '../page.testkit.ts';
import { accounts, answer, dismissAll, newForm, nodes, NOTHING, open, reads, start, starts, stored, told, type, undo, went, WORDS, type Given } from './form.testkit.ts';
import { NewSessionDialog } from './index.ts';

beforeEach(newForm);

test('why it cannot start is said beside Start, in the foot that is always in sight; with no account, the way to add one stands before the folder', async () => {
  for (const [over, says] of [[{ nodes: nodes(false) }, 'mini is offline.'], [{ nodes: [] }, 'No computer is connected.'], [{ accounts: [] }, 'No account is ready on mini.']] as Array<[Partial<Given>, string]>) {
    const p = await open(over);
    assert.deepEqual([p.text('ns-why'), p.props('ns-submit').disabled], [says, true]);
    const all = p.text('new-session-dialog')!, add = all.indexOf('Add an account');
    assert.equal(add >= 0 && add < all.indexOf('Folder'), says.startsWith('No account'), all);
    await p.close();
  }
  const p = await open();
  assert.equal(p.text('ns-why'), null);
  await type(p, 'ns-cwd', ' ');
  assert.equal(p.text('ns-why'), 'Choose a folder.');
  assert.ok(p.text('ns-foot')!.includes('Choose a folder.'), 'in the foot');
  await type(p, 'ns-cwd', '/w');
  await p.tap('ns-model-custom');
  assert.equal(p.text('ns-why'), 'Write the model\'s id, or pick one above.');
  // The computer goes while the owner is further down in the form.
  await p.show(createElement(NewSessionDialog, { nodes: nodes(false), accounts, sessions: [] }));
  assert.equal(p.text('ns-why'), 'mini is offline.');
  await p.close();
});

test('a first prompt is there again however the form was closed, goes with the start, and comes back when the hub refused it', async () => {
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  await p.close();
  p = await open();
  assert.equal(p.props('ns-prompt').value, WORDS);
  assert.match(p.text('ns-kept')!, /last time/, 'words from another day are not sent unseen');
  await start(p);
  assert.equal(p.props('ns-prompt').value, WORDS, 'what is being sent stays in sight');
  await answer(new Error('This computer runs as many sessions as it may.'));
  assert.equal(p.props('ns-prompt').value, WORDS);
  assert.match(p.text('form-error')!, /as many sessions/);
  await p.close();
  p = await open();
  assert.equal(p.props('ns-prompt').value, WORDS, 'refused, and closed after');
  await start(p);
  await answer({ id: 's1', name: 'w' });
  assert.deepEqual(starts().map((b) => b.prompt), [WORDS, WORDS]);
  await p.close();
  p = await open();
  assert.deepEqual([p.props('ns-prompt').value, p.text('ns-kept')], ['', null], 'sent: the next form is empty');
  await type(p, 'ns-prompt', WORDS);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  assert.deepEqual([p.props('ns-prompt').value, p.text('ns-kept')], ['', null]);
  await p.close();
});

test('«Start over» takes no words either: Undo puts them back, before what was written since, also once the form is closed', async () => {
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  assert.deepEqual([reads(p), stored()], ['', '']);
  await undo();
  assert.equal(reads(p), WORDS);
  assert.match(p.text('ns-kept')!, /last time/);
  await p.tap('ns-kept-over');
  await type(p, 'ns-prompt', 'And this.');
  await undo();
  assert.equal(reads(p), `${WORDS}\nAnd this.`);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  await p.close();
  await undo();
  p = await open();
  assert.equal(reads(p), `${WORDS}\nAnd this.`);
  await p.close();
});

test('and Undo never joins them to another session\'s: with those in the box, or on their way, they wait for the next form', async () => {
  const refused = new Error('This computer runs as many sessions as it may.');
  const both: Array<typeof answer> = [];
  let p = await open();
  for (const words of ['JOB A', 'JOB B']) {
    await type(p, 'ns-prompt', words);
    await start(p);
    both.push(answer);
    await p.close();
    p = await open();
  }
  await p.close();
  for (const ends of both) await ends(refused);
  p = await open();
  assert.equal(reads(p), 'JOB B');
  await p.tap('ns-kept-over');
  await p.close();
  p = await open();
  assert.equal(reads(p), 'JOB A');
  await undo();
  assert.equal(reads(p), 'JOB A');
  assert.deepEqual(told().at(-1), ['ok', 'Kept for your next New session', undefined]);
  await start(p);
  await answer({ id: 's1', name: 'w' });
  await p.close();
  dismissAll();
  // Written over, on its way, and refused: the form has the words of what was refused.
  p = await open();
  assert.equal(reads(p), 'JOB B');
  await p.tap('ns-kept-over');
  await type(p, 'ns-prompt', 'JOB C');
  await start(p);
  await undo();
  assert.equal(reads(p), 'JOB C');
  await answer(refused);
  assert.deepEqual([reads(p), p.text('ns-kept')], ['JOB C', null]);
  assert.match(p.text('form-error')!, /as many sessions/);
  await start(p);
  await answer({ id: 's2', name: 'w' });
  await p.close();
  p = await open();
  assert.equal(reads(p), 'JOB B');
  await p.close();
});

/** A form whose words from last time, OLD, were just started over. */
const startedOver = async () => {
  let p = await open();
  await type(p, 'ns-prompt', 'OLD');
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  return p;
};
const REFUSED = new Error('This computer runs as many sessions as it may.');

test('nor to those that a start of the same form went with, refused or never answered', async () => {
  for (const [ends, ms] of [[NOTHING(), 11_000], [REFUSED, 0]] as const) {
    let p = await startedOver();
    const back = ui.get().toasts.at(-1)!.undo!; // the toast itself is gone before it is said that nobody answered
    await type(p, 'ns-prompt', 'NEW');
    await start(p);
    await answer(ends);
    await wait(ms);
    await act(async () => { await back(); });
    assert.deepEqual([reads(p), told().at(-1)![1]], ['NEW', 'Kept for your next New session']);
    await p.close();
    p = await open();
    assert.match(p.text('ns-kept')!, ms ? /No answer came back about w/ : /last time/);
    await type(p, 'ns-prompt', '');
    await p.close();
    p = await open();
    assert.equal(reads(p), 'OLD');
    await type(p, 'ns-prompt', '');
    await p.close();
    dismissAll();
  }
});

test('undone while a start without words is on its way, they stay in sight once that is refused', async () => {
  const p = await startedOver();
  await start(p);
  await undo();
  await answer(REFUSED);
  assert.deepEqual([reads(p), stored()], ['OLD', 'OLD']);
  assert.match(p.text('ns-kept')!, /last time/);
  await p.close();
});

test('the doubt about a start goes with its words into whichever form they are put back', async () => {
  let p = await open();
  await type(p, 'ns-prompt', 'JOB A');
  await start(p);
  await answer(NOTHING());
  await wait(11_000);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  await p.close();
  p = await open();
  assert.deepEqual([reads(p), p.text('ns-kept')], ['', null]);
  await undo();
  assert.equal(reads(p), 'JOB A');
  assert.match(p.text('ns-kept')!, /No answer came back about w/);
  await p.close();
});

test('that the words are from last time is said until the owner writes, and nothing moves as it goes', async () => {
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  assert.equal(p.text('ns-kept'), null, 'nothing to say about what is being written now');
  await p.close();
  for (const value of [`${WORDS} Now.`, '']) {
    p = await open();
    const lines = () => (document.body as unknown as { textContent: string }).textContent.split('Start over').length - 1;
    assert.equal(lines(), 1);
    await type(p, 'ns-prompt', value);
    assert.deepEqual([p.text('ns-kept'), p.text('ns-kept-over'), lines()], [null, null, 1], 'gone, and its place is kept');
    await p.close();
  }
  p = await open();
  assert.deepEqual([reads(p), p.text('ns-kept')], ['', null]);
  await p.close();
});

test('a start that ends while its form is still open goes to the session', async () => {
  const p = await open();
  await act(async () => ui.open({ kind: 'new-session' }));
  await start(p);
  await answer({ id: 's1', name: 'w' });
  assert.deepEqual([went, ui.get().dialog, ui.get().toasts], [['#/session/s1'], null, []]);
  await p.close();
});

test('one that ends after the owner left the form closes nothing and goes nowhere: it says so, with a way there', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await p.close(); // Back
  const since = { kind: 'add-account' } as const;
  await act(async () => ui.open(since));
  const next = await open();
  assert.equal(next.props('ns-prompt').value, '', 'the next form does not have the words that are on their way');
  await type(next, 'ns-prompt', 'Another one.');
  await answer({ id: 's1', name: 'w' });
  assert.deepEqual([went, ui.get().dialog], [[], since]);
  const said = ui.get().toasts.at(-1)!;
  assert.equal(said.title, 'w started');
  assert.equal(next.props('ns-prompt').value, 'Another one.', 'and what was written since is left alone');
  await next.close();
  await act(async () => said.open!());
  assert.deepEqual(went, ['#/session/s1']);
});

test('the words of a start that failed never go into the form where another session is being written: they wait for one that opens empty', async () => {
  const failing: Array<typeof answer> = [];
  for (const words of [WORDS, 'Delete the old price tables.']) {
    const p = await open();
    await type(p, 'ns-prompt', words);
    await start(p);
    failing.push(answer);
    await p.close();
  }
  const next = await open();
  await type(next, 'ns-prompt', 'Fix the typo on the first page.');
  for (const fails of failing) {
    await fails(new Error('This computer runs as many sessions as it may.'));
    assert.equal(reads(next), 'Fix the typo on the first page.');
  }
  await start(next);
  await answer({ id: 's2', name: 'w' });
  await next.close();
  assert.deepEqual(starts().map((b) => b.prompt), [WORDS, 'Delete the old price tables.', 'Fix the typo on the first page.']);
  assert.deepEqual(told()[0], ['err', 'w did not start', 'This computer runs as many sessions as it may. What you wrote is kept for your next New session.']);
  // The newest first, each in a form of its own.
  for (const words of ['Delete the old price tables.', WORDS]) {
    const p = await open();
    assert.equal(reads(p), words);
    assert.match(p.text('ns-kept')!, /last time/);
    await start(p);
    await answer({ id: 's3', name: 'w' });
    await p.close();
  }
  const last = await open();
  assert.deepEqual([reads(last), last.text('ns-kept'), stored()], ['', null, '']);
  await last.close();
});

test('a page loaded again while a session starts cuts its own request: the words went, and do not come back as unsent', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await answer(NOTHING());
  await wait(9000); // longer than any page that is on its way out lives
  assert.deepEqual([stored(), reads(p), p.props('ns-submit').disabled, told()], ['', WORDS, true, []], 'shown as on their way, and kept nowhere');
  await p.close();
  await wait(1000); // this one is not loaded again: the start ends
});

test('and one that fails after the owner left is told, with its words back in the form', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await p.close();
  await answer(new Error('This computer runs as many sessions as it may.'));
  assert.deepEqual(told(), [['err', 'w did not start', 'This computer runs as many sessions as it may. What you wrote is kept for your next New session.']]);
  const next = await open();
  assert.equal(next.props('ns-prompt').value, WORDS);
  await next.close();
});

test('the words of a start nobody answered come back with the folder they were for, not the one used before it; a folder that was refused is not offered', async () => {
  const folder = (p: Awaited<ReturnType<typeof open>>) => p.props('ns-cwd').value;
  for (const [says, offered] of [[new Error('no such folder'), '/w'], [NOTHING(), '/w/shop']] as const) {
    newForm();
    let p = await open();
    await type(p, 'ns-cwd', '/w/shop');
    await type(p, 'ns-prompt', WORDS);
    await start(p);
    await p.close(); // Back
    await answer(says);
    await wait(11_000);
    p = await open();
    assert.deepEqual([reads(p), folder(p)], [WORDS, offered]);
    await p.close();
  }
});

test('they come back over the computer they were for too: one opened from that computer on the map, also once another start went well elsewhere, and in its other folder; what the owner opens the form on now goes first, and a computer that is gone is not offered', async () => {
  const two = (online = true) => [...nodes(), { ...nodes(online)[0], id: 'n2', name: 'laptop', roots: ['/b'] }], both = [...accounts, { ...accounts[0], id: 'a2', nodeId: 'n2' }];
  const at = (p: Awaited<ReturnType<typeof open>>) => [reads(p), ['mini', 'laptop'].find((n) => p.props(`ns-node-${n}`)['aria-checked']), p.props('ns-cwd').value];
  const given = { nodes: two(), accounts: both };
  /** A start asked for in the form opened from this computer on the map. */
  const begin = async (initialNodeId: string, cwd: string, words: string) => {
    const p = await open({ ...given, initialNodeId });
    await type(p, 'ns-cwd', cwd);
    await type(p, 'ns-prompt', words);
    await start(p);
    return p;
  };
  let p = await begin('n1', '/w/blog', '');
  await answer({ id: 's1', name: 'blog' });
  await p.close();
  p = await begin('n2', '/b/shop', WORDS);
  const shop = answer;
  await p.close();
  p = await begin('n2', '/b/blog', '');
  await shop(NOTHING());
  await wait(11_000);
  await answer({ id: 's2', name: 'blog' });
  await p.close();
  p = await open(given);
  assert.deepEqual(at(p), [WORDS, 'laptop', '/b/shop']);
  await p.close();
  p = await open({ ...given, initialNodeId: 'n1' });
  assert.deepEqual(at(p), [WORDS, 'mini', '/w/blog'], 'opened on this one');
  await p.close();
  p = await open({ ...given, nodes: two(false) });
  assert.deepEqual([...at(p), p.text('ns-why')], [WORDS, 'laptop', '/b/shop', 'laptop is offline.'], 'said, and not started elsewhere');
  await p.close();
  p = await open({ ...given, nodes: nodes() });
  assert.deepEqual([reads(p), p.props('ns-cwd').value], [WORDS, '/w/blog']);
  await p.close();
});
