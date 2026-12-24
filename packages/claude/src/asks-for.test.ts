// Whose question the open dialog is: which call it names, and how well.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, asksFor, hasAll, mayAskFor, sameDialog, classifyScreen } from './index.ts';
import { close } from './classify.ts';
import { PERMISSION, PLAN, PLAN_DRAWN, FETCH, QUESTION, QUESTION_45, RUN, TIP, TIP_45, NAMED } from './screens.testkit.ts';

test('whose dialog it is: of another tool never, of its own by the words right under the title, as a whole, the longer where two fit', () => {
  const asks = (screen: string, tool: string, summary: string) => asksFor(classifyScreen(screen), { tool, summary });
  const bash = (screen: string, command: string) => asks(screen, 'Bash', command);
  assert.equal(bash(RUN('npm te\nst'), 'npm test'), 1.5 + 'npmtest'.length, 'wrapped');
  assert.equal(bash(RUN('$ npm test'), 'npm test'), 1.5 + 'npmtest'.length, 'behind a prompt\'s sign');
  assert.ok(bash(RUN('npm test\nrm -rf build'), 'npm test\nrm -rf build')! > bash(RUN('npm test\nrm -rf build'), 'npm test')!);
  assert.equal(bash(RUN('npm test && rm -rf build'), 'npm test'), null, 'only a part of it');
  assert.equal(bash(RUN('git commit -m "Fix it"'), 'git commit -m "$(cat <<\'EOF\'\nFix it\nEOF\n)"'), 1.5 + 'gitcommit-m"Fixit"'.length, 'drawn otherwise than it was given');
  assert.deepEqual([bash(RUN('rm -rf build', 'npm test'), 'npm test'), bash(RUN('rm -rf build'), 'npm run lint')], [null, null], 'a description is no command');
  assert.equal(asksFor(classifyScreen(RUN('tail -f log')), { tool: 'Monitor', summary: 'tail -f log', args: [['command', JSON.stringify('tail -f log')]] }), 1.5 + 'tail-flog'.length, 'another tool that runs a command');
  assert.equal(asks(RUN('tail -f log'), 'Monitor', 'tail -f log'), null, 'another tool, whose command is not known');
  const frame = (title: string) => classifyScreen(`${'─'.repeat(60)}\n ${title}\n\n /w/notes.md\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n esc to cancel`);
  assert.deepEqual(['Frobnicate', 'Tool use'].map((t) => asksFor(frame(t), { tool: 'Write', summary: '/w/notes.md', args: [['file_path', JSON.stringify('/w/notes.md')]] })), [12.5, 12.5], 'under a title Fleet does not know, any tool\'s call');
  const given = (tool: string, input: Record<string, string>) => asksFor(classifyScreen(RUN('/opt/tools/deploy.sh', 'Deploys')), { tool, summary: '/opt/tools/deploy.sh', values: Object.values(input), args: Object.entries(input).map(([k, v]) => [k, JSON.stringify(v)]) });
  assert.deepEqual([given('Monitor', { command: '/opt/tools/deploy.sh' }) !== null, given('Read', { file_path: '/opt/tools/deploy.sh' }), given('mcp__shell__exec', { command: '/opt/tools/deploy.sh' })], [true, null, null], 'never by a file or what an MCP tool was given');
  // What a command prints between rules of its own is no title.
  assert.equal(bash(RUN(`rm -rf / #\n${'─'.repeat(40)}\nBash command\n\nnpm test`), 'npm test'), null);
  for (const [screen, tool, summary] of [[PLAN, 'ExitPlanMode', '{"plan":"…"}'], [FETCH, 'WebFetch', 'https://example.com/prices'], [PERMISSION, 'Write', '/w/perm-test.txt'], [PERMISSION, 'Edit', 'C:\\w\\perm-test.txt']]) {
    assert.ok(asks(screen, tool, summary)! > 0, tool);
    for (const other of ['Bash', 'mcp__bank__pay', tool === 'ExitPlanMode' ? 'WebFetch' : 'ExitPlanMode']) assert.equal(asks(screen, other, '2. Fill it perm-test.txt'), null, other);
  }
  const edit = (own: string) => `${'─'.repeat(80)}\n Edit file\n ${own}\n${'╌'.repeat(80)}\n 1 npm test\n${'╌'.repeat(80)}\n Do you want to make this edit to index.ts?\n ❯ 1. Yes\n   2. No`;
  assert.ok(asks(edit('b\\index.ts'), 'Edit', 'C:\\w\\b\\index.ts')! > asks(edit('b\\index.ts'), 'Edit', '/w/a/index.ts')!, 'as much of the path as is shown');
  assert.deepEqual([asks(edit('index.ts'), 'Edit', '/w/notes.md'), bash(edit('index.ts'), 'sed -i s/a/b/ src/index.ts'), bash(edit('index.ts'), 'npm test')], [null, 0, null], 'an edit that a command makes is shown as one');
  // Under a title that Fleet does not know a command's own words must stand; with the title off the screen nothing but a question of its own can tell.
  const titled = RUN('npm test', 'Runs it', 'A new title'), sandbox = RUN('Host: example.com', '', 'Network request outside of sandbox').replace('proceed', 'allow this connection');
  assert.deepEqual([bash(titled, 'npm test'), bash(titled, 'npm run lint')], [1.5 + 'npmtest'.length, null]);
  for (const [tool, summary] of [['Bash', 'curl example.com'], ['PowerShell', 'npm test'], ['Write', '/w/a.md'], ['Edit', '/w/a.md'], ['WebFetch', 'https://example.com'], ['ExitPlanMode', '{"plan":"x"}'], ['WebSearch', '{"query":"x"}'], ['mcp__bank__pay', '{"to":"Ana"}']]) {
    assert.deepEqual([sandbox, titled].flatMap((s) => [asks(s, tool, summary) ?? null, asks(s.slice(s.indexOf(' Do you')), tool, summary)]).filter((_, i) => i !== 2), [null, null, 0], tool);
  }
});

test('a dialog that Fleet cannot read can be the only question\'s, unless it speaks for something else', () => {
  const may = (screen: string, tool: string, summary: string) => mayAskFor(classifyScreen(screen), { tool, summary });
  const flow = RUN('This dynamic workflow will spin up multiple subagents: 1. Review', '', 'Run a dynamic workflow?'), pay = RUN('bank - Pay (MCP)(to: "Ana")', '', 'Tool use');
  const connects = RUN('Host: example.com', '', 'Network request outside of sandbox').replace('proceed', 'allow this connection');
  assert.deepEqual([asksFor(classifyScreen(flow), { tool: 'Workflow', summary: '{"script":"…"}' }), asksFor(classifyScreen(flow), { tool: 'WebSearch', summary: '{}', values: ['hotels'] })], [1, null]);
  for (const [screen, tool, summary] of [
    [RUN('Runs it', '$ npm test', 'Shell'), 'Bash', 'npm test'], [RUN('src/a.md', '', 'New file'), 'Write', '/w/src/a.md'], [RUN('Starts a dynamic workflow', '', 'Agents'), 'Workflow', '{}'],
    [RUN('Runs the tests (fast: 3 s)', '$ npm test', 'Shell'), 'Bash', 'npm test'],
    [RUN('Diseño wants to read a list', '', 'Tool use'), 'mcp__Dise_o__get', '{"id":"abc"}'], [RUN('greet() { echo "hi"; }', '', 'Shell'), 'Bash', 'greet() { echo "hi"; }'],
    [RUN('https://example.com/a', '', 'Open'), 'WebFetch', 'https://example.com/a'],
  ]) assert.equal(may(screen, tool, summary), true, tool);
  for (const [screen, tool, summary] of [
    [RUN('Runs it', '', 'Shell'), 'Bash', 'npm test'], [RUN('src/b.md', '', 'New file'), 'Write', '/w/src/a.md'], [flow, 'AskUserQuestion', '{}'], [pay, 'Workflow', '{}'], [pay, 'mcp__shop__pay', '{"to":"Bob"}'],
    [pay, 'mcp__bank__pay', '{"to":"Bob"}'], [RUN('Web Search("hotels")', '', 'Tool use'), 'WebSearch', '{"query":"trains"}'], [connects, 'Workflow', '{}'], [connects, 'Bash', 'npm test'],
    [connects.replace('Network request outside of sandbox', 'Sandbox'), 'AskUserQuestion', '{}'],
    // Never a part of a word, or of a line; and no call that another tool's dialog writes out.
    [RUN('bank - Pay (MCP)(to: "Ana")', 'Pays the bills', 'Tool use'), 'Bash', 'ls'], [RUN('Pays the bills', '', 'Bank'), 'Bash', 'ls'], [RUN('ls', '', 'bank - Pay (MCP)'), 'Bash', 'ls'], [RUN('cat x && npm test', '', 'Shell'), 'Bash', 'npm test'],
    [RUN('src/data.md', '', 'New file'), 'Write', '/w/a.md'], [RUN('https://example.com/pay', '', 'Open'), 'WebFetch', 'https://example.com/'], [RUN('A digital thing', '', 'Bank'), 'mcp__git__push', '{}'],
    [RUN('Web Search("hotels")', '', 'Tool use'), 'Workflow', '{}'], [RUN('Skill(deploy)', '', 'Tool use'), 'Skill', '{}'], [RUN('Read(/w/secret.env)', '', 'Read'), 'Read', '{}'],
    // Nothing on it says whose it is.
    [RUN('Which one?', '', 'A question'), 'AskUserQuestion', '{}'], [RUN('/w/project $ rm -rf build', '', 'Shell command'), 'AskUserQuestion', '{}'],
  ]) assert.equal(may(screen, tool, summary), false, `${tool} ${summary}`);
});

test('a tool with no dialog of its own is known by what it was given: every value that is drawn, as a whole, on any width', () => {
  const fits = (drawn: string, tool: string, ...values: string[]) => asksFor(classifyScreen(RUN(drawn, 'It does that', 'Tool use')), { tool, summary: values.length ? JSON.stringify(values) : '', values }) ?? -1;
  const pay = 'mcp__bank__pay', drawn = 'bank - Pay (MCP)(to: "Ana", amount: 90)';
  assert.ok(fits(drawn, pay, 'Ana', '90') > 1);
  for (const [tool, values] of [[pay, ['Bob', '9']], [pay, ['An', '0']], [pay, ['https://example.com/Ana']], ['mcp__shop__pay', ['Ana', '90']], ['WebSearch', ['Ana']], ['mcp__shop__pay', []]] as const) assert.equal(fits(drawn, tool, ...values), -1, `${tool} ${values}`);
  // The more of them the better, and best with its name; some are enough.
  const get = 'mcp__bank__get', order = [fits(drawn, pay, 'Ana', '90'), fits(drawn, pay, 'Ana'), fits(drawn, pay, 'Ana', 'Rent'), fits(drawn, get, 'Ana', '90'), fits(drawn, get, 'Ana', 'Rent'), 0];
  assert.deepEqual([order, new Set(order).size, order.map(hasAll)], [[...order].sort((a, b) => b - a), 6, [true, true, false, false, false, false]]);
  assert.equal(fits(drawn, pay, 'Ana', 'Ana', 'Rent'), fits(drawn, pay, 'Ana', 'Rent'), 'the same value twice says no more');
  // With no value its name tells, or at least its server's.
  for (const name of ['List labels', 'list_labels']) assert.ok(fits(`claude.ai Gmail - ${name} (MCP)()`, 'mcp__claude_ai_Gmail__list_labels') > 1, name);
  assert.deepEqual([ fits('claude.ai Gmail - Show them (MCP)()', 'mcp__claude_ai_Gmail__list_labels'), fits('Enter plan mode?', 'EnterPlanMode') > 1], [0, true]);
  for (const other of ['github - Delete repo (MCP)(name: "x")', 'git - Delete repo (MCP)(name: "x")', 'github - Delete all (MCP)()']) assert.equal(fits(other, 'mcp__git__status'), -1, other);
  const asked = [{ question: 'Which way should people log in to the new page?', header: 'Login', options: [{ label: 'A password' }] }];
  for (const s of [QUESTION, QUESTION_45]) assert.ok(asksFor(classifyScreen(s), { tool: 'AskUserQuestion', summary: JSON.stringify(asked), values: [asked[0].question, 'Login', 'A password'] })! > 0, 'a question of Claude\'s own');
  assert.ok(fits('Web Search("flights to Rome")', 'WebSearch', 'flights to Rome') > 1);
  assert.equal(fits('Web Search("flights to Rome")', 'WebSearch', 'flights'), -1, 'only a part of what is searched for');
  // «(MCP)» is the sign of an MCP tool, unless it is in a value. Of a server's name the tool's has only letters and digits.
  assert.ok(fits('Web Search("all (MCP) servers")', 'WebSearch', 'all (MCP) servers') > 1);
  assert.equal(fits(drawn, 'WebSearch', '(MCP)'), -1);
  assert.ok(fits('Diseño - Get (MCP)(id: "abc")', 'mcp__Dise_o__get', 'abc') > 1);
  // Quoted, escaped, broken by a narrow screen or at a line's end; of a path its end, of a long text its start.
  const body = 'Dear Ana, she said "yes" to\nthe table, and to all that stands on it';
  for (const [d, v] of [[`mail - Send (MCP)(body: ${JSON.stringify(body)})`, body], ['mail - Send (MCP)(body: "Dear Ana, she\nsaid \\"yes\\" to\\nthe table, and to all that st\nands on it")', body], [`mail - Send (MCP)\n${body}`, body], ['mail - Send (MCP)\nTo: Ana', 'Ana'], ['mail - Send (MCP)\nTo:\nAn\na\nLater', 'Ana'], ['mail - Send (MCP)(body: "Ana,\n\\"yes\\" she said")', 'Ana, "yes" she said']]) assert.ok(fits(d, 'mcp__mail__send', v) > 1, d);
  for (const [d, tool, v] of [['Read(src/a.ts)', 'Read', '/w/src/a.ts'], ['Read(src\\a.ts)', 'Read', 'C:\\w\\src\\a.ts'], [`mail - Send (MCP)(body: ${JSON.stringify(body).slice(0, 40)}…)`, 'mcp__mail__send', body]]) { const f = fits(d, tool, v); assert.ok(f > 0 && f < 1, `${d}: ${f}`); }
  assert.ok(fits('Read(src/a.ts)', 'Read', '/w/src/a.ts') > fits('Read(src/a.ts)', 'Read', '/w/lib/a.ts'));
  assert.equal(fits(`mail - Send (MCP)(body: "Dear Ana, she says no…)`, 'mcp__mail__send', body), -1, 'another text that starts alike');
});

test('a command is known by all that is drawn of it and not by its start; a file by its folder too, where that is drawn', () => {
  const fits = (screen: string, tool: string, summary: string) => asksFor(classifyScreen(screen), { tool, summary });
  const cd = (c: string) => `cd /w/project && ${c}`, commit = (s: string) => `git commit -m "$(cat <<'EOF'\n${s}\nEOF\n)"`, many = Array.from({ length: 90 }, (_, i) => `echo line ${i}`);
  for (const [drawn, command] of [
    [cd('npm run build'), cd('npm run build')], ['git commit -m "Fix it\n\n   All of it"', commit('Fix it\n\nAll of it')], ['git commit -m "Fix it"', commit('Fix it\n\nAll of it')], ['git add -A && git commit -m "Two"', `git add -A && ${commit('Two')}`],
    [`${many.slice(0, 5).join('\n   ')}\n   … +85 lines`, many.join('\n')], [many.join('\n   '), `${many.join('\n').slice(0, 500)}… (900 more characters: read them in the terminal)`], [`${many.slice(0, 40).join('\n   ')}\n   and more`, many.join('\n')],
  ]) assert.ok((fits(RUN(drawn), 'Bash', command) ?? 0) >= 1, command.slice(0, 60));
  for (const [drawn, command] of [
    [cd('rm -rf data'), cd('node build.mjs')], [cd('npm run 4'), cd('npm run 5')], [cd('rm -rf data'), cd(many.join('\n'))], ['git commit -m "Two"', commit('One')], ['git commit --amend', commit('One')], ['npm test && rm -rf build', 'npm test'], ['git commit -m "One" && git push --force', commit('One')],
    [`${many.join('\n   ')} && rm -rf data`, many.join('\n')],
  ]) assert.equal(fits(RUN(drawn), 'Bash', command), null, command.slice(0, 60));
  const url = (s: string) => FETCH.replace('https://example.com/prices', s);
  for (const [drawn, asked, yes] of [['https://example.com/prices', 'https://example.com/prices', true], ['https://example.com/a', 'https://example.com/ab', false], ['https://example.com/ab', 'https://example.com/a', false], ['https://example.com/pri…', 'https://example.com/prices', true]] as const) {
    assert.equal(fits(url(drawn), 'WebFetch', asked) !== null, yes, `${drawn} ${asked}`);
  }
  const file = (under: string) => `${'─'.repeat(80)}\n Create file\n ${under}\n${'╌'.repeat(80)}\n 1 hi\n${'╌'.repeat(80)}\n Do you want to create perm-test.txt?\n ❯ 1. Yes\n   2. No`;
  for (const [under, asked, yes] of [['b/perm-test.txt', '/w/b/perm-test.txt', true], ['b/perm-test.txt', '/w/a/perm-test.txt', false], ['~/b/perm-test.txt', '/home/me/b/perm-test.txt', true], ['../../b/perm-test.txt', '/w/b/perm-test.txt', true], ['perm-test.txt', '/w/a/perm-test.txt', true], ['b\\perm-test.txt', 'C:\\w\\b\\perm-test.txt', true]] as const) {
    assert.equal(fits(file(under), 'Write', asked) !== null, yes, `${under} ${asked}`);
  }
});

test('a call that is written out on its dialog is the one that was given just that, whole or as far as it is cut; another one with some of its words is not', () => {
  type Call = [tool: string, input: object];
  const fits = (drawn: string, [tool, input]: Call) => asksFor(classifyScreen(RUN(drawn, 'Sorts them by customer_id, please wait', 'Tool use')), {
    tool, summary: Object.keys(input).length ? JSON.stringify(input) : '', values: Object.values(input).filter((v) => typeof v !== 'boolean').map(String), args: Object.entries(input).map(([k, v]) => [k, JSON.stringify(v)]),
  }) ?? -1;
  const open = 'mcp__web__open', pay = 'mcp__bank__pay', url = 'https://shop.example/checkout/pay?order=12345&method=card', note = 'For the rent of the whole year';
  // What is drawn; whose it is; who else waits; whether all of it is drawn.
  for (const [drawn, its, others, all] of [
    ['web - Open (MCP)(url: "https://shop.example/checkout/…, newTab: true)', [open, { url, newTab: true }], [[open, { newTab: true }], [open, { url: 'https://shop.example/checkout', newTab: true }], [open, { url, newTab: false }], [open, { url }]], false],
    ['bank - Pay (MCP)(to: "Ana", note: "For the rent of…)', [pay, { to: 'Ana', note }], [[pay, { to: 'Ana' }], [pay, { to: 'Ana', note: 'For the rent' }], [pay, { note, to: 'Ana' }], [pay, {}]], false],
    ['bank - Pay (MCP)(to: "Ana", note: "Rent… and the deposit")', [pay, { to: 'Ana', note: 'Rent… and the deposit' }], [[pay, { to: 'Ana' }], [pay, { to: 'Ana', note: 'Rent' }]], true],
    ['crm - Delete (MCP)(customer_id: 7)', ['mcp__crm__delete', { customer_id: 7 }], [['mcp__crm__sort', { by: 'customer_id' }], ['mcp__crm__delete', { customer_id: 70 }], ['mcp__crm__sort', { customer_id: 7 }], ['mcp__hr__delete', { customer_id: 7 }]], true],
    ['crm - Remove it (MCP)(confirm: true)', ['mcp__crm__delete', { confirm: true }], [['mcp__crm__sort', { by: 'confirm' }], ['mcp__crm__delete', { confirm: false }], ['mcp__crm__delete', {}]], false],
    ['web - Shot (MCP)()', ['mcp__web__shot', {}], [['mcp__web__shot', { full: true }]], true],
    // Its own «…» can stand where it is cut.
    ['bank - Pay (MCP)(to: "Ana", note: "Rent…)', [pay, { to: 'Ana', note: 'Rent… and the deposit' }], [[pay, { to: 'Ana' }], [pay, { to: 'Ana', note: 'Deposit' }], [pay, { to: 'Bob', note: 'Rent… and the deposit' }]], false],
    ['fs - List (MCP)(path: ".")', ['mcp__fs__list', { path: '.' }], [['mcp__fs__list', { path: '..' }], ['mcp__fs__list', { path: '/w' }], ['mcp__fs__list', {}]], true],
    ['mail - Send (MCP)(body: "Dear Ana,\nshe said \\"yes\\" to\\nthe table", to: ["Bob"])', ['mcp__mail__send', { body: 'Dear Ana, she said "yes" to\nthe table', to: ['Bob'] }], [['mcp__mail__send', { body: 'yes', to: ['Bob'] }]], true],
  ] as Array<[string, Call, Call[], boolean]>) {
    assert.equal(hasAll(fits(drawn, its)), all, drawn);
    for (const other of others) assert.ok(fits(drawn, other) < fits(drawn, its) - 0.9 && !hasAll(fits(drawn, other)), `${drawn}: ${JSON.stringify(other)}`);
  }
  // A call that was given something is not the one that was given nothing; drawn another way, one with nothing to look for is never known to be all of it.
  assert.deepEqual([fits('web - Shot (MCP)()', ['mcp__web__shot', { full: true }]), fits('web - Shot (MCP)()', ['mcp__web__shot', { path: '.' }])], [-1, -1]);
  assert.deepEqual([hasAll(fits('fs - List (MCP)', ['mcp__fs__list', { path: '.' }])), hasAll(fits('fs - List (MCP)', ['mcp__fs__list', {}])), hasAll(fits('fs - List (MCP)', ['mcp__fs__list', { path: '/w' }]))], [false, true, false]);
  // Two that are cut before they part, or were given the same under a title that names neither: the dialog does not tell.
  assert.equal(fits('bank - Pay (MCP)(to: "Ana", note: "For…)', [pay, { to: 'Ana', note }]), fits('bank - Pay (MCP)(to: "Ana", note: "For…)', [pay, { to: 'Ana', note: 'Forget it' }]));
  assert.equal(fits('web - Open (MCP)(url: "https://shop.example/checkout…)', [open, { url }]), fits('web - Open (MCP)(url: "https://shop.example/checkout…)', [open, { url: 'https://shop.example/checkout' }]));
  assert.equal(fits('crm - Give (MCP)(id: 7)', ['mcp__crm__a', { id: 7 }]), fits('crm - Give (MCP)(id: 7)', ['mcp__crm__b', { id: 7 }]));
  // A title that only ends in a tool's name is not that one's; a call given nothing under a title that names neither says nothing of either.
  assert.deepEqual([hasAll(fits('crm - Remove customer (MCP)(id: 7)', ['mcp__crm__customer', { id: 7 }])), hasAll(fits('slack - Post message (MCP)(text: "hi")', ['mcp__slack__post_message', { text: 'hi' }])), hasAll(fits('slack - Post message (MCP)(text: "hi")', ['mcp__slack__slack_post_message', { text: 'hi' }]))], [false, true, true]);
  const pic = 'web - Take a picture (MCP)()\nTakes a picture of the page; see `list`';
  assert.deepEqual([fits(pic, ['mcp__web__screenshot', {}]), fits(pic, ['mcp__web__list', {}])], [0, 0]);
  // Where Claude Code cuts the line as a whole, what was given after the cut is not drawn: a call with one more name can be the one there too.
  const line = 'bank - Pay (MCP)(to: "Ana", note: "For the rent of the whole…)';
  assert.deepEqual([fits(line, [pay, { to: 'Ana', note, amount: 900 }]), fits(line, [pay, { to: 'Ana', note: 'For the rent of the whole house' }]), fits('bank - Pay (MCP)(to: "Ana", no…)', [pay, { to: 'Ana', note }])].map((f) => f > 1), [true, true, true]);
  // A value that ends in «…» of its own and stands whole is all of it.
  assert.equal(hasAll(fits('crm - Wait (MCP)(text: "Please wait…")', ['mcp__crm__wait', { text: 'Please wait…' }])), true);
  // Another call of the server written out there speaks against this one, whatever letters they share: its hook can come after that dialog.
  assert.equal(fits('crm - Delete (MCP)(customer_id: 7)', ['mcp__crm__sort', { by: 'customer_id' }]), -1);
  // A value that only looks cut says no more than one that is.
  assert.deepEqual([fits('mail - Send (MCP)(body: "Loading…")', ['mcp__mail__send', { body: 'Loading…' }]) > 1, asksFor(classifyScreen(RUN('Web Search("Loading… forever bug")', '', 'Tool use')), { tool: 'WebSearch', summary: 'x', values: ['Loading… forever bug'] })! > 1], [true, true]);
});

test('a plan is known by all of it in its frame, the longer where two stand there', () => {
  // As it was drawn, its card the plan's text (node signals.ts): the drawing has it without the marks of markdown, and no other one is taken for it.
  const real = classifyScreen(PLAN_DRAWN), fitsDrawn = (plan: string) => asksFor(real, { tool: 'ExitPlanMode', summary: plan.trim(), args: [['plan', JSON.stringify(plan)], ['planFilePath', '"/w/a.md"']] })!;
  assert.deepEqual([real.permission?.tool, hasAll(fitsDrawn('# The plan\n\nWrite one file.\n')), hasAll(fitsDrawn('# The plan\n\nWrite two files.\n'))], ['ExitPlanMode', true, false]);
  assert.deepEqual([1, 2, 3].map((n) => answerKey(n, real.options)), ['2', '1', '\x1b'], 'its first yes turns auto mode on, and its no is Esc');
  const fits = (plan: string, json = JSON.stringify(plan)) => asksFor(classifyScreen(PLAN), { tool: 'ExitPlanMode', summary: JSON.stringify({ plan }), args: [['plan', json]] });
  const its = '1. Ask: Do you want to create the table?\n2. Fill it', long = `${its}\n${'x'.repeat(20_000)}`;
  assert.deepEqual([hasAll(fits(its)!), hasAll(fits('2. Fill it')!), fits(its)! > fits('2. Fill it')!], [true, true, true]);
  assert.deepEqual([fits('1. Empty it\n2. Fill it'), fits(long, JSON.stringify(long).slice(0, 10_000)), asksFor(classifyScreen(PLAN), { tool: 'ExitPlanMode', summary: '{}' })], [1, 1, 1]);
});

test('of two commands that begin alike the one has it whose lines are drawn, whatever the description says or however it is cut', () => {
  const fits = (command: string, description: string, asked: string) => asksFor(classifyScreen(RUN(command, description)), { tool: 'Bash', summary: asked });
  const commit = 'git commit -m "$(cat <<\'EOF\'\nUpdate the dependencies\nEOF\n)"', drawn = 'git commit -m "Update the dependencies"', many = Array.from({ length: 25 }, (_, i) => `echo line ${i}`).join('\n');
  for (const [one, as, more] of [[commit, drawn, `${commit}\ngit push --force`], [many, many, `${many}\nnpm publish`]] as const) {
    assert.ok(fits(as, 'git commit, npm publish of it', one)! > (fits(as, 'git commit, npm publish of it', more) ?? 0), one.slice(0, 20));
    assert.ok(fits(as, 'npm publish of it', one)! > (fits(as, 'npm publish of it', more) ?? 0), one.slice(0, 20));
  }
  // Under a command stands the description its hook gave, or the start of it: a line that is not that is a longer command's, and nothing there speaks
  // against a described one. Where both can be the one drawn there, neither is ruled out, and the dialog does not tell (questions.ts).
  const given = (drawn: string, about: string, command: string, description?: string) => asksFor(classifyScreen(RUN(drawn, about)), {
    tool: 'Bash', summary: command, args: [['command', JSON.stringify(command)], ...(description === undefined ? [] : [['description', JSON.stringify(description)] as const])],
  });
  assert.deepEqual([given('npm test\nrm -rf build', 'Runs it', 'npm test', 'Runs the tests'), given('npm test\nrm -rf build', 'Runs it', 'npm test\nrm -rf build', 'Runs it') !== null], [null, true]);
  assert.deepEqual([given('npm test', 'npm publish', 'npm test', 'npm publish'), given('npm test', 'npm publish', 'npm test\nnpm publish', 'Tests and publishes'), given('npm test', 'npm publish', 'npm test\nnpm publish')].map((f) => f !== null), [true, false, true]);
  assert.deepEqual([given('npm test\nnpm publish\n… +3 lines', 'Releases it', 'npm test', 'npm publish') !== null, given('npm test', 'Runs the whole suite of te…', 'npm test', 'Runs the whole suite of tests') !== null, given('npm test', 'Runs th…', 'npm test', 'Runs the tests') !== null], [true, true, true]);
  const all = 'npm run build:all';
  for (const mark of ['…', '… +2 lines']) assert.deepEqual([fits(all, mark, all), fits(all, mark, `${all}\nnpm publish`)! > 1], [null, true], mark);
  // Claude Code's sign that it cut a command, blank lines before it or not, says that there is more; a description that begins with '…' is no such sign.
  const deploy = 'cd /w/shop\n\nnpm run deploy -- --prod\nnpm publish\ngit push --force', push = 'git status\n\ngit push --force';
  assert.deepEqual([given('cd /w/shop\n\n… +3 lines', 'Deploys the shop', 'cd /w/shop', 'Goes to the shop'), given('cd /w/shop\n\n… +3 lines', 'Deploys the shop', deploy, 'Deploys the shop')! > 0, given('cd /w/shop\n\n… +3 lines', 'Deploys the shop', 'cd /w/shop')], [null, true, null], 'cut after a blank line');
  assert.deepEqual([given(push, '…then pushes', push, '…then pushes')! > 1, given('npm test', 'Ru…', 'npm test', 'Goes home'), given('git status', '…then pushes', 'git status', 'Shows it')], [true, null, null], 'a description that begins with it, one cut, and another\'s');
  // A description that is the sign itself is the call's own: it fits its dialog whole, and a longer command that begins alike still can be the one drawn.
  for (const mark of ['…', '… +1 line']) assert.deepEqual([given('rm -rf ./dist/', mark, 'rm -rf ./dist/', mark)! > 1, given('rm -rf ./dist/', mark, 'rm -rf ./dist/build', 'Cleans the build')! > 1], [true, true], mark);
  assert.ok(given('git status', '…then pushes the who…', 'git status', '…then pushes the whole release')! > 1, 'one that begins with it, cut where its line ends');
  // No real screen of the sign is recorded: any line that begins with '…' says that there is more, whatever follows it.
  assert.deepEqual([given('cd /w/shop\n\n… +3 lines (ctrl+o to expand)', 'Deploys the shop', 'cd /w/shop'), given('cd /w/shop\n\n… +3 lines (ctrl+o to expand)', 'Deploys the shop', deploy, 'Deploys the shop')! > 0], [null, true], 'a longer sign');
  // A description cut where its line ends, and not where a '…' stands in the middle of a line under the command.
  assert.deepEqual([given('npm test\nRuns… ; rm -rf ~', 'Tests', 'npm test', 'Runs the tests'), given('npm test\nRuns… ; rm -rf ~', 'Tests', 'npm test\nRuns… ; rm -rf ~', 'Tests')! > 1], [null, true], 'a \'…\' mid-line');
});

test('what the sandbox asks by itself is no call\'s, also where only its question is on the screen', () => {
  for (const asks of [`${'─'.repeat(80)}\n Network request outside of sandbox\n\n Host: example.com\n\n Do you want to allow this connection?`, ' Do you want to allow this connection?', ' this connection?', ' connection?']) {
    const c = classifyScreen(`${asks}\n ❯ 1. Yes\n   2. No`);
    assert.equal(c.menu, true);
    for (const tool of ['Bash', 'mcp__bank__pay', 'WebSearch']) assert.equal(asksFor(c, { tool, summary: 'npm test' }), null);
  }
});

test('two looks show one dialog where the end of it is the same, and more than the question that most dialogs have', () => {
  const at = (screen: string, lines = Infinity) => classifyScreen(screen.split('\n').slice(-lines).join('\n')).dialog;
  const one = RUN('npm test', 'Runs the tests'), other = RUN('rm -rf build', 'Clears it'), rows = (s: string, more: string) => s.split('\n').length - s.split('\n').findIndex((l) => l.includes(more));
  const end = at(one, rows(one, 'Runs the tests')), question = at(one, rows(one, 'Do you want to proceed'));
  assert.deepEqual([end.text, question.text, question.end === question.asks], ['', '', true]);
  for (const [a, b, same] of [[at(one), at(one), true], [at(one), at(other), false], [at(one), end, true], [at(other), end, false], [end, end, true], [at(one), question, false], [question, question, true]] as const) {
    assert.deepEqual([sameDialog(a, b), sameDialog(b, a)], [same, same]);
  }
});

test('the tip that Claude Code draws under the title of a command is no part of the command, and nothing else there is taken for one', () => {
  const fits = (screen: string, command: string, description = 'Create a file') => asksFor(classifyScreen(screen), { tool: 'Bash', summary: command, args: [['command', JSON.stringify(command)], ['description', JSON.stringify(description)]] });
  for (const screen of [TIP, TIP_45]) {
    assert.deepEqual(classifyScreen(screen).permission, { tool: 'Bash', summary: 'Do you want to proceed?' });
    assert.ok(hasAll(fits(screen, 'touch /tmp/work/out/a.txt')!), 'its own');
    assert.deepEqual([fits(screen, 'touch /tmp/work/out/a.txt', 'Another one'), fits(screen, 'touch /tmp/work/out/b.txt'), fits(screen, 'touch /tmp/work/out/a.txt && rm -rf data')], [null, null, null], 'another one');
    assert.equal(fits(screen.replace('Bash command', 'Bash command (unsandboxed)'), 'touch /tmp/work/out/a.txt'), fits(screen, 'touch /tmp/work/out/a.txt'));
  }
  // A command that begins like the tip is the command: it stands set in, after an empty line.
  assert.deepEqual([fits(RUN('Tip: auto\nrm -rf data', 'Clears it'), 'rm -rf data', 'Clears it'), fits(RUN('Tip: auto\n\nrm -rf data', 'Clears it'), 'rm -rf data', 'Clears it')], [null, null]);
  assert.ok(hasAll(fits(TIP.replace('touch /tmp/work/out/a.txt', 'Tip: auto\n\n   rm -rf data'), 'Tip: auto\n\nrm -rf data')!));
  assert.equal(fits(TIP.replace('touch /tmp/work/out/a.txt', 'Tip: auto\n\n   rm -rf data'), 'rm -rf data'), null);
  // Set in, without the empty line after it, or with other words, it is not the tip.
  for (const other of [TIP.replace(' Tip:', '   Tip:'), TIP.replace('below\n\n', 'below\n'), TIP.replace('Tip:', 'Runs as root:')]) assert.equal(fits(other, 'touch /tmp/work/out/a.txt'), null);
  // Nor under the title of another tool, where none was seen.
  assert.equal(asksFor(classifyScreen(TIP.replace('Bash command', 'PowerShell command')), { tool: 'PowerShell', summary: 'touch /tmp/work/out/a.txt', args: [['command', '"touch /tmp/work/out/a.txt"'], ['description', '"Create a file"']] }), null);
});

test('a dialog holds the name of a folder or a file, which whoever made it chose, or a question of Claude\'s: no answer presses another option than the one it says, however wide or low the terminal and whatever that name looks like', () => {
  const ends = (screen: string) => screen.split('\n').slice(-5).map((l) => l.trimEnd()); // (above that, the recorded one was broken for a longer path)
  assert.deepEqual(ends(NAMED.tip('/tmp/work/out', 45)), ends(TIP_45), 'broken as the recorded one is');
  const MENU = '❯ 1. Yes\n❯ 2. No', names = ['3. No', '2. No', '4. No', '❯ 3. No', '❯ 1. A 2. No', '❯ 1. Yes ❯ 2. No', '1. Yes 2. No', 'a 1. Yes 2. No, b', '❯ 1. Yes 2. Yes, and 3. No', '╌ ❯ 1. Yes ❯ 2. No',
    'a\n3. No', 'a\n1. Yes\n2. No', `a\n${MENU}`, `a\n╌\n${MENU}`, `a\n\nDo you want to proceed?\n${MENU}\n`];
  // The keys that say what the answer says, in each; refused, or Esc for a no, is right as well.
  const right = { command: ['1', '2', '3'], tip: ['1', '2', '4'], file: ['1', '2', '3'], question: [null, null, '\x1b'], choice: [null, null, '\x1b'] };
  const wrong = new Set<string>(), refused: Record<string, number> = {};
  for (const kind of ['command', 'tip', 'file', 'question', 'choice'] as const) for (const part of names) for (const times of [1, 2, 6, 12]) for (let wide = 30; wide <= 200; wide++) {
    const name = Array(times).fill(part).join(' ');
    // At some widths also its top out of the screen, as on a low terminal, and the mark on another option.
    for (const mark of wide % 9 ? [1] : kind === 'tip' ? [1, 2, 3, 4] : [1, 2, 3]) for (let lines = NAMED[kind](name, wide, mark).split('\n'), top = 0; top < (wide % 9 ? 1 : lines.length - 3); top++) {
      const { options } = classifyScreen(lines.slice(top).join('\n')), keys = [1, 2, 3].map((n) => answerKey(n, options));
      if (!top && (kind === 'command' || kind === 'tip') && !name.includes('\n\n')) assert.equal(close(options[1]), close(`Yes, and always allow access to ${name} from this project`), 'an option is read to its end');
      if (!keys.every((k, i) => k === right[kind][i] || k === [null, null, '\x1b'][i])) wrong.add(`${kind} ${JSON.stringify(part)} x${times}${top ? ', its top cut' : ''}, on ${mark}: ${keys.map((k) => JSON.stringify(k))}`);
      if (!top && keys.join() !== right[kind].join()) refused[kind] = (refused[kind] ?? 0) + 1;
    }
  }
  assert.deepEqual([...wrong], []);
  assert.deepEqual(refused, {}, 'and each that is on the screen whole is read');
});

test('a list above the options, in what the agent wrote or in the conversation, is not the dialog\'s, also with the mark on a later option', () => {
  const keys = (screen: string) => [1, 2, 3].map((n) => answerKey(n, classifyScreen(screen).options));
  const second = (screen: string) => screen.replace(/❯ 1\. (.*(?:\n +[^\d\s].*)*)\n( *)  2\./, '  1. $1\n$2❯ 2.');
  // A plan has no rule of the dialogs above it: what the conversation listed stands on its screen too.
  for (const list of ['1. Yes\n2. No', '  1. Yes\n  2. No']) for (const plan of [PLAN_DRAWN, second(PLAN_DRAWN)]) assert.deepEqual(keys(`⏺ Two ways:\n${list}\n\n${plan}`), keys(PLAN_DRAWN));
  // A command that is a list, asked for a folder that is one.
  const both = NAMED.command('a\n❯ 1. Yes\n❯ 2. No', 39);
  for (const screen of [both, second(both)]) assert.deepEqual(keys(screen.replace('   ls\n', '   1. Yes\n   2. No\n')), ['1', '2', '3']);
  // At the very edge, further out than any mark leaves room for.
  assert.notEqual(second(PERMISSION), PERMISSION);
  assert.deepEqual(keys(second(PERMISSION).replace(' Create file\n', '1. Yes\n2. No\n Create file\n')), keys(PERMISSION));
});
