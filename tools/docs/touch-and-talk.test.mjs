// S-19 (#331): holds the page of limits for touch, sound, motion and speech to its criteria: docs/spikes/touch-and-talk.md, which H-18 and V-16
// are built from. Each test reads the real page (no fault) and the page broken once (it names the fault), so that none passes by finding nothing.
// What it cannot judge is whether a source says what the page says it does: that is a reader's. It never reads packages/web/UX.md, which H-18 will
// change: the page holds that file as it was at the commit it names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { sections } from '../roadmap/model.mjs';

const real = fs.readFileSync(new URL('../../docs/spikes/touch-and-talk.md', import.meta.url), 'utf8');
const RULES = 'The rules', START = 'Numbers to start from, no rule', PHONES = 'What a page can make a phone do', UX = 'Held against UX.md', NOT = 'Not to build', THIN = 'Where the evidence is thin', LONG = 'Over 400 ms, and run once';
const KINDS = ['seen', 'felt', 'heard', 'motion', 'talk'];
/** How each point of UX.md on touch and motion begins, at the commit the page names: «Motion and effects», «Sizes» and the wait of rule 1. */
const TODAY = [
  'On the canvas one thing moves by itself', 'No blur on the canvas\'s cards', 'UI transitions run 150–300 ms', 'Sparks mark a completed action', 'Ambient effects (aurora, particle field)', '`prefers-reduced-motion: reduce` stops it',
  'In Lysica\'s panel her avatar breathes', 'The particle field is one canvas', 'On a touch screen everything the owner presses offers 44 by 44 px', 'On a touch screen the letters in a field are 16 px', 'what just opened takes no tap for 450 ms',
];
/** What runs too long today and no style sheet tells of: a list made from the sheets alone lacks these. */
const BY_SCRIPT = ['kit/particles.tsx', 'lysica/reading.tsx'];
/** What the page calls ours, as the words for UX.md say it: each stands there with «our own choice», in the same sentence. */
const OURS = ['never of size', 'a touch makes no sound', 'The pulse starts in the click that decides', 'gone within 1.5 s', 'it jumps', 'at most 3 times a day'];
const LINK = /\]\(https:\/\/[^)\s]+\)/, TIME = /\d\s?(ms|s)\b/;
const none = (cell) => !cell || /^[-–—.?]+$/.test(cell);

/** The rows of the first table under «## heading», without its head. A page without it has none. */
function table(page, heading) {
  const lines = (sections(page)[heading] ?? '').split('\n'), from = lines.findIndex((l) => l.startsWith('|'));
  if (from < 0) return [];
  const to = lines.findIndex((l, i) => i > from && !l.startsWith('|'));
  return lines.slice(from + 2, to < 0 ? undefined : to).map((l) => l.replace(/^\||\|\s*$/g, '').split('|').map((c) => c.trim()));
}
const rules = (page, heading) => table(page, heading).map(([n, kind, rule, from, to, limit, source, seenBy, whose]) => ({ n: Number(n), kind, rule, from, to, limit, source, seenBy, whose }));

/** What the page gets wrong, by criterion. `phones` is not AC-2, which asks for a phone somebody held: that test comes with the rows. */
function faults(page) {
  const out = { 'AC-1': [], 'AC-3': [], 'AC-4': [], 'AC-5': [], phones: [], long: [] };
  const say = (ac, ...what) => out[ac].push(what.join(' '));
  const firm = rules(page, RULES), thin = rules(page, START), all = [...firm, ...thin], text = sections(page);

  for (const kind of KINDS.slice(0, 3)) if (!firm.some((r) => r.kind === kind && /\d ms\b/.test(r.limit ?? ''))) say('AC-1', `no rule gives a limit in ms for what is ${kind}`);
  all.map((r) => r.n).sort((a, b) => a - b).forEach((n, i) => { if (n !== i + 1) say('AC-1', `the numbers do not run from 1 without a gap or a double: ${n} stands where ${i + 1} should`); });
  for (const r of all) {
    if (!KINDS.includes(r.kind)) say('AC-1', `rule ${r.n} is of no known kind: ${r.kind}`);
    if (none(r.rule) || none(r.limit)) say('AC-1', `rule ${r.n} says no rule or no limit`);
    if (none(r.seenBy)) say('AC-1', `rule ${r.n} does not say how a test sees it`);
    if (TIME.test(r.limit ?? '')) for (const end of ['from', 'to']) if (none(r[end])) say('AC-1', `rule ${r.n} has a limit in time and no «${end}»`);
    if (!/\b[HV]-\d+ AC-\d|no task yet/.test(r.whose ?? '')) say('AC-1', `rule ${r.n} does not say who builds it`);
  }
  for (const r of firm) if (!LINK.test(r.source ?? '') && !/`press\.mjs`/.test(r.source ?? '')) say('AC-1', `rule ${r.n} has no source to open`);

  const rows = table(page, PHONES);
  for (const system of ['iPhone', 'Android']) if (!rows.some((r) => r[0]?.startsWith(system))) say('phones', `no row for ${system}`);
  for (const [system, , , tried] of rows) {
    if (/^not tried\b/.test(tried ?? '')) { if (!/\bAC-2 (is|stays) open\b/.test(text.Answer ?? '')) say('phones', `${system} was not tried, and the Answer does not say that AC-2 is open`); }
    else if (!/^tried 20\d\d-\d\d-\d\d on \S*\d/.test(tried ?? '')) say('phones', `${system} says neither «tried <day> on <version>» nor «not tried»: ${tried}`);
  }

  const banned = table(page, NOT);
  if (!banned.length) say('AC-3', 'there is no list of what not to build');
  for (const [what, cost, again] of banned) {
    if (!/\d ?(ms|s|%|times|sounds?|settings?|words)\b|\bours\b/.test(cost ?? '') && !LINK.test(cost ?? '')) say('AC-3', `«${what}» does not say what it costs`);
    if (none(again)) say('AC-3', `«${what}» does not say when to look again`);
  }

  for (const r of firm) if (!/\bread\b|\babstract\b|`press\.mjs`/.test(r.source ?? '')) say('AC-4', `rule ${r.n} is given as a rule, and nobody read its source`);
  const named = new Set([...(text[THIN] ?? '').matchAll(/\*\*Rule (\d+)[:.,]/g)].map((m) => Number(m[1])));
  for (const r of thin) if (!named.has(r.n)) say('AC-4', `rule ${r.n} is only a number to start from, and «${THIN}» does not say why`);

  const chosen = /Ours inside the rules.*?(?=\n- |$)/s.exec(text[THIN] ?? '')?.[0] ?? '';
  for (const r of firm) if (/\bours\b/.test(Object.values(r).join(' ')) && !new RegExp(`\\bRule ${r.n},`).test(chosen)) say('AC-4', `rule ${r.n} holds something of ours, and «${THIN}» does not say what would show it wrong`);
  const words = table(page, UX).map(([, , said]) => said ?? '').join('\n');
  for (const what of OURS) if (!new RegExp(`${what}[^.»]*our own choice`).test(words)) say('AC-4', `the words for UX.md give «${what}» as if somebody had found it`);

  // The rule, the words for UX.md and the list of what is too long say one thing: the same limit, the same exceptions with theirs.
  const held = table(page, UX), long = table(page, LONG), short = all.find((r) => r.rule === 'What runs once is short'), pasted = held.find(([now]) => now.includes('UI transitions run'))?.[2] ?? '';
  const most = /nothing over (\d+) ms/.exec(short?.limit ?? '')?.[1];
  if (!most || !new RegExp(`nothing that runs once takes more than ${most}\\b`).test(pasted)) say('long', `the rule says «nothing over ${most} ms», and the words for UX.md do not`);
  const comes = /what opens or comes in: (\d+ to \d+ ms)/.exec(short?.limit ?? '')?.[1];
  if (!comes || !pasted.includes(`What opens or comes in takes ${comes}`)) say('long', `the rule gives what comes in ${comes}, and the words for UX.md do not`);
  for (const [where, said] of [['the rule', short?.limit ?? ''], ['the words for UX.md', pasted]]) if (!/What moves by itself/.test(said)) say('long', `${where} does not set apart what moves by itself`);
  for (const file of BY_SCRIPT) if (!long.some(([, , where]) => new RegExp(`\`${file}:\\d+\``).test(where ?? ''))) say('long', `nothing of ${file}, which no style sheet tells of`);
  for (const [what, today, , then] of long) {
    if (!(Math.max(...(today ?? '').match(/\d+/g) ?? [0]) > Number(most))) say('long', `«${what}» does not run for longer than the rule allows: ${today}`);
    const own = /^exception: (\d[\d.]* m?s)\b/.exec(then ?? '')?.[1];
    if (!own && !(Number(/^shorter\b.*?\b(\d+) ms\b/.exec(then ?? '')?.[1]) <= Number(most))) say('long', `«${what}» is neither to be made shorter, to a number the rule allows, nor an exception with a limit of its own`);
    if (own) for (const [where, said] of [['the rule', short?.limit ?? ''], ['the words for UX.md', pasted]]) if (!new RegExp(`\\b${what}\\b[^.;»]*${own.replace('.', '\\.')}`, 'i').test(said)) say('long', `${where} does not name «${what}» as an exception of ${own}`);
  }
  if (!/canvas/.test(short?.seenBy ?? '') || !/scroll/.test(short?.seenBy ?? '')) say('long', 'the rule does not say how a test sees what no computed duration tells of: a canvas, a scroll');
  if (!/sticker/.test(all.find((r) => r.rule.startsWith('What moves by itself'))?.seenBy ?? '')) say('long', 'the rule on rest does not say how a test sees a moving picture');

  for (const begins of TODAY) if (!held.some(([now]) => now.includes(begins))) say('AC-5', `no row for «${begins}»`);
  for (const [now, verdict, words] of held) {
    if (!['kept', 'changed', 'missing'].includes(verdict)) say('AC-5', `${now}: neither kept, changed nor missing`);
    else if (verdict !== 'kept' && !/«[^»]{10,}»/.test(words ?? '')) say('AC-5', `${now}: ${verdict}, without the new words`);
  }
  return out;
}

/** One cell of one row of the real page, written anew: a page that lost the row cannot make a test pass. */
function recell(heading, starts, column, value) {
  const lines = real.split('\n'), at = lines.indexOf(`## ${heading}`), i = lines.findIndex((l, k) => k > at && l.startsWith(starts));
  assert.ok(at >= 0 && i > at, `the page has no row «${starts}» under «${heading}»: this fixture must learn another`);
  const cells = lines[i].split('|');
  cells[column + 1] = ` ${value} `;
  return lines.with(i, cells.join('|')).join('\n');
}
const without = (heading) => real.replace(`## ${heading}\n`, `## Not ${heading}\n`);
const broken = (ac, page, re) => { const found = faults(page)[ac]; assert.ok(found.some((f) => re.test(f)), `no fault of ${ac} matches ${re} in:\n${found.join('\n')}`); };

test('S-19 AC-1: what is seen, felt and heard each has a limit in milliseconds, from a named start to a named end, with its source and how a test sees it', () => {
  assert.deepEqual(faults(real)['AC-1'], []);
  for (const kind of ['seen', 'felt', 'heard']) broken('AC-1', real.replaceAll(`| ${kind} |`, '| motion |'), new RegExp(`no rule gives a limit in ms for what is ${kind}`));
  broken('AC-1', recell(RULES, '| 2 |', 3, ''), /rule 2 has a limit in time and no «from»/);
  broken('AC-1', recell(RULES, '| 2 |', 4, '—'), /rule 2 has a limit in time and no «to»/);
  broken('AC-1', recell(RULES, '| 2 |', 6, 'read, somewhere'), /rule 2 has no source to open/);
  broken('AC-1', recell(RULES, '| 2 |', 7, ''), /rule 2 does not say how a test sees it/);
  broken('AC-1', recell(RULES, '| 2 |', 0, '3'), /the numbers do not run from 1/);
  broken('AC-1', recell(RULES, '| 2 |', 8, 'somebody'), /rule 2 does not say who builds it/);
  broken('AC-1', without(RULES), /no rule gives a limit in ms for what is seen/);
});

// It does not name AC-2, which asks for a phone that somebody held. The change that puts such a row in names it, and fails on «not tried».
test('S-19: a phone that was not tried is said to be open, and one that was says its day and its version', () => {
  assert.deepEqual(faults(real).phones, []);
  broken('phones', recell(PHONES, '| iPhone |', 3, 'it should work'), /iPhone says neither/);
  broken('phones', recell(PHONES, '| iPhone |', 3, 'tried, felt'), /iPhone says neither/);
  assert.deepEqual(faults(recell(PHONES, '| iPhone |', 3, 'tried 2027-01-02 on 27.2: felt')).phones, []);
  broken('phones', real.replaceAll(/AC-2 (is|stays) open/g, 'AC-2 is done'), /was not tried, and the Answer does not say/);
  broken('phones', real.replaceAll('| Android |', '| A tablet |'), /no row for Android/);
});

test('S-19 AC-3: what not to build is listed, each with what it costs and when to look again', () => {
  assert.deepEqual(faults(real)['AC-3'], []);
  broken('AC-3', without(NOT), /there is no list/);
  broken('AC-3', recell(NOT, '| A sound on a tap |', 1, 'it tires'), /«A sound on a tap» does not say what it costs/);
  broken('AC-3', recell(NOT, '| A sound on a tap |', 2, ''), /«A sound on a tap» does not say when to look again/);
});

test('S-19 AC-4: where the evidence is thin the page gives no rule but a number to start from, and says why', () => {
  assert.deepEqual(faults(real)['AC-4'], []);
  const [first] = rules(real, START);
  broken('AC-4', recell(RULES, '| 2 |', 6, '[A page](https://example.org/), second hand'), /rule 2 is given as a rule/);
  broken('AC-4', real.replace(`**Rule ${first.n}:`, '**That one:'), new RegExp(`rule ${first.n} is only a number to start from`));
  broken('AC-4', without(THIN), new RegExp(`rule ${first.n} is only a number to start from`));
  broken('AC-4', recell(RULES, '| 8 |', 2, 'A touch makes no sound (ours)'), /rule 8 holds something of ours/);
  for (const what of OURS) broken('AC-4', real.replaceAll(/ \([^()]*our own choice\)/g, ''), new RegExp(`give «${what}» as if somebody had found it`));
});

test('S-19 AC-5: each point of UX.md on touch and motion is kept or changed, a changed one with its new words', () => {
  assert.deepEqual(faults(real)['AC-5'], []);
  for (const begins of TODAY) broken('AC-5', real.replaceAll(begins, 'Something else'), /no row for «/);
  broken('AC-5', recell(UX, '| «Sparks mark', 1, 'perhaps'), /neither kept, changed nor missing/);
  broken('AC-5', recell(UX, '| «Sparks mark', 2, 'fewer of them'), /changed, without the new words/);
});

test('S-19: what runs once for too long today is listed, also what a script moves, and the rule and the words for UX.md name the same exceptions', () => {
  assert.deepEqual(faults(real).long, []);
  for (const file of BY_SCRIPT) broken('long', real.replaceAll(`${file}:`, 'app.css:'), new RegExp(`nothing of ${file}`));
  broken('long', recell(LONG, '| Sparks |', 3, 'as it is'), /«Sparks» is neither/);
  broken('long', recell(LONG, '| Sparks |', 3, 'exception: 2 s'), /the rule does not name «Sparks» as an exception of 2 s/);
  broken('long', recell(LONG, '| A card that comes |', 3, 'exception: 420 ms'), /the words for UX\.md does not name «A card that comes»/);
  broken('long', recell(LONG, '| A card that comes |', 3, 'shorter'), /«A card that comes» is neither/);
  broken('long', recell(LONG, '| A card that comes |', 1, '300 ms'), /«A card that comes» does not run for longer/);
  broken('long', recell(RULES, '| 10 |', 5, 'nothing over 400 ms'), /the rule does not name «Sparks»/);
  broken('long', recell(RULES, '| 10 |', 5, 'nothing over 500 ms but sparks: 1.5 s'), /«nothing over 500 ms», and the words for UX\.md do not/);
  broken('long', recell(RULES, '| 10 |', 5, 'what opens or comes in: 150 to 350 ms'), /gives what comes in 150 to 350 ms, and the words for UX\.md do not/);
  broken('long', recell(RULES, '| 10 |', 5, 'nothing over 400 ms but sparks: 1.5 s'), /the rule does not set apart what moves by itself/);
  broken('long', recell(RULES, '| 11 |', 7, 'the background stands still'), /how a test sees a moving picture/);
  broken('long', recell(RULES, '| 10 |', 7, 'the computed durations'), /a canvas, a scroll/);
  broken('long', recell(UX, '| «UI transitions', 2, '«Nothing that lasts, and nothing that runs once takes more than 400.»'), /the words for UX\.md does not name «Sparks»/);
});

// The version it was tried on goes into a public page: a browser built on another says that one's name too, and is not it. One that says that name
// alone cannot be told from it.
test('S-19: the page for the phone takes no browser that names itself beside Chrome or Safari for one of the two', () => {
  const page = fs.readFileSync(new URL('../../docs/spikes/touch-and-talk/try.html', import.meta.url), 'utf8'), [code] = /function browserOf\(agent\) \{.*?\n {2}\}/s.exec(page) ?? [];
  assert.ok(code, 'the page names its browser in `browserOf`');
  const phone = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)', apple = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  for (const [agent, name, version] of [
    [`${phone} Chrome/142.0.0.0 Mobile Safari/537.36`, 'Chrome', '142.0'], [`${apple} CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1`, 'Chrome', '142.0'], [`${apple} Version/26.0 Mobile/15E148 Safari/604.1`, 'Safari', '26.0'],
    ['Mozilla/5.0 (Android 15; Mobile; rv:144.0) Gecko/144.0 Firefox/144.0', 'Firefox', '144.0'], [`${phone} SamsungBrowser/28.0 Chrome/136.0.0.0 Mobile Safari/537.36`, 'other', '28.0'], [`${phone} Chrome/142.0.0.0 Mobile Safari/537.36 EdgA/141.0.0.0`, 'other', '141.0'],
    [`${phone} Chrome/142.0.0.0 Mobile Safari/537.36 OPR/93.1.0.0`, 'other', '93.1'], [`${apple} Version/26.0 EdgiOS/142.0.3595.66 Mobile/15E148 Safari/605.1.15`, 'other', '142.0'], [`${phone} Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36`, 'other', '4.0'], [`${phone} Chrome/142.0.0.0 Mobile Safari/537.36 New/20260101`, 'other', '0'], ['', 'other', '0'],
  ]) assert.deepEqual([...vm.runInNewContext(`${code}; browserOf(agent)`, { agent })], [name, version], agent);
});
