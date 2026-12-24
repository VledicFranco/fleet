// What a session asks to be allowed (UX.md rule 2): in the words of its card in the tray, of its own panel and of Lysica's, a website by its
// name, a plan as its text; and in a place too low for all of it, where at no height a part of it looks like the whole.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage, put } from '../page.testkit.ts';
import { AskedFor, restOf } from './asked.tsx';
import { askedClass, askedText, attention, isSite, lastingText } from './attention.ts';

const network = (summary: string, always?: string | null) => ({ tool: 'the network', summary, at: '1', ...(always === undefined ? {} : { always }) });
const [one, two] = ['files.example.com', 'other.example.com'].map((host) => network(host, `Yes, and don't ask again for ${host}`));
const unread = network('a website whose name Fleet cannot read whole on its screen', null), once = network('files.example.com'), plan = { tool: 'ExitPlanMode', summary: '# The plan\n\n1. Write one file.', at: '1' }, command = { tool: 'Bash', summary: 'npm test', at: '1' };

test('the tray\'s card says which website a worker wants to reach, so that two are told apart, and a plan as a plan', () => {
  const card = (pendingPermission: SessionInfo['pendingPermission']) => attention({ id: 's', name: 'api', cwd: '/w', role: 'worker', state: 'awaiting-permission', pendingPermission } as SessionInfo, 0, true)?.text;
  assert.deepEqual([one, two, unread, plan, command].map(card), [
    'Wants to reach files.example.com', 'Wants to reach other.example.com', 'Wants to reach a website whose name Fleet cannot read whole on its screen',
    'Wants to go ahead with its plan:\n# The plan\n\n1. Write one file.', 'Wants to use Bash: npm test',
  ]);
});

test('beside the button that stops the asking it says what that one would allow of a website, or that it cannot be read; nothing where the question has no such answer', () => {
  assert.deepEqual([one, once, unread, plan, command].map((p) => [askedText(p), lastingText(p)]), [
    ['Wants to reach files.example.com', 'The yes that stops asking: «Yes, and don\'t ask again for files.example.com»'],
    ['Wants to reach files.example.com', null],
    ['Wants to reach a website whose name Fleet cannot read whole on its screen', 'Fleet cannot read what the yes that stops asking would allow: see its terminal'],
    ['Wants to go ahead with its plan:\n# The plan\n\n1. Write one file.', null], ['npm test', null],
  ]);
});

test('a plan and what is said of a website are set as words, a command and a website\'s name alone as a terminal sets them; what names a website is told apart, for it is never cut', () => {
  const site = [...[one, once, unread].map((p) => askedClass(p, askedText(p))), askedClass(unread, unread.summary)];
  assert.deepEqual(site, site.map(() => 'asked-for asked-words asked-site'));
  assert.deepEqual([askedClass(plan, askedText(plan)), askedClass(plan, plan.summary)], ['asked-for asked-words', 'asked-for asked-words']);
  assert.deepEqual([askedClass(command, askedText(command)), askedClass(one, one.summary)], ['asked-for', 'asked-for asked-site']);
  assert.deepEqual([one, once, unread, plan, command].map(isSite), [true, true, true, false, false]);
});

const LINE = 17.4;
/** As a browser says them: whole pixels. */
const of = (lines: number, view: number, top = 0) => restOf({ tall: Math.round(lines * LINE), view: Math.round(view), top, line: LINE });

test('at every height, a pixel at a time, a command that goes on is cut through the middle of a line, and every line not whole in sight is counted', () => {
  for (let lines = 2; lines <= 40; lines++) for (let view = 18; view < Math.round(lines * LINE) - 1; view++) {
    const { below, above, cut } = of(lines, view), at = `${lines} lines in ${view} px`;
    assert.ok(cut !== null && below > 0 && above === 0, at);
    assert.ok(Math.abs(cut / LINE - Math.floor(cut / LINE) - .5) < 1e-6, `${at}: cut at ${cut}`);
    assert.ok(cut > 0 && cut <= view + .5, `${at}: the cut is in sight, ${cut}`);
    assert.equal(below + Math.floor(cut / LINE), lines, `${at}: what is read whole and what is not are all of it`);
  }
});

test('all of it in sight says nothing; a pixel of rounding is not a line; scrolled to its end it says what is gone above', () => {
  const nothing = { below: 0, above: 0, cut: null };
  assert.deepEqual([of(17, 17 * LINE), of(17, 17 * LINE - 1), of(1, LINE)], [nothing, nothing, nothing]);
  assert.deepEqual(of(17, 17 * LINE - 2), { below: 1, above: 0, cut: 16.5 * LINE });
  assert.deepEqual(of(17, 100, 196), { below: 0, above: 12, cut: null });
  assert.equal(of(17, 100, 196).above + Math.floor(100 / LINE), 17, 'gone above, and whole in sight');
  assert.equal(of(17, 100, 90).below, 7, 'half way, it is still what comes that is said');
});

beforeEach(newPage);
test('the words under it say how much more there is, follow its box and its scroll, and a tap shows all of it', async () => {
  put('getComputedStyle', () => ({ lineHeight: `${LINE}px` }));
  const command = Array.from({ length: 17 }, (_, i) => `step ${i}`).join('\n');
  const p = await draw(createElement(AskedFor, { text: command }));
  const box = (view: number, top = 0) => p.lay('asked-lines', { scrollHeight: 296, clientHeight: view, scrollTop: top });
  assert.deepEqual([p.text('asked-lines'), p.text('asked-more')], [command, null]);
  await box(240);
  assert.deepEqual([p.text('asked-lines'), p.text('asked-more')], [command, '4 more lines']);
  await box(288);
  assert.equal(p.text('asked-more'), '1 more line');
  await box(240, 56);
  assert.equal(p.text('asked-more'), '4 lines above');
  await box(240);
  await p.tap('asked-more');
  assert.equal(p.props('asked-lines').className, 'asked-lines open');
  await box(296);
  assert.equal(p.text('asked-more'), null);
  await p.close();
});

test('what has to be read to its end, as a website\'s name, stands open from the first moment, and the next question is again as long as its place', async () => {
  put('getComputedStyle', () => ({ lineHeight: `${LINE}px` }));
  const p = await draw(createElement(AskedFor, { key: 'a', text: 'a-long-name.example.com', whole: true }));
  assert.equal(p.props('asked-lines').className, 'asked-lines open');
  await p.show(createElement(AskedFor, { key: 'b', text: 'npm test' }));
  assert.equal(p.props('asked-lines').className, 'asked-lines');
  await p.close();
});

test('where it is cut on an empty line, which looks like its end, the words say all the same how much comes: one blank line in it, or forty', async () => {
  put('getComputedStyle', () => ({ lineHeight: `${LINE}px` }));
  const copies = (n: number) => Array.from({ length: n }, (_, i) => `cp build/page-${i + 1}.html site/`).join('\n');
  for (const [command, view, says] of [
    [`${copies(4)}\n\nrsync -a --delete site/ shop@example.com:/var/www/\nrm -rf ~/old-backups`, 87, '3 more lines'],
    [`npm test${'\n'.repeat(46)}rm -rf ~/old-backups`, 377, '26 more lines'],
  ] as const) {
    const all = command.split('\n'), p = await draw(createElement(AskedFor, { text: command }));
    await p.lay('asked-lines', { scrollHeight: Math.round(all.length * LINE), clientHeight: view, scrollTop: 0 });
    assert.equal(p.text('asked-more'), says);
    assert.equal(all[all.length - Number.parseInt(says, 10)], '', 'the line it is cut through is an empty one');
    await p.close();
  }
});
