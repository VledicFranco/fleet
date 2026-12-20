// Fixtures are verbatim screen reads from real Claude Code 2.1.341 (docs/spikes/tui-web, 2026-12-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, asksFor, mayAskFor, sameDialog, classifyScreen, parseUsagePanel, buildClaudeArgs, buildClaudeEnv, buildSessionSettings, projectSlug, usageFromStatusline, mergeUsage } from './index.ts';

const TRUST = `────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 /private/tmp/claude-501/s/608948910429/scratchpad/tui-proto/work-a

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source
 project, or work from your team). If not, take a moment to review what's in this folder first.

 ❯ No, exit
   Yes, I trust this folder

 enter to confirm · esc to cancel`;

const LOGIN = ` Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.
 Select login method:
 ❯ 1. Claude account with subscription · Individual, Team, or Enterprise
   2. Anthropic Console account · API usage billing`;

const ONBOARD = ` Let's get started.
 Choose the text style that looks best with your terminal
 ❯ ✔ Auto (match terminal)`;

const IDLE = ` ▐▛███▛█   Claude Code v2.1.341
▝▜██████▀  Haiku 5.5 · Claude Ultra
❯ Reply with one short sentence confirming you can see this. Do not use any tools.
⏺ Yes, I can see this.
✻ Baked for 3s · done 1:41 PM
────────────────────────────────────────────────────────────────────────────────
❯
────────────────────────────────────────────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)`;

const PERMISSION = `⏺ Write(perm-test.txt)
────────────────────────────────────────────────────────────────────────────────
 Create file
 perm-test.txt
 Do you want to create perm-test.txt?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)
   3. No
 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel`;

// Not recorded: the words of these three are the program's own strings (read out of 2.1.353), how they are set is taken from the dialog
// above. Each also as a phone shows it, 45 columns wide.
const PLAN = `${'─'.repeat(80)}
 Ready to code?

 Here is Claude's plan:
${'╌'.repeat(80)}
 1. Ask: Do you want to create the table?
 2. Fill it
${'╌'.repeat(80)}

 Would you like to proceed?

 ❯ 1. Yes, and use auto mode
   2. Yes, manually approve edits
   3. No, keep planning`;
const PLAN_45 = PLAN.replace(/([─╌])\1+/g, (r) => r[0].repeat(45)).replace('like to proceed', 'like\n to proceed').replace('manually approve edits', 'manually approve\n   edits');

const FETCH = `${'─'.repeat(80)}
 Fetch

   https://example.com/prices
   Claude wants to fetch content from example.com

 Do you want to allow Claude to fetch this content?
 ❯ 1. Yes
   2. Yes, and don't ask again for example.com
   3. No, and tell Claude what to do differently (esc)`;
const FETCH_45 = FETCH.replace('─'.repeat(80), '─'.repeat(45)).replace('fetch this content', 'fetch this\n content').replace('what to do', 'what\n   to do');

/** Claude's own question: its words are the call's, but for «Type something else». That a rule sets a last option apart is remembered, not read. */
const QUESTION = `${'─'.repeat(80)}
 ☐ Login

Which way should people log in to the new page?

❯ 1. A password
     Kept by us
  2. A link by mail
  3. Type something else
${'─'.repeat(80)}
  4. Chat about this`;
const QUESTION_45 = QUESTION.replaceAll('─'.repeat(80), '─'.repeat(45)).replace('log in to', 'log in\nto');
const MENUS = { PERMISSION, PLAN, PLAN_45, FETCH, FETCH_45, QUESTION, QUESTION_45 };

const USAGE = `  Settings  Status   Config   Usage   Stats
  Current week (all models)
  ████████████                                       24% used
  Resets Dec 16 at 10pm (Etc/UTC)
  Current week (Fable)
                                                     0% used
  Resets Dec 16 at 10pm (Etc/UTC)
  Usage credits
  You're out of usage credits · /usage-credits to buy more
  ←/→ to switch · esc to close`;

test('gates', () => {
  assert.equal(classifyScreen(TRUST).gate, 'trust');
  assert.equal(classifyScreen(LOGIN).gate, 'login');
  assert.equal(classifyScreen(ONBOARD).gate, 'onboarding');
  assert.equal(classifyScreen(IDLE).gate, null);
});

test('the prompt box, and busy', () => {
  const c = classifyScreen(IDLE);
  assert.deepEqual([c.box, c.menu, c.busy], [true, false, false]);
  assert.equal(classifyScreen(TRUST).box, false);
  assert.equal(classifyScreen('✻ Crunching… (esc to interrupt)').busy, true);
});

test('permission dialog', () => {
  assert.deepEqual(classifyScreen(PERMISSION).permission, { tool: 'Write', summary: 'Do you want to create perm-test.txt?' });
  for (const s of [PLAN, PLAN_45]) assert.deepEqual(classifyScreen(s).permission, { tool: 'ExitPlanMode', summary: 'Would you like to proceed?' });
  for (const s of [FETCH, FETCH_45]) assert.deepEqual(classifyScreen(s).permission, { tool: 'WebFetch', summary: 'Do you want to allow Claude to fetch this content?' });
  for (const s of [QUESTION, QUESTION_45]) assert.equal(classifyScreen(s).permission, null, 'a choice between ways is no yes or no');
});

test('a menu is open, and no prompt box is drawn, whatever it asks, however wide it is and whichever option is marked', () => {
  for (const [name, s] of Object.entries(MENUS)) {
    for (const n of [1, 2, 3]) {
      const c = classifyScreen(s.replace('❯ 1.', '  1.').replace(`  ${n}. `, `❯ ${n}. `));
      assert.deepEqual([c.menu, c.box, c.gate], [true, false, null], `${name}, ${n} marked`);
      assert.deepEqual(c.permission, classifyScreen(s).permission, `${name}, ${n} marked`);
    }
  }
  assert.equal(classifyScreen(QUESTION.replace('❯ 1.', '  1.').replace('  4.', '❯ 4.')).menu, true, 'the one under the rule');
  const bare = classifyScreen(QUESTION.slice(QUESTION.indexOf('❯')).replace('❯', `${'─'.repeat(80)}\n❯`));
  assert.deepEqual([bare.menu, bare.box], [true, false], 'between two rules, as a prompt box is');
  // A box that a later Claude Code draws otherwise is not recognised; a prompt that was a list is still no menu then.
  const list = classifyScreen('❯ 1. fix the build\n  2. ship it\n⏺ Both are done.\n✻ Baked for 3s\n\n> ');
  assert.deepEqual([list.menu, list.box], [false, false]);
});

test('what a dialog asks is the paragraph above its options, never a sentence of the conversation or of the command that reads like it', () => {
  const rm = ` Bash command\n\n   echo "Do you want to run it?" && rm -rf build\n   Clean up\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;
  // Only a title right under the dialog's upper rule says that it is a command's: without one nothing does.
  for (const [above, tool] of [['', 'tool'], [`${'─'.repeat(80)}\n`, 'Bash']]) {
    assert.deepEqual(classifyScreen(`⏺ The report is written. Do you want to create the summary too?\n\n${above}${rm}`).permission, { tool, summary: 'Do you want to proceed?' });
  }
  assert.equal(classifyScreen('⏺ Do you want to create the summary too?\n\n Choose one\n\n ❯ 1. Yes\n   2. No').permission, null);
});

/** The screen between turns, with `said` as Claude's last answer and `typed` in the prompt box. */
const between = (said: string, typed = '') => {
  const rule = '─'.repeat(80), two = (s: string) => s.split('\n').join('\n  ');
  return `❯ go on\n⏺ ${two(said)}\n✻ Baked for 3s · done 1:41 PM\n${rule}\n❯ ${two(typed)}\n${rule}\n  ? for shortcuts`;
};

test('a gate or a dialog that somebody quotes is none: not in an answer, not in the prompt box, however long what is typed there is', () => {
  for (const words of ['The plan is ready. Let\'s get started.', 'Let\'s get started. Build the login page.', 'Quick safety check before I run it', 'It asks: Yes, I trust this folder', 'Select login method: the first', TRUST, LOGIN, ONBOARD, USAGE, ...Object.values(MENUS)]) {
    for (const s of [between(words), between('Done.', words), between('Done.', `${words}\n\nand five\nmore\nlines\nafter\nthat`)]) {
      const c = classifyScreen(s);
      assert.deepEqual([c.gate, c.permission, c.menu, c.usagePanel, c.box], [null, null, false, false, true], s);
    }
  }
});

test('a real dialog under a conversation that quotes a gate, a dialog or a whole screen is still the one that is read', () => {
  for (const quoted of [TRUST, ONBOARD, between('Done.'), between(TRUST)]) {
    const c = classifyScreen(`⏺ ${quoted}\n\n${PERMISSION}`);
    assert.deepEqual([c.gate, c.permission?.summary, c.box], [null, 'Do you want to create perm-test.txt?', false], quoted);
    for (const [name, s] of Object.entries(MENUS)) {
      const m = classifyScreen(`⏺ ${quoted}\n\n${s}`);
      assert.deepEqual([m.menu, m.box, m.permission], [true, false, classifyScreen(s).permission], `${name} under ${quoted}`);
    }
  }
  // /login, in a session under way: its screen stands where the prompt box was.
  assert.equal(classifyScreen(`❯ /login\n${LOGIN}`).gate, 'login');
});

test('a prompt box is drawn also with the session\'s name in its upper rule, and where what is typed is taller than the screen', () => {
  const rule = '─'.repeat(45), foot = `${rule}\n  ⏵⏵ auto mode on (shift+tab to cycle)`, draft = Array(9).fill('  and then do this part of it too').join('\n');
  for (const name of ['fix-login', 'fleet-mission-control-review-node', 'x'.repeat(40)]) {
    assert.equal(classifyScreen(`⏺ Done.\n${'─'.repeat(41 - name.length)} ${name} ──\n❯ go on\n${foot}`).box, true, name);
  }
  for (const top of ['❯ please do this\n', '', '\n']) assert.equal(classifyScreen(`${top}${draft}\n${foot}`).box, true, JSON.stringify(top));
  // No box: a dialog whose options are below the screen's end, or whose mark is above its top.
  for (const s of [`${draft}\n${rule}\n Bash command\n\n   npm test`, `     Kept by us\n  2. A link by mail\n  3. Type something else\n${rule}\n  4. Chat about this`, `\n\n${foot}`, `⏺ Done.\n${draft}\n${foot}`]) assert.equal(classifyScreen(s).box, false, s);
});

test('a prompt box that the conversation quotes is none above a dialog or a picker, numbered or not', () => {
  const rule = '─'.repeat(80), set = (s: string) => s.replace(/^(?=.)/gm, '  ');
  for (const quoted of [between('Done.'), set(between('Done.')), `${rule}\n❯ \n${rule}`]) {
    for (const open of [`${rule}\n Allow x to act?\n\n ❯ Yes\n   No`, `${rule}\n Resume session\n\n ❯ Yesterday's work\n   The day before`, ' Resume session\n\n ❯ Yesterday\'s work', `${rule}\n One moment`]) {
      const c = classifyScreen(`⏺ It looks like this:\n\n${quoted}\n\n${open}`);
      assert.deepEqual([c.box, c.menu], [false, false], `${open} under ${quoted}`);
    }
  }
});

test('it works only where its spinner or the line under the box says so, never because the conversation has the words', () => {
  const rule = '─'.repeat(45), box = `${rule}\n❯ \n${rule}\n`, foot = '  ? for shortcuts';
  for (const [above, below, busy] of [
    ['✻ Crunching… (3s · esc to interrupt)\n\n', foot, true], ['✻ Crunching… (3s · ↑ 2k tokens · esc to\n  interrupt)\n  ⎿  Tip: use /memory\n\n', foot, true], ['✻ Crunching… (esc to interrupt)\n❯ and then this\n', foot, true],
    ['✻ Crunching…\n', '  ⏵⏵ auto mode on · esc to interrupt', true],
    ['❯ say esc to interrupt\n⏺ Echo: say esc to interrupt\n', foot, false], ['⏺ The spinner:\n\n  ✻ Crunching… (esc to interrupt)\n', foot, false],
    ['✻ Crunching… (esc to interrupt)\n⏺ That is what it says.\n', foot, false], ['✻ Baked for 3s\n❯ say esc to interrupt\n', foot, false], ['✻ Baked for 3s\n\n  esc to interrupt\n', foot, false],
  ] as const) assert.equal(classifyScreen(above + box + below).busy, busy, above + below);
  assert.equal(classifyScreen(`✻ Baked for 3s\n${rule}\n❯ what does esc to interrupt do?\n${rule}\n${foot}`).busy, false, 'typed');
});

test('a menu is read with its options and with what tells its question from another one', () => {
  const c = classifyScreen(`⏺ Write(notes.md)\n${PERMISSION}`);
  assert.deepEqual(c.options.map((o) => o.slice(0, 5)), ['Yes', 'Yes, ', 'No']);
  assert.deepEqual(classifyScreen(PLAN_45).options, ['Yes, and use auto mode', 'Yes, manually approve edits', 'No, keep planning']);
  assert.deepEqual(classifyScreen(QUESTION).options, ['A password Kept by us', 'A link by mail', 'Type something else', 'Chat about this']);
  assert.deepEqual([classifyScreen(PLAN).dialog.own, classifyScreen(FETCH).dialog.own.slice(0, 2)], [['', "Here is Claude's plan:"], ['', 'https://example.com/prices']], 'what is framed is somebody\'s');
  for (const [wide, narrow] of [[PLAN, PLAN_45], [FETCH, FETCH_45], [QUESTION, QUESTION_45]]) assert.equal(classifyScreen(wide).dialog.text, classifyScreen(narrow).dialog.text);
  assert.deepEqual(classifyScreen(PERMISSION.split('\n').slice(4).join('\n')).dialog, { text: '', end: 'Doyouwanttocreateperm-test.txt?', asks: 'Doyouwanttocreateperm-test.txt?', tool: 'Write', own: [], said: [], file: 'perm-test.txt' }, 'its top is off the screen: only what it asks is its own');
  assert.equal(classifyScreen(PERMISSION.replace('create perm-test.txt?', 'make this edit to perm-\n test.txt?')).dialog.file, 'perm- test.txt');
  assert.deepEqual([classifyScreen(IDLE).options, classifyScreen(IDLE).dialog], [[], { text: '', end: '', asks: '', tool: null, own: [], said: [], file: '' }]);
  // Whose it is says its question, else its title, so that one of the two can be reworded.
  const reworded = (s: string) => classifyScreen(s.replace(/ (?:Do|Would) you [^?]*\?/g, ' Is that fine?'));
  assert.deepEqual([PERMISSION, PLAN, FETCH, RUN('ls')].map((s) => [reworded(s).dialog.tool, reworded(s).permission]), [['Write', null], ['ExitPlanMode', null], ['WebFetch', null], ['Bash', null]]);
  assert.deepEqual(classifyScreen(RUN('ls').replace('Bash command', 'Use it')).dialog.tool, null);
});

/** A dialog for a command, 80 columns wide. Not recorded, and its title is not in the program's strings as a whole: the real one may be drawn another way. */
const RUN = (command: string, description = 'Runs it', title = 'Bash command') => `${'─'.repeat(80)}\n ${title}\n\n   ${command.replaceAll('\n', '\n   ')}\n   ${description}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;

test('whose dialog it is: of another tool never, of its own by the words right under the title, as a whole, the longer where two fit', () => {
  const asks = (screen: string, tool: string, summary: string) => asksFor(classifyScreen(screen), { tool, summary });
  const bash = (screen: string, command: string) => asks(screen, 'Bash', command);
  assert.equal(bash(RUN('npm te\nst'), 'npm test'), 1 + 'npmtest'.length, 'wrapped');
  assert.equal(bash(RUN('$ npm test'), 'npm test'), 1 + 'npmtest'.length, 'behind a prompt\'s sign');
  assert.ok(bash(RUN('npm test\nrm -rf build'), 'npm test\nrm -rf build')! > bash(RUN('npm test\nrm -rf build'), 'npm test')!);
  assert.equal(bash(RUN('npm test && rm -rf build'), 'npm test'), null, 'only a part of it');
  assert.equal(bash(RUN('git commit -m "Fix it"'), 'git commit -m "$(cat <<\'EOF\'\nFix it\nEOF\n)"'), 1 + 'gitcommit-m"Fixit"'.length, 'drawn otherwise than it was given');
  assert.deepEqual([bash(RUN('rm -rf build', 'npm test'), 'npm test'), bash(RUN('rm -rf build'), 'npm run lint')], [null, null], 'a description is no command');
  assert.equal(asks(RUN('tail -f log'), 'Monitor', 'tail -f log'), 1 + 'tail-flog'.length, 'another tool that runs a command');
  // What a command prints between rules of its own is no title.
  assert.equal(bash(RUN(`rm -rf / #\n${'─'.repeat(40)}\nBash command\n\nnpm test`), 'npm test'), null);
  for (const [screen, tool, summary] of [[PLAN, 'ExitPlanMode', '{"plan":"…"}'], [FETCH, 'WebFetch', 'https://example.com/prices'], [PERMISSION, 'Write', '/w/perm-test.txt'], [PERMISSION, 'Edit', 'C:\\w\\perm-test.txt']]) {
    assert.ok(asks(screen, tool, summary)! > 0, tool);
    for (const other of ['Bash', 'mcp__bank__pay', tool === 'ExitPlanMode' ? 'WebFetch' : 'ExitPlanMode']) assert.equal(asks(screen, other, '2. Fill it perm-test.txt'), null, other);
  }
  const edit = (own: string) => `${'─'.repeat(80)}\n Edit file\n ${own}\n${'╌'.repeat(80)}\n 1 npm test\n${'╌'.repeat(80)}\n Do you want to make this edit to index.ts?\n ❯ 1. Yes\n   2. No`;
  assert.ok(asks(edit('b\\index.ts'), 'Edit', 'C:\\w\\b\\index.ts')! > asks(edit('b\\index.ts'), 'Edit', '/w/a/index.ts')!, 'as much of the path as is shown');
  assert.deepEqual([asks(edit('index.ts'), 'Edit', '/w/notes.md'), bash(edit('index.ts'), 'sed -i s/a/b/ src/index.ts'), bash(edit('index.ts'), 'npm test')], [null, 0, null], 'an edit that a command makes is shown as one');
  // Under a title that Fleet does not know a command's own words must stand; with the title off the screen nothing can tell.
  const titled = RUN('npm test', 'Runs it', 'A new title'), sandbox = RUN('Host: example.com', '', 'Network request outside of sandbox').replace('proceed', 'allow this connection');
  assert.deepEqual([bash(titled, 'npm test'), bash(titled, 'npm run lint')], [1 + 'npmtest'.length, null]);
  for (const [tool, summary] of [['Bash', 'curl example.com'], ['PowerShell', 'npm test'], ['Write', '/w/a.md'], ['Edit', '/w/a.md'], ['WebFetch', 'https://example.com'], ['ExitPlanMode', '{"plan":"x"}'], ['WebSearch', '{"query":"x"}'], ['mcp__bank__pay', '{"to":"Ana"}']]) {
    assert.deepEqual([asks(sandbox, tool, summary), asks(sandbox.slice(sandbox.indexOf(' Do you')), tool, summary)], [null, 0], tool);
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
  const get = 'mcp__bank__get', order = [fits(drawn, pay, 'Ana', '90'), fits(drawn, pay, 'Ana'), 1, fits(drawn, get, 'Ana', '90'), fits(drawn, get, 'Ana', 'Rent'), 0];
  assert.deepEqual([order, new Set(order).size], [[...order].sort((a, b) => b - a), 6]);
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

test('an answer is the key of the option that says it, not of its place: a yes to this alone, a yes to more, a no', () => {
  const keys = (...options: string[]) => [1, 2, 3, 4].map((choice) => answerKey(choice, options));
  assert.deepEqual(keys('Yes', 'Yes, and don\'t ask again for: npm test', 'No'), ['1', '2', '3', null]);
  assert.deepEqual(keys('Yes', 'Yes, and don’t ask again for example.com', 'No, and tell Claude what to do differently (esc)').slice(0, 3), ['1', '2', '3']);
  assert.deepEqual(keys(...classifyScreen(PERMISSION).options).slice(0, 3), ['1', '2', '3']);
  assert.deepEqual(keys(...classifyScreen(PLAN_45).options).slice(0, 3), ['2', '1', '3']);
  assert.deepEqual(keys('Yes, clear context (41% used) and auto-accept edits', 'Yes, auto-accept edits', 'Yes, manually approve edits', 'No, keep planning').slice(0, 3), ['3', '2', '4']);
  assert.deepEqual(keys('Yes, allow all edits during this session', 'No').slice(0, 3), [null, '1', '2']);
  assert.deepEqual(keys('Yes, enter plan mode', 'No, start now').slice(0, 3), ['1', null, '2']);
  assert.deepEqual(keys(...classifyScreen(QUESTION).options).slice(0, 3), [null, null, '\x1b']);
  assert.deepEqual(keys().slice(0, 3), [null, null, '\x1b']);
  // A narrow screen breaks an option anywhere. What follows the last one is no part of it.
  const menu = (...lines: string[]) => classifyScreen([`${'─'.repeat(30)}\n Do you want to create a.md?`, ...lines, ' esc to cancel · allow all edits'].join('\n')).options;
  const narrow = menu(' ❯ 1. Yes', '   2. Yes, and switch to', '      accept edits (auto-', '      approve file edits)', '   3. No');
  assert.deepEqual([narrow, keys(...narrow).slice(0, 3)], [['Yes', 'Yes, and switch to accept edits (auto- approve file edits)', 'No'], ['1', '2', '3']]);
  assert.deepEqual(keys(...menu(' ❯ 1. Yes, and use auto', '      mode', '   2. Yes, manually', '      approve edits', '   3. No, keep', '      planning')).slice(0, 3), ['2', '1', '3']);
  assert.deepEqual(menu(' ❯ 1. Yes', '   2. No', '', '      Tip: allow it once'), ['Yes', 'No']);
});

test('a gate is found on a phone too, where its lines wrap and only its top or its end fits', () => {
  const top = TRUST.split('\n').slice(0, 6).join('\n'), bottom = TRUST.split('\n').slice(-5).join('\n');
  for (const s of [top, bottom, ' Do you trust the files in this folder?\n\n ❯ 1. Yes, proceed\n   2. No, exit']) assert.equal(classifyScreen(s).gate, 'trust', s);
  assert.equal(classifyScreen(' Let\'s get started.\n\n Choose the text style that looks best\n with your terminal').gate, 'onboarding');
});

test('the words of a gate without its screen are none either, before there is a prompt box', () => {
  for (const s of ['Let\'s get started.', 'Quick safety check', '❯ Yes, I trust this folder']) assert.equal(classifyScreen(s).gate, null, s);
});

test('usage panel parse; "out of usage credits" is not a limit', () => {
  const c = classifyScreen(USAGE);
  assert.equal(c.usagePanel, true);
  assert.equal(c.limit, null);
  assert.deepEqual(parseUsagePanel(USAGE), { sessionPct: null, sessionResetsText: null, weekPct: 24, weekResetsText: 'Dec 16 at 10pm (Etc/UTC)' });
});

test('limit notice', () => {
  for (const said of ['You\'ve hit your weekly limit · resets Dec 16 at 10pm', 'You\'ve hit your Opus 5.5 weekly limit', 'Opus weekly limit reached ∙ resets Oct 10 at 2pm', 'Claude usage limit reached.']) {
    assert.equal(classifyScreen(`❯ hi\n  ⎿ \u00a0${said}`).limit, said, 'with the no-break space Claude Code draws');
  }
  assert.equal(classifyScreen(`❯ hi\n  ⎿ You've hit your weekly limit · resets Dec 16 at 10pm`).limit, "You've hit your weekly limit · resets Dec 16 at 10pm");
  for (const quoted of ['● Ana wrote: weekly limit reached, the bank waits', '❯ usage limit reached?', '  3: "You\'ve hit your daily limit"', '  they say there, in short, is\n  weekly limit reached, so it waits']) assert.equal(classifyScreen(quoted).limit, null, quoted);
});

test('args/env/settings', () => {
  assert.deepEqual(buildClaudeArgs({ sessionId: 'x', resume: true, name: 'w', settingsFile: '/s.json', model: 'haiku' }), ['--resume', 'x', '-n', 'w', '--settings', '/s.json', '--model', 'haiku']);
  const env = buildClaudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDECODE: '1' }, '/acct');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/acct');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  const s = buildSessionSettings({ hookUrl: 'http://127.0.0.1:1/hook/a', statuslineUrl: 'http://127.0.0.1:1/statusline/a', secret: 'z', nodeBin: '/usr/bin/node' }) as { hooks: Record<string, Array<{ hooks: Array<{ type: string }> }>> };
  for (const ev of ['Stop', 'PostToolUse', 'PostToolUseFailure']) assert.equal(s.hooks[ev][0].hooks[0].type, 'http', ev);
  assert.equal(s.hooks.SessionStart[0].hooks[0].type, 'command');
});

test('project slug matches Claude Code', () => {
  assert.equal(projectSlug('/private/tmp/claude-501/s/608948910429/scratchpad/tui-proto/work-a'), '-private-tmp-claude-501-s-608948910429-scratchpad-tui-proto-work-a');
});

test('usage from statusline + merge', () => {
  const u = usageFromStatusline({ rate_limits: { seven_day: { used_percentage: 15, resets_at: 1797480000 } } })!;
  assert.equal(u.weekPct, 15);
  assert.equal(u.sessionPct, undefined);
  const m = mergeUsage({ observedAt: 'a', source: 'probe', sessionPct: 3, weekPct: 10 }, u);
  assert.equal(m.sessionPct, 3);
  assert.equal(m.weekPct, 15);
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

test('two looks show one dialog where the end of it is the same, and more than the question that most dialogs have', () => {
  const at = (screen: string, lines = Infinity) => classifyScreen(screen.split('\n').slice(-lines).join('\n')).dialog;
  const one = RUN('npm test', 'Runs the tests'), other = RUN('rm -rf build', 'Clears it'), rows = (s: string, more: string) => s.split('\n').length - s.split('\n').findIndex((l) => l.includes(more));
  const end = at(one, rows(one, 'Runs the tests')), question = at(one, rows(one, 'Do you want to proceed'));
  assert.deepEqual([end.text, question.text, question.end === question.asks], ['', '', true]);
  for (const [a, b, same] of [[at(one), at(one), true], [at(one), at(other), false], [at(one), end, true], [at(other), end, false], [end, end, true], [at(one), question, false], [question, question, true]] as const) {
    assert.deepEqual([sameDialog(a, b), sameDialog(b, a)], [same, same]);
  }
});
