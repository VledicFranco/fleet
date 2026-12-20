// Several questions of one session, as agents ask them side by side: whose dialog is on the screen, what the card says, and which key is typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sleep } from '../util.ts';
import { DIALOG_GONE_MS } from './questions.ts';
import { bash, BOX, CONNECTS, creates, dialog, longAgo, PAY, PLANNED, plans, RM, runs, search, searches, tall, typed, until, uses, whole } from './typed.testkit.ts';

type Typed = ReturnType<typeof typed>;
const card = (w: Typed) => [w.s.info.state, w.s.info.pendingPermission?.summary ?? null];
const asks = (w: Typed, summary: string) => until(() => w.s.info.pendingPermission?.summary === summary);
/** As the page does it: the answer names the question on the card. */
const answer = (w: Typed, choice: number) => w.s.answerPermission(choice, w.s.info.pendingPermission!);
const menu = (w: Typed) => until(() => w.s.lastClass?.menu === true);
const write = (file_path: string) => ({ tool_name: 'Write', tool_input: { file_path } });
const planned = JSON.stringify(PLANNED.tool_input), paid = JSON.stringify(PAY.tool_input);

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
  for (const ask of [RM, bash('npm test --workspaces')]) w.hook('PermissionRequest', ask);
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

test('no yes to a command goes into the dialog of something else, though nothing else is known to be asked: a connection, or a payment whose hook is late', async (t) => {
  const refused = (w: Typed) => assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once, or its screen shows another/);
  // The sandbox asks in front of the command.
  const a = typed(t);
  a.hook('PermissionRequest', bash('npm test'));
  a.draw(runs('npm test'));
  await menu(a);
  a.draw(CONNECTS);
  await sleep(200);
  await refused(a);
  // It asked first, and another agent's command comes: the card stays what the screen asks, and the yes is to that.
  const b = typed(t);
  b.draw(CONNECTS);
  await asks(b, 'Do you want to allow this connection?');
  b.hook('PermissionRequest', bash('npm test'));
  await sleep(200);
  assert.equal(card(b)[1], 'Do you want to allow this connection?');
  await answer(b, 1);
  b.draw(runs('npm test'));
  await asks(b, 'npm test');
  await answer(b, 3);
  assert.deepEqual([a.written, b.written], [[], ['1', '3']]);
  // The command was answered in the terminal and runs; what is asked next is drawn before its hook has come.
  const c = typed(t);
  c.hook('PermissionRequest', bash('npm test'));
  c.draw(runs('npm test'));
  await menu(c);
  c.draw(BOX);
  await sleep(300);
  c.draw(uses('bank - Pay (MCP)(to: "Ana")'));
  await sleep(250);
  await refused(c);
  c.hook('PermissionRequest', PAY);
  await asks(c, paid);
  await answer(c, 1);
  assert.deepEqual(c.written, ['1']);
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

test('a dialog whose top comes into view only later, as in a terminal that grows, is still its question\'s', async (t) => {
  const long = Array.from({ length: 120 }, (_, i) => `echo "line ${i} of a file that is written as a heredoc"`).join('\n'), mail = { tool_name: 'mcp__mail__send', tool_input: { to: 'Ana', body: long } };
  const all: Array<[object, string]> = [[PLANNED, plans('Fill the table')], [bash(long), runs(`${long.split('\n').slice(0, 8).join('\n')}\n…`)], [mail, uses(`mail - Send (MCP)(to: "Ana", body: "${long.slice(0, 40).replaceAll('"', '\\"')}…")`)]];
  for (const [call, screen] of all) for (const late of [false, true]) {
    const w = typed(t);
    if (late) { w.draw(tall(screen, 9)); await menu(w); }
    w.hook('PermissionRequest', call);
    if (!late) { w.draw(tall(screen, 9)); await menu(w); }
    const said = card(w);
    w.draw(screen);
    await until(() => w.s.lastClass?.dialog.text !== '');
    await sleep(150);
    assert.deepEqual(card(w), said);
    await answer(w, 1);
    assert.equal(w.written.length, 1);
  }
});

test('a question whose dialog was seen without its top takes no yes to the next one, whose hook is late: only the end of the very same dialog is its', async (t) => {
  const balance = { tool_name: 'mcp__bank__balance', tool_input: { of: 'Ana' } }, list = { tool_name: 'mcp__bank__list_accounts', tool_input: {} }, build = 'cd /w/project && node build.mjs', wipe = 'cd /w/project && rm -rf data';
  const pay = uses('bank - Pay (MCP)(to: "Ana", amount: 900)'), shell = (c: string) => whole('Shell', `$ ${c}`, '', 'Do you want to proceed?', ['Yes', 'No']);
  const all: Array<[object, string, string]> = [
    [balance, uses('bank - Balance (MCP)(of: "Ana")'), pay], [list, uses('bank - List accounts (MCP)()'), pay], [bash(build), runs(build), runs(wipe, 'Clears it')], [PLANNED, plans('Fill the table'), plans('Empty the table')],
  ];
  for (const [call, screen, next] of all) for (const lines of [7, 9, Infinity]) for (const top of [Infinity, 9]) {
    const w = typed(t);
    w.hook('PermissionRequest', call);
    w.draw(tall(screen, lines));
    await menu(w);
    w.draw(tall(next, top)); // answered in the terminal
    await sleep(200);
    await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/, `${lines} then ${top}`);
    assert.deepEqual(w.written, []);
  }
  const w = typed(t);
  w.hook('PermissionRequest', bash(build));
  w.draw(shell(build));
  await menu(w);
  w.draw(shell(wipe));
  await sleep(200);
  await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/);
  assert.deepEqual(w.written, []);
});

test('a question seen without its top and answered in the terminal is not the card again, and is not in the way of the next one of its tool', async (t) => {
  const note = (s: string) => `git commit -m "$(cat <<'EOF'\n${s}\nEOF\n)"`, long = note(Array.from({ length: 40 }, (_, i) => `- change ${i}`).join('\n'));
  for (const [next, screen] of [['npm install', runs('npm install', 'Installs')], ['git commit -m "two"', runs('git commit -m "two"', 'Commits it')]] as const) {
    const w = typed(t), cards: Array<string | null> = [];
    w.hook('PermissionRequest', bash(long));
    w.draw(tall(runs(long, 'Commits all of it'), 12));
    await menu(w);
    w.hook('PermissionRequest', bash(next));
    w.draw(screen);
    await asks(w, next);
    await answer(w, 1);
    for (let i = 0; i < 60; i++) { cards.push(card(w)[1]); await sleep(20); }
    assert.ok(!cards.includes(long), next);
    // What the sandbox asks for that command can be answered.
    w.draw(CONNECTS);
    await asks(w, 'Do you want to allow this connection?');
    await answer(w, 3);
    assert.deepEqual(w.written, ['1', '3']);
  }
});

test('a question that was taken for another one\'s dialog, of which only the end was on the screen, waits for its own', async (t) => {
  const FLOW = { tool_name: 'Workflow', tool_input: { script: 'export const meta = {}' } }, flow = whole('Run a dynamic workflow?', 'It will spin up several agents: 1. Review', '', '', ['Yes, run it', 'View raw script', 'No']);
  const w = typed(t), pays = uses('bank - Pay (MCP)(to: "Ana")\nPays the bills');
  w.hook('PermissionRequest', FLOW);
  w.draw(tall(pays, 8));
  await menu(w);
  w.hook('PermissionRequest', PAY); // late: it was this one's dialog
  await sleep(150);
  await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/);
  w.draw(pays);
  await asks(w, paid);
  await answer(w, 1);
  await until(() => w.s.lastClass?.box === true);
  await sleep(DIALOG_GONE_MS + 300); // longer than a question whose dialog was seen is still asked
  w.draw(flow);
  await asks(w, JSON.stringify(FLOW.tool_input));
  await answer(w, 1);
  assert.deepEqual(w.written, ['1', '1']);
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
    await sleep(200);
    await assert.rejects(answer(w, 1), /^Error: It asks for more than one thing at once/, command);
    assert.deepEqual(w.written, []);
    w.draw(runs(command));
    await sleep(200);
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

test('a dialog that is taller than the screen is the only question there is', async (t) => {
  const w = typed(t);
  w.draw(tall(runs('npm test')));
  await asks(w, 'Do you want to proceed?');
  w.hook('PermissionRequest', bash('npm test'));
  assert.equal(card(w)[1], 'npm test', 'also where it was read before its hook came');
  await answer(w, 1);
  assert.deepEqual(w.written, ['1']);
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
  for (const [ask, screen, said] of [[bash('rm -rf build && git push --force'), runs('rm -rf build && git push --force'), 'rm -rf build && git push --force'], [PAY, uses('bank - Pay (MCP)(to: "Ana")'), paid], [PLANNED, plans('Fill the table'), planned]] as const) {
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
