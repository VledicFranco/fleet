// Several questions of one session, as agents ask them side by side: whose dialog is on the screen, what the card says, and which key is typed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { sleep } from '../util.ts';
import { answer, asks, bash, BOX, card, CONNECTS, creates, dialog, longAgo, menu, PAY, PLANNED, plans, read, RM, runs, search, searches, stopped, tall, typed, type Typed, until, uses, whole } from './typed.testkit.ts';

const write = (file_path: string) => ({ tool_name: 'Write', tool_input: { file_path } });
const planned = PLANNED.tool_input.plan, paid = JSON.stringify(PAY.tool_input);

const refused = (w: Typed) => assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once, or its screen shows another/);

// Side by side: each test has a session of its own and spends its time waiting.
describe('several questions of one session', { concurrency: 6 }, () => {
test('two agents ask side by side: the card is the question whose dialog stands on the screen, and the other is asked after it', async (t) => {
  for (const [first, second, a, b] of [[write('/w/secrets.env'), write('/w/notes.md'), creates('secrets.env', 'A=1'), creates('notes.md', 'hi')], [bash('npm test && rm -rf build'), bash('npm test'), runs('npm test && rm -rf build'), runs('npm test')]] as const) {
    const w = typed(t), of = (c: typeof first | typeof second) => Object.values(c.tool_input)[0];
    w.hook('PermissionRequest', first);
    w.draw(a);
    await menu(w);
    w.hook('PermissionRequest', second);
    assert.equal(card(w)[1], of(first), 'no card changes under a finger');
    await sleep(300);
    assert.equal(card(w)[1], of(first));
    await answer(w, 1);
    w.draw(b);
    await asks(w, of(second));
    assert.equal(card(w)[1], of(second), 'before the first one has run');
    w.hook('PostToolUse', first);
    await answer(w, 3);
    await until(() => w.s.info.state === 'idle');
    assert.deepEqual([w.written, w.s.info.pendingPermission], [['1', '3'], null]);
  }
});

test('where the screen does not tell which of two questions its dialog asks, none is answered; the second is asked once the first has run', async (t) => {
  const w = typed(t), wipe = { tool_name: 'mcp__disk__wipe', tool_input: { disk: 'C' } };
  w.hook('PermissionRequest', wipe);
  w.hook('PermissionRequest', PAY);
  w.draw(tall(uses('disk - Wipe (MCP)(disk: "C")')));
  await menu(w);
  for (const choice of [1, 3]) await assert.rejects(w.s.answerPermission(choice), /^Error: It asks for more than one thing/);
  w.hook('PostToolUse', wipe);
  assert.deepEqual(card(w), ['awaiting-permission', paid]);
  w.draw(uses('bank - Pay (MCP)(to: "Ana")'));
  await answer(w, 1);
  assert.deepEqual(w.written, ['1']);
});

test('a plan or a file that quotes the other question\'s command is not that question: a yes is the answer to the dialog that stands there', async (t) => {
  const plan = plans('Rewrite the store, then check it:\r\n\r\n   npm test'), file = creates('a.md', '1 To check it all, as each of us does before a push, run\r\n    npm test');
  for (const [other, screen, yes, said] of [[PLANNED, plan, '2', planned], [write('/w/a.md'), file, '1', '/w/a.md']] as const) {
    for (const both of [[other, bash('npm test')], [bash('npm test'), other]]) {
      const w = typed(t);
      for (const ask of both) w.hook('PermissionRequest', ask);
      w.draw(screen);
      await menu(w);
      await assert.rejects(w.s.answerPermission(1, { tool: 'Bash', summary: 'npm test' }), /no longer asks that/);
      assert.deepEqual([card(w)[1], w.written], [said, []]);
      await answer(w, 1);
      assert.deepEqual(w.written, [yes]);
    }
  }
  // Nor is a description that does, though it is longer than the command above it.
  const w = typed(t);
  for (const ask of [bash('rm -rf build', 'npm test --workspaces'), bash('npm test --workspaces')]) w.hook('PermissionRequest', ask);
  w.draw(runs('rm -rf build', 'npm test --workspaces'));
  await menu(w);
  assert.equal(card(w)[1], 'rm -rf build');
});

test('a dialog that only the next hook can tell of takes no answer to another question', async (t) => {
  for (const screen of [plans('Fill the table'), runs('npm test'), creates('notes.md', 'hi')]) {
    const w = typed(t);
    w.hook('PermissionRequest', RM);
    w.draw(screen);
    await menu(w);
    for (const choice of [1, 3]) await assert.rejects(answer(w, choice), /^Error: It asks for more than one thing at once, or its screen shows another/);
    assert.deepEqual([card(w)[1], w.written], ['rm -rf build', []]);
  }
});

test('no yes to a command goes into the dialog of something else, though nothing else is known to be asked: a connection', async (t) => {
  // The sandbox asks in front of the command: the card says that, and a yes to the command, given a moment ago, is none to it.
  const a = typed(t);
  a.hook('PermissionRequest', bash('npm test'));
  a.draw(runs('npm test'));
  await menu(a);
  const command = a.s.info.pendingPermission!;
  a.draw(CONNECTS);
  await asks(a, 'example.com');
  await assert.rejects(a.s.answerPermission(1, command), /^Error: It no longer asks that/);
  assert.equal(card(a)[1], 'example.com');
  // It asked first, and another agent's command comes: the card stays what the screen asks, and the yes is to that.
  const b = typed(t);
  b.draw(CONNECTS);
  await asks(b, 'example.com');
  b.hook('PermissionRequest', bash('npm test'));
  await sleep(200);
  assert.equal(card(b)[1], 'example.com');
  await answer(b, 1);
  b.draw(runs('npm test'));
  await asks(b, 'npm test');
  await answer(b, 3);
  assert.deepEqual([a.written, b.written], [[], ['1', '3']]);
});

test('the only question there is takes the answer to a dialog that Fleet cannot read; beside another one it is not taken for granted', async (t) => {
  const FLOW = { tool_name: 'Workflow', tool_input: { script: 'export const meta = {}' } }, script = JSON.stringify(FLOW.tool_input);
  const lists = { tool_name: 'mcp__mail__list', tool_input: { id: 'abc' } }, listed = JSON.stringify(lists.tool_input);
  const asksAs = (title: string, own: string, options: string[]) => whole(title, own, '', 'Do you want to proceed?', options);
  const flow = asksAs('Run a dynamic workflow?', 'It will spin up several agents: 1. Review', ['Yes, run it', 'View raw script', 'No']);
  for (const [call, summary, screen] of [[FLOW, script, flow], [bash('npm test'), 'npm test', asksAs('Shell', 'Runs the tests\n$ npm test', ['Yes', 'No'])], [lists, listed, asksAs('Mail wants to read a list', 'Which one: the last', ['Yes', 'No'])]] as const) {
    for (const [choice, key] of [[1, '1'], [3, screen === flow ? '3' : '2']] as const) for (const late of [false, true]) {
      const w = typed(t);
      if (late) { w.draw(screen); await menu(w); }
      w.hook('PermissionRequest', call);
      if (!late) { w.draw(screen); await menu(w); }
      await sleep(150); // a second look at the same dialog
      assert.deepEqual(card(w), ['awaiting-permission', summary]);
      await answer(w, choice);
      assert.deepEqual(w.written, [key]);
    }
  }
  // What was seen with a dialog of its own does not take the next one; nor does one of two.
  const seen = typed(t), two = typed(t);
  seen.hook('PermissionRequest', lists);
  seen.draw(uses('mail - List (MCP)(id: "abc")'));
  await menu(seen);
  seen.draw(asksAs('Mail wants to send a letter', 'To Ana', ['Yes', 'No']));
  for (const call of [lists, { ...lists, tool_input: { id: 'xyz' } }]) two.hook('PermissionRequest', call);
  two.draw(asksAs('Mail wants to read a list', 'Which one: the last', ['Yes', 'No']));
  await menu(two);
  await sleep(200);
  for (const w of [seen, two]) { await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/); assert.deepEqual(w.written, []); }
});

test('a call that was given no words is answered too, and a long command before the short one that it begins with', async (t) => {
  for (const [name, drawn, input] of [['mcp__fs__list', 'fs - List (MCP)(path: ".")', { path: '.' }], ['mcp__web__shot', 'web - Shot (MCP)(full: true)', { full: true }], ['mcp__web__shot', 'web - Shot (MCP)()', {}]] as const) for (const late of [false, true]) {
    const w = typed(t), call = { tool_name: name, tool_input: input };
    if (late) { w.draw(uses(drawn)); await menu(w); }
    w.hook('PermissionRequest', call);
    if (!late) { w.draw(uses(drawn)); await menu(w); }
    assert.equal(w.s.info.pendingPermission?.tool, name);
    await answer(w, 1);
    assert.deepEqual(w.written, ['1']);
  }
  // What stands right under the short one rules it out: not its description where it was given one, nor nothing where it was given none, but the long
  // one's next line.
  const both = `git add -A\ngit commit -m "$(cat <<'EOF'\nFix it\nEOF\n)"\ngit push --force`;
  for (const described of [true, false]) {
    const w = typed(t), about = (c: string) => (!described ? '' : c === both ? 'Runs it' : 'Stages it');
    for (const c of ['git add -A', both]) w.hook('PermissionRequest', bash(c, about(c)));
    w.draw(runs('git add -A\ngit commit -m "Fix it"\n… +1 line', about(both)));
    await asks(w, both);
    await answer(w, 1);
    assert.deepEqual(w.written, ['1'], `described: ${described}`);
  }
});

test('a short command takes no yes to a payment whose hook is late, though its letters stand in what the payment says', async (t) => {
  const w = typed(t), pays = whole('Tool use', 'bank - Pay (MCP)(to: "Ana")\nPays the bills', '', 'Do you want to proceed?', ['Yes', 'No']);
  w.draw(pays);
  await asks(w, 'Do you want to proceed?');
  w.hook('PermissionRequest', bash('ls'));
  await sleep(150);
  await assert.rejects(w.s.answerPermission(1, { tool: 'Bash', summary: 'ls' }), /no longer asks that/);
  const after = typed(t);
  after.hook('PermissionRequest', bash('ls'));
  after.draw(pays);
  await menu(after);
  await assert.rejects(answer(after, 1), /^Error: It asks for more than one thing at once/);
  assert.deepEqual([w.written, after.written], [[], []]);
});

test('a command that was answered in the terminal takes no yes to a dialog that has only a part of it, or speaks of it', async (t) => {
  for (const [command, next] of [
    ['npm test', runs('cat x && npm test; rm -rf /tmp/x')], ['git push', runs('git add -A && git push --force')], ['git status', runs('rm -rf build', 'So that git status is clean')],
    ['npm test -- src/index.ts', whole('Edit file', 'src/index.ts', 'a', 'Do you want to make this edit to index.ts?', ['Yes', 'No'])],
  ] as const) {
    const w = typed(t);
    w.hook('PermissionRequest', bash(command));
    w.draw(runs(command));
    await menu(w);
    w.draw(next);
    await read(w);
    await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/, command);
    assert.deepEqual(w.written, []);
    w.draw(runs(command));
    await read(w);
    await answer(w, 1);
    assert.deepEqual(w.written, ['1'], 'its own dialog again');
  }
});

test('a question that was answered in the terminal, and whose place another one took, is not the card again when that one is done', async (t) => {
  const w = typed(t), cards: Array<string | null> = [];
  w.hook('PermissionRequest', bash('npm test'));
  w.draw(runs('npm test'));
  await menu(w);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await answer(w, 1);
  w.hook('PostToolUse', bash('ls'));
  for (let i = 0; i < 60; i++) { cards.push(card(w)[1]); await sleep(20); }
  assert.deepEqual([[...new Set(cards)], w.s.info.state], [[null], 'busy']);
  // Not answered after all: its dialog stands there again, and so does the card.
  w.hook('PermissionRequest', bash('npm run lint'));
  w.draw(runs('npm run lint'));
  await asks(w, 'npm run lint');
  w.hook('PermissionRequest', bash('npm run build'));
  w.draw(runs('npm run build'));
  await asks(w, 'npm run build');
  await answer(w, 1);
  w.draw(runs('npm run lint'));
  await asks(w, 'npm run lint');
  await answer(w, 1);
  assert.deepEqual(w.written, ['1', '1', '1']);
});

test('of two tools, or two calls of one, the words the dialog draws tell which it is, and an unanswered command that runs is not in their way', async (t) => {
  const one = typed(t);
  for (const query of ['flights to Rome', 'flights']) one.hook('PermissionRequest', search(query));
  for (const [query, choice] of [['flights', 1], ['flights to Rome', 3]] as const) {
    one.draw(searches(query));
    await asks(one, `{"query":"${query}"}`);
    await answer(one, choice);
  }
  assert.deepEqual(one.written, ['1', '3']);
  const two = typed(t);
  two.hook('PermissionRequest', bash('npm test'));
  two.draw(runs('npm test'));
  await menu(two);
  two.hook('PermissionRequest', search('hotels'));
  two.draw(searches('hotels'));
  await asks(two, '{"query":"hotels"}');
  await answer(two, 1);
  assert.deepEqual(two.written, ['1']);
});

test('an answered question is never the card again: the next one is, at once, though the command failed or still runs', async (t) => {
  for (const [next, screen, said] of [[PAY, uses('bank - Pay (MCP)(to: "Ana")'), paid], [search('flights'), searches('flights'), '{"query":"flights"}'], [PLANNED, plans('Run npm test'), planned]] as const) {
    for (const beside of [true, false]) {
      const w = typed(t);
      w.hook('PermissionRequest', bash('npm test'));
      w.draw(runs('npm test'));
      await menu(w);
      if (beside) w.hook('PermissionRequest', next);
      await answer(w, 1);
      if (!beside) w.hook('PermissionRequest', next);
      w.draw(screen);
      await asks(w, said);
      assert.equal(card(w)[1], said);
      await answer(w, 3);
      assert.deepEqual(w.written, ['1', '3']);
    }
  }
});

test('a call that ended, or failed, takes its own question along and brings no answered one back', async (t) => {
  const w = typed(t);
  for (const command of ['npm test', 'npm run lint']) {
    w.hook('PermissionRequest', bash(command));
    w.draw(runs(command));
    await asks(w, command);
    await menu(w);
    await answer(w, 1);
    await sleep(150);
  }
  w.hook('PostToolUse', bash('npm run lint'));
  assert.deepEqual(card(w), ['busy', null], 'npm test still runs, and is not asked again');
  // Asked again while it runs, and it fails: the call that ends is the one that was allowed.
  w.hook('PermissionRequest', bash('npm test'));
  w.draw(runs('npm test'));
  await menu(w);
  w.hook('PostToolUseFailure', { ...bash('npm test'), error: 'exit 1' });
  assert.deepEqual(card(w), ['awaiting-permission', 'npm test']);
  w.hook('PostToolUseFailure', { ...bash('npm test'), error: 'exit 1' });
  assert.equal(w.s.info.pendingPermission, null);
  assert.ok(!JSON.stringify(w.events).includes('exit 1'), 'what a tool said is in no event');
});

test('a queued prompt that is taken beside an open question takes nothing from it, and nothing but the screen ends it', async (t) => {
  for (const [ask, screen, said] of [[bash('rm -rf build && git push --force'), runs('rm -rf build && git push --force'), 'rm -rf build && git push --force'], [PAY, uses('bank - Pay (MCP)(to: "Ana")'), paid]] as const) {
    const w = typed(t);
    w.hook('UserPromptSubmit', { prompt: 'clean up' });
    w.hook('PermissionRequest', ask);
    w.draw(screen);
    await menu(w);
    const asked = w.s.info.pendingPermission;
    w.hook('Stop', { last_assistant_message: 'An agent still works.' });
    w.hook('UserPromptSubmit', { prompt: 'and then the docs' });
    await sleep(300);
    assert.deepEqual([card(w), w.s.info.pendingPermission === asked, w.s.info.lastPrompt], [['awaiting-permission', said], true, 'and then the docs']);
    await answer(w, 1);
    await until(() => w.s.info.state !== 'awaiting-permission');
    assert.deepEqual(card(w), ['busy', null], 'the new turn goes on');
  }
});

test('a dialog that is drawn long after its hook, or after a prompt, still asks all that its hook said', async (t) => {
  for (const [ask, screen, said] of [[bash('rm -rf build && git push --force'), runs('rm -rf build && git push --force'), 'rm -rf build && git push --force'], [PAY, uses('bank - Pay (MCP)(to: "Ana")'), paid], [PLANNED, plans('1. Fill the table'), planned]] as const) {
    const w = typed(t);
    w.draw(BOX);
    longAgo(() => w.hook('PermissionRequest', ask));
    const asked = w.s.info.pendingPermission;
    await until(() => w.s.info.state !== 'awaiting-permission');
    assert.equal(w.s.info.pendingPermission, null, 'no dialog came');
    w.hook('UserPromptSubmit', { prompt: 'go on' });
    w.draw(screen);
    await until(() => w.s.info.state === 'awaiting-permission');
    assert.deepEqual([card(w), w.s.info.pendingPermission === asked], [['awaiting-permission', said], true]);
    await answer(w, 3);
    assert.deepEqual(w.written, ['3']);
  }
  // A command that the owner's own hook allowed runs for a while: another tool's dialog, or a menu, is not its.
  for (const screen of [uses('bank - Pay (MCP)(to: "Ana")'), ' Select model\r\n\r\n ❯ 1. Default\r\n   2. Opus']) {
    const w = typed(t);
    w.draw(BOX);
    longAgo(() => w.hook('PermissionRequest', bash('npm run build')));
    await until(() => w.s.info.state !== 'awaiting-permission');
    w.draw(screen);
    await menu(w);
    assert.notEqual(card(w)[1], 'npm run build');
  }
});

test('a yes is the option that says it: to a plan it turns auto mode on only where that was asked for', async (t) => {
  for (const [choice, key] of [[1, '2'], [2, '1'], [3, '3']] as const) {
    const w = typed(t);
    w.hook('PermissionRequest', PLANNED);
    w.draw(plans('Fill the table'));
    await menu(w);
    await answer(w, choice);
    assert.deepEqual(w.written, [key]);
  }
  const w = typed(t);
  w.hook('PermissionRequest', PLANNED);
  w.draw(dialog('Would you like to proceed?').replace('1. Yes', '1. Yes, and use auto mode'));
  await menu(w);
  await assert.rejects(answer(w, 1), /^Error: It asks to choose, and no option there is a yes to this alone/);
  assert.deepEqual(w.written, []);
});
});

// One after another: the first two stop the clock.
test('no yes to a command that was answered in the terminal goes into the dialog of a payment whose hook is late', async (t) => {
  const c = typed(t);
  c.hook('PermissionRequest', bash('npm test'));
  c.draw(runs('npm test'));
  await menu(c);
  await stopped(async () => { // 700 ms with no dialog, and the command is over
    c.draw(BOX);
    await read(c);
    c.draw(uses('bank - Pay (MCP)(to: "Ana")'));
    await sleep(250);
    await refused(c);
  });
  c.hook('PermissionRequest', PAY);
  await asks(c, paid);
  await answer(c, 1);
  assert.deepEqual(c.written, ['1']);
});

test('an answer given the moment a dialog comes waits for a hook that is still on its way: the dialog can be that call\'s', async (t) => {
  const pay = (amount: number) => ({ tool_name: 'mcp__bank__pay', tool_input: { to: 'Ana', note: 'Rent', amount } });
  for (const late of [true, false]) {
    const w = typed(t);
    w.hook('PermissionRequest', pay(5));
    w.draw(uses('bank - Pay (MCP)(to: "Ana", note: "Rent", amou…)\nPays from the house account'));
    await w.s.waitFor(() => w.s.lastClass?.menu === true, 60_000); // in the very step it is seen
    await stopped(async () => { // the 250 ms the answer waits for it
      if (late) setTimeout(() => w.hook('PermissionRequest', pay(5000)), 100);
      const answered = answer(w, 1);
      if (late) { await assert.rejects(answered, /^Error: It asks for more than one thing at once/); assert.deepEqual(w.written, []); }
      else { await answered; assert.deepEqual(w.written, ['1']); }
    });
  }
});

test('after a hook was lost, a dialog that comes after it is answered in the terminal, the prompt box back or not', async (t) => {
  const w = typed(t);
  w.hook('PermissionRequest', bash('npm test'));
  w.s.hookLost();
  w.draw(runs('npm test'));
  await asks(w, 'npm test');
  await assert.rejects(answer(w, 1), /^Error: A hook did not reach Fleet/);
  w.draw(BOX);
  await until(() => w.s.lastClass?.box === true);
  w.hook('PermissionRequest', bash('npm run build'));
  w.draw(runs('npm run build'));
  await asks(w, 'npm run build');
  await assert.rejects(answer(w, 1), /^Error: A hook did not reach Fleet/);
  assert.deepEqual(w.written, []);
});

test('an answer given without the card it is for is judged against the card that stood: a dialog that takes its place meanwhile is not answered', async (t) => {
  const w = typed(t);
  w.hook('PermissionRequest', bash('npm run e2e'));
  w.hook('PermissionRequest', bash('git push --force'));
  w.draw(runs('npm run e2e'));
  await asks(w, 'npm run e2e');
  await sleep(300);
  w.draw(runs('git push --force')); // not read yet as the answer is asked for: the card still says the other one
  await assert.rejects(w.s.answerPermission(1), /^Error: It no longer asks that/);
  assert.deepEqual(w.written, []);
});
