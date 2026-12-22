import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import { DIALOG_GONE_MS, Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, CONNECTS, dialog, PAY, PLANNED, plans, RM, runs, search, searches, tall, uses } from './typed.testkit.ts';

const UNKNOWN = '> a box Fleet does not know', WORKS = `✻ Crunching… (3s · esc to interrupt)\n${BOX}`;
const T = Date.parse('2026-12-20T10:00:00.000Z');

/** Questions on a clock that the test moves: every call says how many ms after T it comes. */
function asked() {
  const q = new Questions();
  const hook = (ms: number, hook_event_name: string, more: object = {}) => q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name, ...more })!, T + ms);
  const see = (ms: number, screen: string) => q.see(classifyScreen(screen.replaceAll('\r', '')), T + ms);
  return { q, hook, see, says: () => q.card?.summary ?? null };
}

test('a question ends with its own call, never with another one, be it of the same tool; a turn that ends beside it leaves it to the screen', () => {
  const long = bash(`rm -rf build ${'x'.repeat(5000)}`), a = asked();
  a.hook(0, 'PermissionRequest', long);
  const card = a.q.card;
  a.see(100, runs('rm -rf build'));
  for (const other of [{ tool_name: 'Read' }, bash('ls'), { tool_name: 'Read', tool_input: long.tool_input }, {}]) a.hook(200, 'PostToolUse', other);
  a.hook(300, 'Stop');
  a.hook(400, 'StopFailure', { error: 'server_error' });
  assert.equal(a.q.card, card);
  a.hook(500, 'PostToolUse', long);
  assert.equal(a.q.card, null);
});

test('a prompt that is taken beside a menu takes no question away, not even for a moment; with no menu the turn has moved on', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', RM);
  a.see(100, runs('rm -rf build'));
  a.hook(200, 'UserPromptSubmit', { prompt: 'and then the docs' });
  assert.equal(a.says(), 'rm -rf build');
  a.see(300, BOX);
  a.hook(400, 'UserPromptSubmit', { prompt: 'go on' });
  assert.deepEqual([a.says(), a.q.next], [null, 'busy']);
});

test('the top of a dialog comes into view by a new size of the terminal, soon after it and with no prompt box between; else it is the next dialog', () => {
  for (const [ms, box, its] of [[300, false, true], [4000, false, false], [300, true, false]] as const) {
    const a = asked();
    a.hook(0, 'PermissionRequest', PLANNED);
    a.see(100, tall(plans('Fill the table'), 6));
    a.q.resized(T + 1000);
    if (box) a.see(1050, BOX);
    a.see(1000 + ms, plans('Fill the table'));
    assert.equal(a.q.refusesAnswer(a.q.card!, T + 1000 + ms) === null, its, `${ms} ${box}`);
  }
});

test('of a command that is cut in its dialog the start alone does not say that the next dialog is its', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `echo line ${i}`), a = asked(), cut = (n: number) => `${lines.slice(0, n).join('\n')}\n…`;
  a.hook(0, 'PermissionRequest', bash([...lines, 'echo done'].join('\n')));
  a.see(100, runs(cut(8), 'Counts'));
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 100), null);
  a.see(300, runs(cut(8), 'Counts, then clears the disk')); // answered in the terminal; this one's hook is late
  assert.match(a.q.refusesAnswer(a.q.card!, T + 300)!, /^It asks for more than one thing at once/);
});

test('a question ends when the prompt box is back, read or not; that its dialog is not recognised ends nothing', () => {
  const a = asked(), ask = dialog('Do you want to proceed?');
  a.hook(0, 'PermissionRequest', RM);
  for (const [ms, screen] of [[100, ask], [200, dialog('Words nobody taught Fleet')], [600_000, UNKNOWN], [1_200_000, ask]] as const) { a.see(ms, screen); assert.equal(a.says(), 'rm -rf build', screen); }
  assert.deepEqual([a.see(1_200_100, BOX), a.says()], [true, 'rm -rf build'], 'it may only be drawn anew: look again');
  a.see(1_200_200, ask);
  a.see(1_200_300, BOX);
  a.see(1_200_300 + DIALOG_GONE_MS - 1, BOX);
  assert.equal(a.says(), 'rm -rf build');
  assert.deepEqual([a.see(1_200_300 + DIALOG_GONE_MS, BOX), a.says(), a.q.next], [false, null, 'idle']);
  // The box still stands there because the hook came first: the dialog is to come. It never does where a hook of the owner's own answered, say.
  const b = asked();
  b.see(0, WORKS);
  b.hook(0, 'PermissionRequest', RM);
  assert.deepEqual([b.see(3000, WORKS), b.says()], [true, 'rm -rf build']);
  b.see(6000, WORKS);
  assert.deepEqual([b.says(), b.q.next], [null, 'busy']);
});

test('after a turn that ended beside a question a screen with no menu ends it too, so that a prompt box Fleet does not know holds nothing for good', () => {
  for (const [screen, says] of [[UNKNOWN, null], [dialog('Do you want to proceed?'), 'rm -rf build']] as const) {
    const a = asked();
    a.hook(0, 'PermissionRequest', RM);
    a.see(100, dialog('Do you want to proceed?'));
    a.see(60_000, UNKNOWN);
    assert.equal(a.says(), 'rm -rf build');
    a.hook(60_100, 'Stop');
    a.see(60_200, screen);
    a.see(61_000, screen);
    assert.deepEqual([a.says(), a.q.next], [says, 'idle']);
  }
});

test('after an answer a menu that was seen and is gone ends the question too, later; one that was never seen does not', () => {
  const gone = (seen: boolean, after: number, yes: boolean | null) => {
    const a = asked();
    a.hook(0, 'PermissionRequest', RM);
    if (seen) a.see(100, dialog('Do you want to proceed?'));
    if (yes !== null) a.q.answer(yes, T + 200);
    a.see(300, UNKNOWN);
    a.see(300 + after, UNKNOWN);
    return a.says() === null ? a.q.next : null;
  };
  assert.deepEqual([gone(true, DIALOG_GONE_MS, true), gone(true, 3000, true), gone(true, 3000, false), gone(false, 3000, false), gone(true, 3000, null)], [null, 'busy', 'idle', null, null]);
});

test('an answer is typed only into the question it was given to, and once, unless its key was lost', () => {
  const a = asked(), no = (ms: number, card = a.q.card) => a.q.refusesAnswer(card ?? undefined, T + ms);
  assert.match(no(0)!, /asks for nothing/, 'the digit would stand in the prompt');
  a.hook(0, 'PermissionRequest', RM);
  a.see(50, BOX);
  assert.match(no(50)!, /asks for nothing/, 'its dialog is not drawn yet');
  a.see(100, runs('rm -rf build'));
  assert.deepEqual([no(100), a.q.refusesAnswer(undefined, T + 100)], [null, null]);
  assert.match(no(100, { tool: 'Write', summary: 'a.txt' })!, /no longer asks that/);
  assert.match(no(100, { ...a.q.card!, at: '2026-12-20T09:00:00.000Z' })!, /no longer asks that/, 'the same words, another time');
  a.q.answer(true, T + 200);
  a.see(300, runs('rm -rf build'));
  assert.match(no(300)!, /asks for nothing/, 'answered a moment ago');
  a.see(5300, runs('rm -rf build'));
  assert.equal(no(5300), null);
  a.see(5400, UNKNOWN);
  a.see(9000, UNKNOWN);
  assert.equal(a.says(), 'rm -rf build', 'nobody has answered it, as far as is known');
});

test('after a yes the end of a dialog that the first one ends in too says nothing, however late: never is that yes given twice', () => {
  const a = asked(), shows = (what: string) => uses(`bank - Pay (MCP)(to: "${what}")\nOf this server`);
  a.hook(0, 'PermissionRequest', PAY);
  a.see(100, shows('Ana'));
  a.q.answer(true, T + 200);
  // No hook has told of the next one yet.
  for (const ms of [300, 6000]) { a.see(ms, tall(shows('Bob'), 8)); assert.notEqual(a.q.refusesAnswer(a.q.card!, T + ms), null, `${ms}`); }
  a.see(6100, shows('Ana'));
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 6100), null, 'all of it there: the key was lost');
});

test('one that was answered is over once another question\'s words stand there, and is in nobody\'s way after that', () => {
  const a = asked(), more = { tool_name: PAY.tool_name, tool_input: { ...PAY.tool_input, note: 'For the rent' } };
  a.hook(0, 'PermissionRequest', PAY);
  a.see(100, uses('bank - Pay (MCP)(to: "Ana")'));
  a.q.answer(true, T + 200);
  a.hook(250, 'PermissionRequest', more);
  a.see(300, uses('bank - Pay (MCP)(to: "Ana", note: "For the rent")'));
  assert.match(a.says()!, /rent/);
  a.hook(400, 'PostToolUse', more);
  a.hook(500, 'PermissionRequest', RM);
  a.see(600, tall(runs('rm -rf build'), 8));
  assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 600)], ['rm -rf build', null]);
});

test('a dialog that speaks against the one that was answered ends it at once: what the sandbox asks for an allowed command can be answered', () => {
  const a = asked(), its = bash('curl example.com');
  a.hook(0, 'PermissionRequest', its);
  a.see(100, runs('curl example.com'));
  a.q.answer(true, T + 200);
  a.see(300, CONNECTS);
  assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 300)], ['Do you want to allow this connection?', null]);
});

test('one whose key was lost, its dialog cut and drawn lower for a while, is asked again, and first, once the very dialog it was answered on is back', () => {
  const long = Array.from({ length: 30 }, (_, i) => `echo line ${i}`).join('\n'), drawn = runs(`${long.split('\n').slice(0, 3).join('\n')}\n… +27 lines`);
  // Back before its answer is old, or after; alone, or beside one that waits.
  for (const [back, more] of [[600, false], [5500, false], [600, true], [5500, true]] as const) {
    const a = asked();
    a.hook(0, 'PermissionRequest', bash(long));
    if (more) a.hook(10, 'PermissionRequest', bash('npm test'));
    a.see(100, drawn);
    a.q.answer(true, T + 200);
    a.q.resized(T + 300);
    a.see(400, tall(drawn, 8));
    a.see(back - 200, tall(drawn, 8));
    a.q.resized(T + back - 100);
    a.see(back, drawn);
    for (const ms of [back + 5300, back + 60_000]) { a.see(ms, drawn); assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + ms)], [long, null], `${back} ${more} ${ms}`); }
  }
});

test('the only question, not all of it drawn, is the same one with Claude Code\'s explanation opened or closed, under any title', () => {
  const long = Array.from({ length: 30 }, (_, i) => `echo line ${i}`).join('\n');
  for (const [call, drawn] of [[bash(long), runs(`${long.split('\n').slice(0, 3).join('\n')}\n… +27 lines`)], [{ tool_name: 'mcp__crm__wait', tool_input: { text: 'Please wait' } }, uses('crm - Hold on (MCP)(text: "Please wait")\nWaits')]] as const) {
    const a = asked(), explained = drawn.replace(' Do you want', ' It waits a while\r\n\r\n Do you want');
    a.hook(0, 'PermissionRequest', call);
    a.see(100, explained);
    a.see(200, drawn);
    a.see(60_000, drawn);
    assert.equal(a.q.refusesAnswer(a.q.card!, T + 60_000), null, call.tool_name);
  }
});

test('one whose key was lost is sure again once all its words stand there, and stays so in a lower terminal', () => {
  const a = asked(), explained = runs('rm -rf build').replace(' Do you want', ' It clears the folder\r\n\r\n Do you want');
  a.hook(0, 'PermissionRequest', RM);
  a.see(100, runs('rm -rf build'));
  a.q.answer(true, T + 200);
  a.see(300, explained);
  assert.notEqual(a.q.refusesAnswer(a.q.card!, T + 300), null);
  a.see(6000, explained);
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 6000), null);
  a.q.resized(T + 7000);
  a.see(7100, tall(explained, 8));
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 7100), null);
});

test('after a yes a look of nothing but the question, though the terminal kept its size, can be the first one with its explanation opened: the one that waits is answered once that call ends', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', bash('npm run e2e'));
  a.hook(50, 'PermissionRequest', bash('npm test'));
  a.see(100, runs('npm run e2e'));
  a.q.answer(true, T + 200);
  for (const ms of [300, 6000]) { a.see(ms, tall(runs('npm test'), 8)); assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + ms) !== null], ['npm test', true], `${ms}`); }
  a.hook(7000, 'PostToolUse', bash('npm run e2e'));
  a.see(7100, tall(runs('npm test'), 8));
  assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 7100)], ['npm test', null]);
});

test('while the one that was answered may still stand there, drawn anew, in another size or not, the card is the one that waits; it cannot be answered, and after the prompt box neither on a guess', () => {
  for (const yes of [true, false]) for (const sized of [true, false]) {
    const a = asked();
    a.hook(0, 'PermissionRequest', bash('npm run e2e'));
    a.hook(50, 'PermissionRequest', bash('npm test'));
    a.see(100, runs('npm run e2e'));
    a.q.answer(yes, T + 200);
    if (sized) a.q.resized(T + 250);
    for (const ms of [300, 6000, 600_000]) {
      a.see(ms, tall(runs('npm test'), 8));
      assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + ms) !== null], ['npm test', true], `${yes} ${sized} ${ms}`);
    }
    // Answered in the terminal, and the next dialog is one that no hook has told of yet.
    a.see(600_100, BOX);
    a.see(600_900, BOX);
    a.see(601_000, tall(runs('rm -rf build'), 8));
    if (a.q.card) assert.notEqual(a.q.refusesAnswer(a.q.card, T + 601_000), null, a.says()!);
    a.see(601_200, runs('npm test'));
    assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 601_200)], ['npm test', null]);
  }
});

test('an Esc typed into a screen that is not read answers the only question there is; where its dialog is drawn after that, it still asks all it did', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', RM);
  a.see(100, UNKNOWN);
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 100), null);
  a.q.answer(false, T + 200);
  for (const ms of [300, 5300]) { a.see(ms, runs('rm -rf build')); assert.equal(a.says(), 'rm -rf build'); }
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 5300), null);
  a.hook(5400, 'PermissionRequest', PAY);
  a.see(5500, UNKNOWN);
  assert.match(a.q.refusesAnswer(a.q.card!, T + 5500)!, /^It asks for more than one thing/, 'of two nobody knows which');
});

test('the same command asked twice is two questions: the first ends as the prompt box stood there between them, and its call ends no other', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', RM);
  a.see(100, runs('rm -rf build'));
  a.q.answer(true, T + 200);
  a.hook(300, 'PermissionRequest', RM);
  a.see(400, BOX);
  a.see(500, runs('rm -rf build'));
  assert.equal(a.q.card?.at, new Date(T + 300).toISOString());
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 500), null);
  a.hook(600, 'PostToolUse', RM);
  assert.equal(a.q.card?.at, new Date(T + 300).toISOString());
  // By two agents at once: whichever it is, a yes allows the same.
  const b = asked();
  for (const ms of [0, 10]) b.hook(ms, 'PermissionRequest', RM);
  b.see(100, runs('rm -rf build'));
  assert.equal(b.q.refusesAnswer(b.q.card!, T + 100), null);
  // Again, after one whose dialog never came: the new one is asked.
  const c = asked();
  c.hook(0, 'PermissionRequest', RM);
  c.see(6000, BOX);
  c.hook(7000, 'PermissionRequest', RM);
  c.see(7100, runs('rm -rf build'));
  assert.equal(c.q.card?.at, new Date(T + 7000).toISOString());
  // Again, after a no or a yes: that one is over, and its hook or its call's end is the new one's.
  for (const yes of [false, true]) {
    const d = asked();
    d.hook(0, 'PermissionRequest', RM);
    d.see(100, runs('rm -rf build'));
    d.q.answer(yes, T + 200);
    d.see(300, BOX);
    d.see(1100, BOX);
    d.see(2000, runs('rm -rf build'));
    assert.equal(d.says(), 'Do you want to proceed?', 'its hook has not come');
    d.hook(2100, 'PermissionRequest', RM);
    if (yes) continue;
    d.hook(2200, 'PostToolUse', RM);
    assert.equal(d.says(), null, 'a no has no call that ends');
  }
});

test('a question whose dialog stands there is still asked when another hook comes that the dialog could be of too', () => {
  const a = asked(), wipe = { tool_name: 'mcp__disk__wipe', tool_input: { disk: 'C' } };
  a.hook(0, 'PermissionRequest', PAY);
  a.see(100, uses('bank - Pay (MCP)(to: "Ana")'));
  a.hook(200, 'PermissionRequest', wipe);
  a.see(300, uses('bank - Pay (MCP)(to: "Ana")'));
  assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 300)], ['{"to":"Ana"}', null]);
});

test('a dialog whose hook has not come is asked with what it says itself, until the hook says it all; beside another question it is not', () => {
  const a = asked();
  a.see(0, runs('rm -rf build'));
  assert.deepEqual([a.says(), a.q.card?.tool, a.q.refusesAnswer(a.q.card!, T)], ['Do you want to proceed?', 'Bash', null]);
  a.hook(50, 'PermissionRequest', PAY);
  assert.equal(a.says(), 'Do you want to proceed?', 'another tool\'s hook is not its');
  a.hook(100, 'PermissionRequest', RM);
  assert.equal(a.says(), 'rm -rf build');
  const b = asked();
  b.hook(0, 'PermissionRequest', PAY);
  b.see(100, runs('rm -rf build'));
  assert.deepEqual([b.says(), b.q.refusesAnswer(b.q.card!, T + 100)?.slice(0, 33)], ['{"to":"Ana"}', 'It asks for more than one thing a']);
});

test('a question that left because no dialog came is given back for ten minutes, by its own words alone', () => {
  const late = (ms: number, next = false) => {
    const a = asked();
    for (const ask of [PAY, RM]) a.hook(0, 'PermissionRequest', ask);
    a.see(6000, BOX);
    assert.equal(a.says(), null);
    if (next) a.hook(7000, 'PermissionRequest', { tool_name: 'mcp__disk__wipe', tool_input: { disk: 'C' } });
    return { a, pay: () => { a.see(ms, uses('bank - Pay (MCP)(to: "Ana")')); return a.says(); }, rm: () => { a.see(ms, runs('rm -rf build')); return a.says(); } };
  };
  assert.deepEqual([late(60_000).pay(), late(60_000).rm(), late(700_000).rm()], ['{"to":"Ana"}', 'rm -rf build', 'Do you want to proceed?']);
  // With a newer one beside it too.
  const two = late(8000, true);
  assert.deepEqual([two.pay(), two.a.q.refusesAnswer(undefined, T + 8000)], ['{"to":"Ana"}', null]);
  assert.equal(late(8000, true).rm(), 'rm -rf build');
});

test('a question that left is in nobody\'s way: the next one of its tool is asked, can be answered, and leaves nothing for the one after it', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', search('flights'));
  a.hook(10, 'PermissionRequest', search('hotels'));
  a.see(100, searches('flights'));
  a.q.answer(false, T + 200); // which ends the turn: the second dialog never comes
  for (const ms of [300, 1100]) a.see(ms, BOX);
  assert.equal(a.says(), '{"query":"hotels"}');
  a.see(6200, BOX);
  assert.equal(a.says(), null);
  // Alone, and declined in the terminal, again and again.
  for (let i = 1; i < 9; i++) {
    const ms = i * 240_000, query = `trains ${i}`;
    a.hook(ms, 'UserPromptSubmit', { prompt: 'go on' });
    a.hook(ms + 100, 'PermissionRequest', search(query));
    a.see(ms + 200, searches(query));
    assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + ms + 200)], [`{"query":"${query}"}`, null]);
    for (const more of [300, 1100]) a.see(ms + more, BOX);
    assert.equal(a.says(), null);
  }
  // Where nothing but the server's name is drawn, one that waits goes before one that left, which alone is not given back for that.
  const list = { tool_name: 'mcp__calendar__list', tool_input: {} }, clear = { tool_name: 'mcp__calendar__clear', tool_input: {} }, shows = uses('calendar - Show events (MCP)()');
  for (const [next, says] of [[clear, 'clear'], [null, 'Do you want to proceed?']] as const) {
    const b = asked();
    b.hook(0, 'PermissionRequest', list);
    b.see(6000, BOX);
    if (next) b.hook(7000, 'PermissionRequest', next);
    b.see(7100, shows);
    assert.deepEqual([next ? b.q.card?.tool.split('__')[2] : b.says(), b.q.refusesAnswer(undefined, T + 7100)], [says, null]);
  }
  // A plan that was never drawn is kept in mind: the next one's dialog, which does not speak against it, is answered in the terminal for ten minutes.
  const c = asked(), next = { ...PLANNED, tool_input: { plan: 'Empty the table' } };
  c.hook(0, 'PermissionRequest', PLANNED);
  c.see(6000, BOX);
  c.hook(7000, 'PermissionRequest', next);
  c.see(7100, plans('Empty the table'));
  assert.deepEqual([c.says(), /keeps in mind/.test(c.q.refusesAnswer(c.q.card!, T + 7100) ?? '')], [JSON.stringify(next.tool_input), true]);
  // Of a dialog taller than the screen only its question is read, which is every one's: it brings none back.
  const d = asked();
  d.hook(0, 'PermissionRequest', RM);
  d.see(100, tall(runs('rm -rf build')));
  for (const ms of [200, 1000]) d.see(ms, BOX);
  d.see(2000, tall(runs('npm test')));
  assert.equal(d.says(), 'Do you want to proceed?');
});

test('what was not drawn after a no is kept in mind: asked again, the new question is the one on the screen, and its end leaves nothing asked', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', RM);
  a.hook(10, 'PermissionRequest', search('hotels'));
  a.see(100, runs('rm -rf build'));
  a.q.answer(false, T + 200);
  for (const ms of [300, 6200]) a.see(ms, BOX);
  a.hook(10_000, 'PermissionRequest', search('hotels'));
  a.see(10_100, searches('hotels'));
  assert.deepEqual([a.says(), a.q.card?.at, a.q.refusesAnswer(a.q.card!, T + 10_100)], ['{"query":"hotels"}', new Date(T + 10_000).toISOString(), null]);
  a.q.answer(true, T + 11_000);
  a.hook(12_000, 'PostToolUse', search('hotels'));
  assert.equal(a.says(), null);
});

test('a hook that comes after its dialog takes it from a question that only could be its, also from one that some of its words speak for', () => {
  const draft = (subject: string) => ({ tool_name: 'mcp__mail__send', tool_input: { to: 'Ana', subject } });
  const a = asked(), screen = uses('mail - Send (MCP)(to: "Ana", subject: "Rent")');
  a.hook(0, 'PermissionRequest', draft('Dinner'));
  a.see(100, screen);
  a.hook(200, 'PermissionRequest', draft('Rent'));
  a.see(300, screen);
  assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 300)], ['{"to":"Ana","subject":"Rent"}', null]);
});

test('what was only read is over with its dialog: another one is another question, and a hook that comes when none stands there is no answer\'s', () => {
  const a = asked(), connects = (host: string) => uses(`Connect to ${host}`);
  a.see(0, connects('one.example.com'));
  a.see(1000, connects('two.example.com'));
  assert.equal(a.q.card?.at, new Date(T + 1000).toISOString());
  for (const ms of [1100, 1900]) a.see(ms, BOX);
  a.see(1950, connects('two.example.com'));
  assert.equal(a.q.card?.at, new Date(T + 1950).toISOString(), 'the same words, another time');
  a.q.answer(true, T + 2000);
  a.see(2100, BOX);
  a.hook(2200, 'PermissionRequest', PAY);
  a.see(2300, uses('bank - Pay (MCP)(to: "Ana")'));
  assert.deepEqual([a.says(), a.q.refusesAnswer(a.q.card!, T + 2300)], ['{"to":"Ana"}', null]);
});

test('a question that was seen and comes back, as from another view of the conversation, asks all it did', () => {
  const a = asked();
  a.hook(0, 'PermissionRequest', RM);
  a.see(100, dialog('Is this how it should go?'));
  a.hook(200, 'Stop');
  a.see(300, UNKNOWN);
  a.see(1100, UNKNOWN);
  assert.equal(a.says(), null);
  a.see(1200, dialog('Is this how it should go?'));
  assert.equal(a.says(), 'rm -rf build');
});

test('no words are typed while a menu stands there, whatever the state: what is asked for is said, or that it is a menu', () => {
  const a = asked(), idle = { state: 'idle', gate: null } as const;
  a.see(0, BOX);
  assert.equal(a.q.refusesPrompt(idle), null);
  a.see(100, ' Select model\n\n ❯ 1. Default\n   2. Opus');
  assert.match(a.q.refusesPrompt(idle)!, /choose from a menu/);
  a.see(200, runs('ls'));
  assert.match(a.q.refusesPrompt(idle)!, /asks for a permission/);
  a.see(300, UNKNOWN);
  assert.match(a.q.refusesPrompt({ state: 'awaiting-permission', gate: null })!, /asks for a permission/);
});

test('H-12 AC-6: a dialog read before its hook came keeps the time it was first read beside its hook\'s, and an answer is judged by the hook\'s alone', () => {
  const a = asked();
  a.see(120, runs('rm -rf build'));
  const read = a.q.card!;
  assert.equal(read.seenAt, undefined);
  a.hook(240, 'PermissionRequest', RM);
  assert.deepEqual([a.q.card?.at, a.q.card?.seenAt], [new Date(T + 240).toISOString(), new Date(T + 120).toISOString()]);
  assert.match(a.q.refusesAnswer(read, T + 500)!, /no longer asks that/, 'what the screen alone said is not what the hook says');
  assert.equal(a.q.refusesAnswer(a.q.card!, T + 500), null);
  const b = asked();
  b.hook(0, 'PermissionRequest', RM);
  b.see(100, runs('rm -rf build'));
  assert.equal(b.q.card?.seenAt, undefined);
});
