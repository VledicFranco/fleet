// Whose question the open dialog is: which call it names, and how well.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksFor, hasAll, mayAskFor, sameDialog, classifyScreen } from './index.ts';
import { PERMISSION, PLAN, FETCH, QUESTION, QUESTION_45, RUN } from './screens.testkit.ts';

test('whose dialog it is: of another tool never, of its own by the words right under the title, as a whole, the longer where two fit', () => {
  const asks = (screen: string, tool: string, summary: string) => asksFor(classifyScreen(screen), { tool, summary });
  const bash = (screen: string, command: string) => asks(screen, 'Bash', command);
  assert.equal(bash(RUN('npm te\nst'), 'npm test'), 1.5 + 'npmtest'.length, 'wrapped');
  assert.equal(bash(RUN('$ npm test'), 'npm test'), 1.5 + 'npmtest'.length, 'behind a prompt\'s sign');
  assert.ok(bash(RUN('npm test\nrm -rf build'), 'npm test\nrm -rf build')! > bash(RUN('npm test\nrm -rf build'), 'npm test')!);
  assert.equal(bash(RUN('npm test && rm -rf build'), 'npm test'), null, 'only a part of it');
  assert.equal(bash(RUN('git commit -m "Fix it"'), 'git commit -m "$(cat <<\'EOF\'\nFix it\nEOF\n)"'), 1.5 + 'gitcommit-m"Fixit"'.length, 'drawn otherwise than it was given');
  assert.deepEqual([bash(RUN('rm -rf build', 'npm test'), 'npm test'), bash(RUN('rm -rf build'), 'npm run lint')], [null, null], 'a description is no command');
  assert.equal(asks(RUN('tail -f log'), 'Monitor', 'tail -f log'), 1.5 + 'tail-flog'.length, 'another tool that runs a command');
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
  for (const [d, tool, v] of [['Read(src/a.ts)', 'Read', '/w/src/a.ts'], ['Read(src\\a.ts)', 'Read', 'C:\\w\\src\\a.ts'], [`mail - Send (MCP)(body: ${JSON.stringify(body).slice(0, 40)}…)`, 'mcp__mail__send', body]]) { const f = fits(d, tool, v); assert.ok(f > 1 && !hasAll(f), `${d}: ${f}`); }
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

test('the call that explains more of a dialog has it; one with nothing to look for is never known to have all its words there', () => {
  const fits = (drawn: string, tool: string, input: object) => asksFor(classifyScreen(RUN(drawn, 'It does that', 'Tool use')), { tool, summary: JSON.stringify(input), values: Object.values(input).filter((v) => typeof v === 'string') })!;
  const open = 'mcp__web__open', url = 'https://shop.example/checkout/pay?order=12345&method=card', cut = 'web - Open (MCP)(url: "https://shop.example/checkout/…", newTab: true)';
  assert.ok(fits(cut, open, { url, newTab: true }) > fits(cut, open, { newTab: true }));
  assert.ok(fits(cut, open, { url, newTab: true }) > fits(cut, open, { url: 'https://shop.example/checkout', newTab: true }) || fits(cut, open, { url: 'https://shop.example/checkout', newTab: true }) === null, 'what goes on to the cut is no whole');
  assert.deepEqual([hasAll(fits(cut, open, { newTab: true })), hasAll(fits('web - Open (MCP)(path: ".")', open, { path: '.' })), hasAll(fits('web - Open (MCP)(path: "/w")', open, { path: '/w' }))], [false, false, true]);
  const note = 'bank - Pay (MCP)(to: "Ana", note: "For the rent of…")';
  assert.ok(fits(note, 'mcp__bank__pay', { to: 'Ana', note: 'For the rent of the whole year' }) > fits(note, 'mcp__bank__pay', { to: 'Ana' }));
  // The same letters are counted once, however often they are asked for.
  const send = 'mail - Send (MCP)(file: "deploy/login/page")', parts = fits(send, 'mcp__mail__tag', { a: 'deploy', b: 'deploy/login', c: 'login/page', d: 'page' });
  assert.ok(parts > 1 && fits(send, 'mcp__mail__send', { file: 'deploy/login/page' }) > parts);
});

test('of two commands that begin alike the one has it whose lines are drawn, whatever the description says or however it is cut', () => {
  const fits = (command: string, description: string, asked: string) => asksFor(classifyScreen(RUN(command, description)), { tool: 'Bash', summary: asked });
  const commit = 'git commit -m "$(cat <<\'EOF\'\nUpdate the dependencies\nEOF\n)"', drawn = 'git commit -m "Update the dependencies"', many = Array.from({ length: 25 }, (_, i) => `echo line ${i}`).join('\n');
  for (const [one, as, more] of [[commit, drawn, `${commit}\ngit push --force`], [many, many, `${many}\nnpm publish`]] as const) {
    assert.ok(fits(as, 'git commit, npm publish of it', one)! > (fits(as, 'git commit, npm publish of it', more) ?? 0), one.slice(0, 20));
    assert.ok(fits(as, 'npm publish of it', one)! > (fits(as, 'npm publish of it', more) ?? 0), one.slice(0, 20));
  }
  const all = 'npm run build:all';
  for (const mark of ['…', '… +2 lines']) assert.deepEqual([fits(all, mark, all), fits(all, mark, `${all}\nnpm publish`)! > 1], [null, true], mark);
});

test('what the sandbox asks by itself is no call\'s, also where only its question is on the screen', () => {
  for (const top of ['Network request outside of sandbox\n\n Host: example.com\n\n', '']) {
    const c = classifyScreen(`${top ? `${'─'.repeat(80)}\n ${top}` : ''} Do you want to allow this connection?\n ❯ 1. Yes\n   2. No`);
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
