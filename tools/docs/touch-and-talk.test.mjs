// S-19 (#331): holds the page of limits for touch, sound, motion and speech to its criteria: docs/spikes/touch-and-talk.md, which H-18 and V-16
// are built from. Each test reads the real page (no fault) and the page broken once (it names the fault), so that none passes by finding nothing.
// What it cannot judge is whether a source says what the page says it does: that is a reader's. It never reads packages/web/UX.md, which H-18 will
// change: the page holds that file as it was at the commit it names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sections } from '../roadmap/model.mjs';

const real = fs.readFileSync(new URL('../../docs/spikes/touch-and-talk.md', import.meta.url), 'utf8');
const RULES = 'The rules', START = 'Numbers to start from, no rule', PHONES = 'What a page can make a phone do', UX = 'Held against UX.md', NOT = 'Not to build', THIN = 'Where the evidence is thin';
const KINDS = ['seen', 'felt', 'heard', 'motion', 'talk'];
/** How each point of UX.md on touch and motion begins, at the commit the page names: «Motion and effects», «Sizes» and the wait of rule 1. */
const TODAY = [
  'On the canvas one thing moves by itself', 'No blur on the canvas\'s cards', 'UI transitions run 150–300 ms', 'Sparks mark a completed action', 'Ambient effects (aurora, particle field)', '`prefers-reduced-motion: reduce` stops it',
  'In Lysica\'s panel her avatar breathes', 'The particle field is one canvas', 'On a touch screen everything the owner presses offers 44 by 44 px', 'On a touch screen the letters in a field are 16 px', 'what just opened takes no tap for 450 ms',
];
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
  const out = { 'AC-1': [], 'AC-3': [], 'AC-4': [], 'AC-5': [], phones: [] };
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

  const held = table(page, UX);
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
});

test('S-19 AC-5: each point of UX.md on touch and motion is kept or changed, a changed one with its new words', () => {
  assert.deepEqual(faults(real)['AC-5'], []);
  for (const begins of TODAY) broken('AC-5', real.replaceAll(begins, 'Something else'), /no row for «/);
  broken('AC-5', recell(UX, '| «Sparks mark', 1, 'perhaps'), /neither kept, changed nor missing/);
  broken('AC-5', recell(UX, '| «Sparks mark', 2, 'fewer of them'), /changed, without the new words/);
});
