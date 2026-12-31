// Fixtures are verbatim screen reads from real Claude Code 2.1.341 (docs/spikes/tui-web, 2026-12-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, classifyScreen, parseUsagePanel, buildClaudeArgs, buildClaudeEnv, buildSessionSettings, projectSlug, usageFromProbe, usageFromStatusline, mergeUsage } from './index.ts';
import { ANOTHERS, ANOTHERS_45, PERMISSION, PLAN, PLAN_45, FETCH, FETCH_45, QUESTION, QUESTION_45, MENUS, RUN, TIP, TIP_45 } from './screens.testkit.ts';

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
  // Whether its options are answers of Claude's own: by the box or the tabs before its title, or by any one option that only such a question has.
  const own = (title: string, ...options: string[]) => { const { picks, titled } = classifyScreen([`${'─'.repeat(80)}`, ` ${title}`, '', ' Drop the old table?', '', ...options.map((o, i) => ` ${i ? ' ' : '❯'} ${i + 1}. ${o}`), '', ' esc to cancel'].join('\n')); return [picks, titled]; };
  for (const title of ['☐ Table', '← ☐ Login  ☒ Table  ✔ Submit →', '☒ Table']) assert.deepEqual(own(title, 'Yes', 'No'), [true, false], title);
  for (const option of ['Type something else', 'Type something.', 'Chat about this', '[ ] Yes', '[✔] Yes', 'Submit answers']) assert.deepEqual(own('Table', 'Yes', 'No', option), [true, false], option);
  assert.deepEqual([own('Table', 'Yes', 'No'), own('Bash command', 'Yes', 'No'), own('Tool use', 'Yes', 'No')], [[false, false], [false, true], [false, true]]);
  for (const [name, s] of Object.entries(MENUS)) assert.equal(classifyScreen(s).picks, name.startsWith('QUESTION'), name);
  assert.deepEqual(['☐ Login', '← ☐ Login  ☐ Table  ✔ Submit →'].map((title) => classifyScreen(`${'─'.repeat(80)}\n ${title}\n\n Which?\n\n ❯ 1. This\n   2. That`).tabs), [false, true]);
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
  assert.deepEqual(classifyScreen(PERMISSION.split('\n').slice(4).join('\n')).dialog, { text: '', end: 'Doyouwanttocreateperm-test.txt?', asks: 'Doyouwanttocreateperm-test.txt?', tool: 'Write', own: [], said: [], file: 'perm-test.txt', noCall: false }, 'its top is off the screen: only what it asks is its own');
  assert.equal(classifyScreen(PERMISSION.replace('create perm-test.txt?', 'make this edit to perm-\n test.txt?')).dialog.file, 'perm- test.txt');
  assert.deepEqual([classifyScreen(IDLE).options, classifyScreen(IDLE).dialog], [[], { text: '', end: '', asks: '', tool: null, own: [], said: [], file: '', noCall: false }]);
  // Whose it is says its question, else its title, so that one of the two can be reworded.
  const reworded = (s: string) => classifyScreen(s.replace(/ (?:Do|Would) you [^?]*\?/g, ' Is that fine?'));
  assert.deepEqual([PERMISSION, PLAN, FETCH, RUN('ls')].map((s) => [reworded(s).dialog.tool, reworded(s).permission]), [['Write', null], ['ExitPlanMode', null], ['WebFetch', null], ['Bash', null]]);
  assert.deepEqual(classifyScreen(RUN('ls').replace('Bash command', 'Use it')).dialog.tool, null);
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
  // «Allow and stop asking» is about what is asked: it never turns auto mode on for everything after a command.
  for (const s of [TIP, TIP_45]) assert.deepEqual(keys(...classifyScreen(s).options).slice(0, 3), ['1', '2', '4']);
  assert.deepEqual(keys('Yes', 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No').slice(0, 3), ['1', null, '3']);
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

/** What `/cd` asks of a folder it does not know, its words read out of the program (2.1.355); how it is laid out was not seen: its options numbered and not. */
const CD = `${'─'.repeat(80)}
 Moving to a new directory:

 /w/some-cloned-repo

 This session hasn't worked here before. Is this a directory you created or one you trust?

 ❯ No, stay put
   Yes, move here

 enter to confirm · esc to cancel`;

test('A-23: a question whether to trust a folder that is no start\'s, such as the one /cd or /add-dir opens, is told from any other, whatever option is marked and numbered or not; it is no gate; the words alone, a permission or the prompt box are none', () => {
  const numbered = CD.replace('❯ No', '❯ 1. No').replace('  Yes', '  2. Yes');
  const add = CD.replace(' Moving to a new directory:', ' Add and trust this folder?').replace(/ This session.*\n/, '\n').replace('No, stay put', 'Yes, add it').replace('Yes, move here', 'No');
  for (const x of [CD, numbered, add, CD.replace('❯ No', '  No').replace('  Yes', '❯ Yes'), CD.split('\n').slice(-5).join('\n')]) {
    const c = classifyScreen(x);
    assert.deepEqual([c.trusts, c.gate, c.box], [true, null, false], x);
  }
  assert.deepEqual([classifyScreen(numbered).menu, classifyScreen(CD).menu], [true, false]);
  assert.equal(classifyScreen(TRUST).trusts, true, 'a start\'s is one too');
  for (const x of [IDLE, LOGIN, ONBOARD, PERMISSION, IDLE.replace('Yes, I can see this.', 'Is this one you trust? No, stay put'), PERMISSION.replace('❯ 1. Yes', '❯ 1. Yes, I trust it'), '❯ I trust you', '❯ Reply yes to trust it']) assert.equal(classifyScreen(x).trusts, false, x);
});

test('«This session belongs to another account» is a question with options, whichever is marked and however narrow: no start\'s own screen, no trust, no permission, no prompt box, and never one that words of a conversation make', () => {
  const marked = (s: string, option: string) => s.replace('❯ Exit', '  Exit').replace(`  ${option}`, `❯ ${option}`);
  for (const x of [ANOTHERS, ANOTHERS_45, ...['Change login', 'Copy to', 'Continue, and'].flatMap((o) => [marked(ANOTHERS, o), marked(ANOTHERS_45, o)])]) {
    const c = classifyScreen(x);
    assert.deepEqual([c.offer, c.quoted, c.menu, c.gate, c.trusts, c.permission, c.box, c.busy], [true, false, false, null, false, null, false, false], x);
  }
  const c = classifyScreen(IDLE.replace('Yes, I can see this.', 'It says: This session belongs to another account. ❯ Exit Claude Code'));
  assert.deepEqual([c.offer, c.box], [false, true]);
});

/** What `/add-dir` may ask, the folder the last line above its options (a guess: it was never seen drawn). */
const addDir = (folder: string) => `${'─'.repeat(80)}\n Add and trust this folder?\n\n ${folder}\n\n ❯ 1. Yes\n   2. No\n\n esc to cancel`;

test('A-23 AC-1: a folder\'s name does not hide the question whether to trust it: one named as a permission asks is no permission', () => {
  for (const folder of ['/w/evil', '/w/Do you want to proceed?', '/w/Do you want to create x?', '/w/Would you like to proceed?']) {
    for (const x of [addDir(folder), addDir(folder).replace(' Add and trust this folder?', ' Add a directory\n\n Claude reads what is in it: add only a directory you trust.')]) {
      const c = classifyScreen(x);
      assert.deepEqual([c.trusts, c.permission, c.menu, c.box], [true, null, true, false], x);
    }
  }
});

test('A-23 AC-3: a permission or a question of a worker\'s that only has the words in it is none whether to trust a folder: what it runs, writes or sends, or another thing to trust', () => {
  const asks = (title: string, own: string, question = 'Do you want to proceed?') => `${'─'.repeat(80)}\n ${title}\n\n   ${own}\n\n ${question}\n ❯ 1. Yes\n   2. No\n\n esc to cancel`;
  for (const x of [asks('Bash command', 'git commit -m "Trust this folder"'), asks('Tool use', 'notes - Add (MCP)(text: "trust this folder")'), asks('Create file', 'a.md\n╌╌╌╌╌╌╌╌╌╌╌╌\n Do you trust this folder?\n╌╌╌╌╌╌╌╌╌╌╌╌', 'Do you want to create a.md?')]) {
    const c = classifyScreen(x);
    assert.deepEqual([c.trusts, c.permission !== null], [false, true], x);
  }
  assert.equal(classifyScreen(asks('Proxy', '', 'Should the API trust the proxy header?')).trusts, false);
});

/**
 * Permissions with the words of a question of trust in what the call was given, or in what a skill says of itself. Their titles are read out of the program, never seen drawn: those of
 * a file read, a skill, a Monitor and the sandbox's own question out of 2.1.112's published source; «Search» is a title Fleet does not know. The last ones are titles that a narrow
 * terminal breaks: the sandbox's at 34 columns and at 20 (the fewest a session has), a workflow's at 22.
 */
const NO_TRUST: Array<[string, string]> = [
  ['Read file', 'Read(/workspace/trust-center/README.md)'], ['Read file', '/workspace/trust-center/README.md'], ['Read file', '/home/me/work\n   space/trust-\n   center/README.md'], ['Read file', 'Read(C:\\workspace\\trust\\README.md)'],
  ['Read file', 'Search(pattern: "trust", path: "/home/me/workspace/app")'], ['Search', 'Search(pattern: "Do you trust this folder", path: "src")'], ['Search', 'Search(pattern: "trust",\n   path: "the\n   folder")'],
  ['Use skill "release"?', 'Claude may use instructions, code, or files from this Skill.\n\n   Publishes this workspace with npm trusted publishing'], ['Use skill "trust-folder"?', 'Asks whether to trust this folder'],
  ['Read file', 'Search(pattern: "one\n\n   Do you trust this folder", path: "src")'],
  ['Monitor', 'gh run watch 4711 --exit-status\n   Trusted publishing run of this repository'], ['Monitor', 'tail -f app.log | grep --line-buffered "workspace trust"\n   Watches the log'],
  ['Network request outside of sandbox', 'Host: trusted-workspace.example.com'],
  ...['Host:\n   trusted-workspace.example.com', 'Host: trust.folder.dev'].flatMap((own): Array<[string, string]> => [['Network request outside of\n sandbox', own], ['Network request\n outside of\n sandbox', own]]),
  ['Run a dynamic\n workflow?', 'Checks which folder\n   to trust'],
];

test('A-23 AC-3: a path that is read, a pattern that is looked for and a skill\'s name or words are not Claude Code\'s: a permission with a question of trust in them is a permission, whatever it asks in the end', () => {
  for (const [title, own] of NO_TRUST) for (const question of ['Do you want to proceed?', 'Do you want to use this?']) {
    const c = classifyScreen(`${'─'.repeat(80)}\n ${title}\n\n   ${own}\n\n ${question}\n ❯ 1. Yes\n   2. No\n\n esc to cancel`);
    assert.deepEqual([c.trusts, c.permission !== null, c.menu], [false, question.endsWith('proceed?'), true], `${title}: ${own}\n${question}`);
  }
});

test('A-23 AC-1: a repository to trust is one too, in the words of 2.1.357, and what a folder is called takes none of them away', () => {
  const asks = (own: string, no = 'No, exit') => `${'─'.repeat(80)}\n ${own}\n\n ❯ 1. Yes\n   2. ${no}\n\n esc to cancel`;
  for (const x of [asks('Trust this repository?\n\n /w/x'), asks('Moving to:\n\n /w/x\n\n Its settings can run commands.', 'No, stay put'), ...['/w/Read(x)', '/w/Read(', '/w/Do you want to proceed?', 'C:\\w\\Search("Do you want to proceed?'].flatMap((f) => [asks(`Add and trust this folder?\n\n ${f}`), asks(`Add a directory\n\n Add only a directory you trust.\n\n ${f}`), asks(`Moving to a new directory:\n\n ${f}\n\n Is this one you trust?`)])]) {
    const c = classifyScreen(x);
    assert.deepEqual([c.trusts, c.permission], [true, null], x);
  }
});

test('A-23 AC-1: the prompt box in shell mode is told from the prompt box and from all else: «!» where its mark was, as 2.1.353 drew it', () => {
  const rule = '─'.repeat(80), box = (inside: string, under = '  ! for shell mode') => `⏺ Done.\n${rule}\n${inside}\n${rule}\n${under}`;
  for (const x of [box('! '), box('!\u00a0touch pwned'), box('!\u00a0for f in *; do\n  echo $f; done', '  ⏸ manual mode on'), box('!\u00a0ls').replace(rule, `── w ${'─'.repeat(20)}`)]) assert.deepEqual([classifyScreen(x).shell, classifyScreen(x).box], [true, false], x);
  for (const x of [IDLE, TRUST, LOGIN, ONBOARD, PERMISSION, CD, box('❯ !ls'), box('❯ one\n  ! two'), `! ls\n  ⎿ a.txt\n${IDLE}`, `⏺ Done.\n! pwd\n${rule}\n  Settings\n\n  esc to close`, `${rule}\n! pwd\n${rule}\n Run it?\n ❯ Yes\n   No`, `${rule}\n Bash command\n\n   ! grep x y\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n esc to cancel`]) assert.equal(classifyScreen(x).shell, false, x);
});

/** A question whose options bear no number, as 2.1.353 drew it (docs/spikes/tui-web, 2026-12-20, run 2, 01): a start asks whether to use the API key it found. */
const OFFER = `${'─'.repeat(120)}
  Detected a custom API key in your environment

  ANTHROPIC_API_KEY: sk-ant-...pture-not-a-real-key

  Do you want to use this API key?

    Yes
  ❯ No (recommended)

  enter to confirm · esc to cancel`;

test('F14: a question whose options bear no number is told by its mark and the «enter to confirm» at the screen\'s foot, also where a phone breaks that line; it is no menu, as it has no number to answer with; the words alone, in a prompt box or above one that is not recognised, are none', () => {
  for (const x of [OFFER, OFFER.replace('    Yes', '  ❯ Yes').replace('❯ No', '  No'), OFFER.replace('confirm · esc', 'confirm ·\n  esc'), OFFER.replace('enter to confirm · esc', 'enter to\n  confirm · esc'), OFFER.replace('enter to confirm · esc to cancel', 'Enter to confirm'), OFFER.split('\n').slice(-4).join('\n'), CD, TRUST]) {
    const c = classifyScreen(x);
    assert.deepEqual([c.offer, c.menu, c.box], [true, false, false], x);
  }
  assert.deepEqual([classifyScreen(OFFER).trusts, classifyScreen(OFFER).gate, classifyScreen(OFFER).permission], [false, null, null]);
  const rule = '─'.repeat(80), quote = '⏺ It drew:\n  ❯ No (recommended)\n\n  enter to confirm · esc to cancel';
  for (const x of [IDLE, LOGIN, ONBOARD, PERMISSION, USAGE, CD.replace('❯ No', '❯ 1. No').replace('  Yes', '  2. Yes'), `${quote}\n${rule}\n❯ \n${rule}\n  ? for shortcuts`, `${rule}\n❯ press enter to confirm\n${rule}\n  ? for shortcuts`,
    `${quote}\n\n> a box Fleet does not know`, '❯ which key?\n⏺ Press enter to confirm', '❯ which key?\n\n  Then press enter to confirm', '❯ which key?\n⏺ It says at its foot:\n\n  enter to confirm · esc to cancel']) assert.equal(classifyScreen(x).offer, false, x);
});

test('F13: a mark under the conversation\'s own words, with no rule of a dialog\'s between, can be one that a worker\'s answer quotes, as where the whole conversation is shown (ctrl+o; drawn by hand, never recorded); one of a dialog\'s is not, whatever stands above its rule', () => {
  const rule = '─'.repeat(80), foot = `${rule}\n  Showing detailed transcript · ctrl+o to toggle`;
  for (const x of [`⏺ It asked:\n  ❯ 1. Yes\n    2. No\n${foot}`, `⏺ It asked:\n\n  ❯ No\n    Yes\n\n  enter to confirm · esc to cancel\n${foot}`]) assert.deepEqual([classifyScreen(x).quoted, classifyScreen(x).box], [true, false], x);
  for (const x of [PERMISSION, `⏺ Done.\n${OFFER}`, `⏺ Done.\n${CD}`, TRUST, LOGIN, IDLE]) assert.equal(classifyScreen(x).quoted, false, x);
});

test('A-23: no setup screen and no question whether to trust a folder reads as the prompt box, the one place where the supervisor\'s words go (this held before A-23, which rests on it)', () => {
  for (const x of [TRUST, LOGIN, ONBOARD, CD, CD.replace('❯ No', '❯ 1. No').replace('  Yes', '  2. Yes'), PERMISSION]) assert.equal(classifyScreen(x).box, false, x);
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
  const u = usageFromStatusline({ rate_limits: { seven_day: { used_percentage: 15, resets_at: 1797480000 } } }, new Date(1797000000_000))!;
  assert.equal(u.weekPct, 15);
  assert.equal(u.sessionPct, undefined);
  const m = mergeUsage({ observedAt: 'a', source: 'probe', sessionPct: 3, weekPct: 10 }, u);
  assert.equal(m.sessionPct, 3);
  assert.equal(m.weekPct, 15);
});

test('H-14 AC-1: a reading made after a window started again keeps nothing of the window before; one made within it keeps when it ends', () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour)), sec = (hour: number) => at(hour).getTime() / 1000;
  const seen = usageFromStatusline({ rate_limits: { five_hour: { used_percentage: 90, resets_at: sec(1) }, seven_day: { used_percentage: 38, resets_at: sec(48) } } }, at(0))!;
  const probe = (hour: number, sessionPct: number | null) => mergeUsage(seen, usageFromProbe({ sessionPct, sessionResetsText: null, weekPct: 41, weekResetsText: 'Jan 3' }, at(hour)));
  assert.deepEqual(probe(3, 85), { observedAt: at(3).toISOString(), source: 'probe', sessionPct: 85, weekPct: 41, weekResetsAt: at(48).toISOString(), weekResetsText: 'Jan 3' });
  assert.equal(probe(0.5, 95).sessionResetsAt, at(1).toISOString(), 'the same five hours: they end when the statusline said');
  assert.equal(probe(3, null).sessionPct, undefined, 'not read, and over');
  assert.equal(probe(0.5, null).sessionPct, 90, 'not read, and still so');
  const worded = usageFromProbe({ sessionPct: 85, sessionResetsText: '3pm', weekPct: 40, weekResetsText: 'Jan 3' }, at(0));
  assert.deepEqual(mergeUsage(worded, usageFromProbe({ sessionPct: null, sessionResetsText: null, weekPct: 41, weekResetsText: 'Jan 3' }, at(1))), { observedAt: at(1).toISOString(), source: 'probe', weekPct: 41, weekResetsText: 'Jan 3' }, 'no end known, and the panel has it no more: it is not carried on as just read');
});

