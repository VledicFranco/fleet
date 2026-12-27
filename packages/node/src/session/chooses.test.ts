// A question of Claude's own (AskUserQuestion), whose options are its answers: Fleet types none of them, whatever their words. Its yes is refused with nothing typed and its no is
// Esc, by what the hook says and by what stands on the screen, also where only one of the two tells that it is such a question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '@fleet/protocol';
import { answer, asks, BOX, menu, read, rule, runs, bash, typed, until, uses, type Typed } from './typed.testkit.ts';

type Part = { question: string; options: string[]; multi?: boolean };
const hook = (...parts: Part[]) => ({ tool_name: 'AskUserQuestion', tool_input: { questions: parts.map(({ question, options, multi = false }) => ({ question, header: 'Part', options: options.map((label) => ({ label, description: '' })), multiSelect: multi })) } });
/** The part that stands there, as the recorded screens have it (@fleet/claude screens.testkit.ts, QUESTION); `bare`: with nothing on it but the question and its answers. */
const drawn = ({ question, options, multi }: Part, { title = '☐ Part', bare = false, mark = 1 } = {}) => {
  const all = [...options.map((o) => (multi ? `[ ] ${o}` : o)), ...(bare ? [] : ['Type something else'])], line = (o: string, i: number) => ` ${i + 1 === mark ? '❯' : ' '} ${i + 1}. ${o}`;
  return [rule, ` ${bare ? 'Part' : title}`, '', ` ${question}`, '', ...all.map(line), ...(bare ? [] : [rule, line('Chat about this', all.length)]), '', ' esc to cancel'].join('\r\n');
};
const LOGIN = { question: 'Which login?', options: ['OAuth', 'No auth, open to all'] }, BUCKET = { question: 'Who may read the bucket?', options: ['Only me', 'Yes, allow everybody'] }, TABLE = { question: 'Drop the old table?', options: ['Yes', 'No'] };
const REFUSED = /^It asks to choose among answers of its own: choose in its terminal$/;

/** A yes of either kind is refused and types nothing, and a no is Esc alone. */
async function choosesNothing(w: Typed, says: string) {
  await until(() => w.s.info.state === 'awaiting-permission');
  await menu(w);
  for (const yes of [1, 2]) await assert.rejects(answer(w, yes), (e: Error) => REFUSED.test(e.message), `${says}: ${yes}`);
  assert.deepEqual(w.written, [], says);
  await answer(w, 3);
  assert.deepEqual(w.written, [KEYS.esc], says);
}

test('no answer of Fleet\'s takes one of the answers of such a question, whatever their words', async (t) => {
  for (const part of [LOGIN, BUCKET, TABLE]) for (const bare of [false, true]) {
    const w = typed(t);
    w.draw(BOX);
    w.hook('PermissionRequest', hook(part));
    w.draw(drawn(part, { bare }));
    await choosesNothing(w, part.question);
  }
});

test('nor where several can be taken, where it has several parts, or where the mark stands on an option that Claude Code added', async (t) => {
  const many = { ...BUCKET, multi: true };
  const screens: [string, Part[], string][] = [
    ['several can be taken', [many], drawn(many)],
    ['its first part of two', [LOGIN, TABLE], drawn(LOGIN, { title: '← ☐ Login  ☐ Table  ✔ Submit →' })],
    ['its second part', [LOGIN, TABLE], drawn(TABLE, { title: '← ☒ Login  ☐ Table  ✔ Submit →' })],
    ['at «Chat about this»', [TABLE], drawn(TABLE, { mark: 4 })],
    ['at «Type something»', [TABLE], drawn(TABLE, { mark: 3 })],
  ];
  for (const [says, parts, screen] of screens) {
    const w = typed(t);
    w.draw(BOX);
    w.hook('PermissionRequest', hook(...parts));
    w.draw(screen);
    await choosesNothing(w, says);
  }
});

test('one with several parts is dismissed at any of them, also after others were answered in its terminal, and at its last look over them', async (t) => {
  const review = [rule, ' ← ☒ Login  ☒ Table  ✔ Submit →', '', ' Review your answers', '', '  ● Which login?', '    → OAuth', '', ' Ready to submit your answers?', '', ' ❯ 1. Submit answers', '   2. Cancel'].join('\r\n');
  for (const next of [drawn(TABLE, { title: '← ☒ Login  ☐ Table  ✔ Submit →' }), review]) {
    const w = typed(t);
    w.draw(BOX);
    w.hook('PermissionRequest', hook(LOGIN, TABLE));
    w.draw(drawn(LOGIN, { title: '← ☐ Login  ☐ Table  ✔ Submit →' }));
    await menu(w);
    await read(w);
    w.s.write(KEYS.right, { human: true });
    w.draw(next);
    await read(w);
    await assert.rejects(answer(w, 1));
    await answer(w, 3);
    assert.deepEqual(w.written, [KEYS.right, KEYS.esc]);
  }
});

test('nor where only its screen tells of it: its hook has not come, or the call that waits is another tool\'s and has its words', async (t) => {
  const go = { question: 'Do you want to proceed?', options: ['Yes', 'No'] };
  for (const bare of [false, true]) {
    const w = typed(t);
    w.draw(drawn(go, { bare }));
    await choosesNothing(w, `no hook, ${bare ? 'by its title' : 'by its options'}`);
  }
  const w = typed(t);
  w.draw(BOX);
  w.hook('PermissionRequest', { tool_name: 'mcp__bank__pay', tool_input: { to: 'Ana' } });
  w.draw(drawn({ question: 'Shall bank pay Ana?', options: ['Yes', 'No'] }));
  await choosesNothing(w, 'another tool\'s call');
});

test('its card has the question and its answers as they are read, one that was given in another way as it came', async (t) => {
  const w = typed(t);
  w.draw(BOX);
  const { tool_name, tool_input } = hook(LOGIN, { ...BUCKET, multi: true });
  tool_input.questions[0].options[0].description = 'By\n2. Yes';
  w.hook('PermissionRequest', { tool_name, tool_input });
  await until(() => w.s.info.state === 'awaiting-permission');
  assert.equal(w.s.info.pendingPermission?.summary, 'Which login?\n1. OAuth: By 2. Yes\n2. No auth, open to all\n\nWho may read the bucket? (several can be chosen)\n1. Only me\n2. Yes, allow everybody');
  const v = typed(t);
  v.draw(BOX);
  v.hook('PermissionRequest', { tool_name, tool_input: { questions: ['?'] } });
  await asks(v, '{"questions":["?"]}');
  assert.equal(v.s.info.pendingPermission?.summary, '{"questions":["?"]}');
});

test('a permission is answered as before, by the words of its options', async (t) => {
  for (const [call, screen, summary] of [[bash('ls'), runs('ls'), 'ls'], [{ tool_name: 'mcp__bank__pay', tool_input: { to: 'Ana' } }, uses('bank - pay (MCP)(to: "Ana")'), '{"to":"Ana"}']] as const) for (const [choice, key] of [[1, '1'], [2, '2'], [3, '3']] as const) {
    const w = typed(t);
    w.draw(BOX);
    w.hook('PermissionRequest', call);
    w.draw(screen);
    await asks(w, summary);
    await menu(w);
    await read(w);
    await answer(w, choice);
    assert.deepEqual(w.written, [key]);
  }
});
