// What Claude writes in a running turn, from the hooks that bring it to what the hub is sent: live while it is written, an event once something came after it, and the answer never twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORDS_LIVE, withMore, type Words as Said } from '@fleet/protocol';
import { typed } from './typed.testkit.ts';
import { KEPT_CHARS, KEPT_OF_TURN, TIE_MS, Words } from './words.ts';

const T = Date.parse('2026-01-01T00:00:00.000Z'), iso = (ms: number) => new Date(T + ms).toISOString();
const batch = (message_id: string, index: number, delta: string, final = false, more: object = {}) => ({ hook_event_name: 'MessageDisplay', turn_id: 't', message_id, index, final, delta, ...more });
/** A turn's words, with what the hub makes of what it is sent (`live`), and what was filed. */
function bench(o: { shown?: boolean } = {}) {
  const b = { shown: o.shown ?? true, live: [] as readonly Said[], sends: 0, filed: [] as Array<Record<string, unknown>> };
  const w = new Words({ read: () => b.shown, live: (said) => { b.sends++; b.live = withMore(b.live, said); }, file: (d) => { b.filed.push(d); }, conversation: () => '00000000-0000-4000-8000-000000000001' });
  const says = (ms: number, ...a: Parameters<typeof batch>) => w.took(batch(...a), T + ms), hook = (ms: number, name: string, more: object = {}) => w.before({ hook_event_name: name, ...more }, T + ms);
  return Object.assign(b, { w, says, hook });
}
const texts = (b: ReturnType<typeof bench>) => b.filed.map((d) => d.text);

test('a message goes to the hub as it is written; once its turn ends with it, it is the answer, named with its place, and is not filed', () => {
  const b = bench();
  b.says(1000, 'a', 0, '# One\n\n');
  b.says(1200, 'a', 1, 'Two.', true);
  assert.deepEqual(b.hook(1300, 'Stop', { last_assistant_message: '# One\n\nTwo.' }), { said: { id: 'a', at: iso(1000) } });
  assert.deepEqual(b.live, [{ id: 'a', at: iso(1000), text: '# One\n\nTwo.' }], 'all of it, also what had waited to go');
  assert.deepEqual(b.filed, []);
  b.says(1400, 'a', 2, 'late', true);
  b.hook(9000, 'UserPromptSubmit');
  assert.deepEqual(b.filed, [], 'a batch of the answer that comes after all begins no message');
});

test('a sentence is filed as the next call begins, once, whichever of the two hooks comes first; its place is before that call', () => {
  const b = bench();
  b.says(1000, 'a', 0, 'First I look.', true);
  assert.deepEqual(b.filed, [], 'it may be the answer yet');
  b.hook(1005, 'PreToolUse');
  assert.deepEqual(b.filed, [{ id: 'a', at: iso(1000), text: 'First I look.' }]);
  b.hook(1050, 'PostToolUse');
  b.hook(4000, 'PreToolUse');
  b.says(4018, 'b', 0, 'Now I write.', true);
  assert.deepEqual(b.filed[1], { id: 'b', at: iso(4000), text: 'Now I write.' }, 'its call was told 18 ms before it');
  b.says(4000 + TIE_MS + 1, 'c', 0, 'Done.', true);
  assert.deepEqual(b.hook(4600, 'Stop', { last_assistant_message: 'Done.' }), { said: { id: 'c', at: iso(4000 + TIE_MS + 1) } }, 'later than that: it is about what the call gave');
  assert.equal(b.filed.length, 2);
});

test('a call that begins before the last batch of a sentence files all of it, with that batch', () => {
  const b = bench();
  b.says(1000, 'a', 0, 'One.\n\n');
  b.hook(1010, 'PreToolUse');
  assert.deepEqual(b.filed, []);
  b.says(1013, 'a', 1, 'Two.', true);
  assert.deepEqual(b.filed, [{ id: 'a', at: iso(1000), text: 'One.\n\nTwo.' }]);
});

test('a turn that ends with no answer keeps what was said of it: on an error, on the next prompt after one was stopped, and as its claude ends; that nothing said it was over is told', () => {
  for (const [end, name] of [['StopFailure', 'an error'], ['UserPromptSubmit', 'stopped, then the next prompt'], ['SessionEnd', 'its claude ends'], ['Stop', 'a Stop without words']]) {
    const b = bench();
    b.says(1000, 'a', 0, 'I began to\n');
    assert.deepEqual(b.hook(2000, end), {});
    assert.deepEqual(b.filed, [{ id: 'a', at: iso(1000), text: 'I began to\n', stopped: true }], name);
  }
});

test('an answer that Claude Code told as two messages stands once; what the answer does not hold is filed', () => {
  const b = bench();
  b.says(1000, 'a', 0, 'Not of it.', true);
  b.says(2000, 'b', 0, 'One.', true);
  assert.deepEqual(texts(b), ['Not of it.'], 'another message after it: it is not the last');
  const c = bench();
  c.says(1000, 'b', 0, 'Two.', true);
  assert.deepEqual(c.hook(3000, 'Stop', { last_assistant_message: 'One. Two.' }).said?.id, 'b');
  assert.deepEqual(c.filed, []);
});

test('a batch that never came is told, and one that comes twice, or too late, adds nothing', () => {
  const b = bench();
  b.says(1000, 'a', 0, 'One.');
  b.says(1010, 'a', 0, 'One.');
  b.says(1100, 'a', 2, 'Three.', true);
  b.says(1110, 'a', 1, 'Two.');
  b.hook(1200, 'PreToolUse');
  assert.deepEqual(b.filed, [{ id: 'a', at: iso(1000), text: 'One.\n\n…\n\nThree.', lost: true }]);
});

test('each has its bound: what is shown of a message, what is kept of one, how many of a turn are kept, whose last says so; the next turn begins anew', () => {
  const b = bench();
  b.says(0, 'long', 0, 'x'.repeat(WORDS_LIVE + 5), true);
  assert.deepEqual([b.live[0].text.length, b.live[0].cut], [WORDS_LIVE, true]);
  b.hook(1, 'PreToolUse');
  assert.deepEqual([String(b.filed[0].text).length, b.filed[0].cut], [KEPT_CHARS, true]);
  for (let i = 1; i < KEPT_OF_TURN + 20; i++) { b.says(i * 1000, `m${i}`, 0, `${i}`, true); b.hook(i * 1000 + 1, 'PreToolUse'); }
  assert.deepEqual([b.filed.length, b.filed.at(-1)!.last, b.filed.at(-2)!.last], [KEPT_OF_TURN, true, undefined]);
  b.hook(999_000, 'Stop', { last_assistant_message: 'x' });
  b.says(1_000_000, 'next', 0, 'Again.', true);
  b.hook(1_000_001, 'PreToolUse');
  assert.equal(b.filed.at(-1)!.text, 'Again.');
});

test('a helper\'s words, and those of a conversation in the background, are not this one\'s; nor do its hooks say anything of these', () => {
  const b = bench(), other = { transcript_path: '/x/00000000-0000-4000-8000-000000000002.jsonl' }, own = { transcript_path: '/x/00000000-0000-4000-8000-000000000001.jsonl' };
  assert.equal(b.w.took(batch('h', 0, 'A helper.', true, { agent_id: 'x' })), true, 'taken, and dropped');
  b.w.took(batch('o', 0, 'Another.', true, other));
  b.w.took(batch('a', 0, 'Mine.', true, own));
  for (const more of [other, { agent_id: 'x' }]) { b.hook(1, 'PreToolUse', more); b.hook(2, 'Stop', { ...more, last_assistant_message: 'Mine.' }); }
  assert.deepEqual([b.live.map((w) => w.text), b.filed], [['Mine.'], []]);
});

test('what comes in one moment goes together; a hub that welcomes this node anew is sent all there is; one that shows none is sent nothing, live or filed', async () => {
  const b = bench();
  for (let i = 0; i < 30; i++) b.w.took(batch('a', i, `${i} `));
  assert.equal(b.sends, 1);
  b.live = [];
  b.w.again();
  assert.deepEqual([b.sends, b.live[0].text], [2, Array.from({ length: 30 }, (_, i) => `${i} `).join('')]);
  b.w.over();
  const old = bench({ shown: false });
  old.says(1000, 'a', 0, 'One.', true);
  old.hook(1001, 'PreToolUse');
  old.says(2000, 'b', 0, 'Two.', true);
  assert.deepEqual([old.hook(2001, 'Stop', { last_assistant_message: 'Two.' }), old.sends, old.filed], [{}, 0, []]);
});

test('a worker\'s session files them among its own events and names the answer in its Stop; Lysica\'s, a login\'s and a sealed one\'s tell nothing', (t) => {
  const words = { told: true, read: () => true, live: () => { live++; } };
  let live = 0;
  const w = typed(t, false, {}, undefined, { words }), kinds = () => w.events.map((e) => e.kind).filter((k) => k.startsWith('hook.') && k !== 'hook.SessionStart');
  w.hook('UserPromptSubmit', { prompt: 'go' });
  w.s.handleHook(batch('a', 0, 'First.', true));
  w.hook('PreToolUse', { tool_name: 'Read' });
  w.hook('PostToolUse', { tool_name: 'Read' });
  w.s.handleHook(batch('b', 0, 'Done.', true));
  // (The call began a moment ago, so this is told as said before it, and filed: a model answers no call that soon.)
  assert.deepEqual(kinds(), ['hook.UserPromptSubmit', 'hook.MessageDisplay', 'hook.PreToolUse', 'hook.PostToolUse', 'hook.MessageDisplay']);
  w.hook('UserPromptSubmit', { prompt: 'on' });
  w.s.words!.over();
  w.s.handleHook(batch('c', 0, 'Yes.', true));
  w.hook('Stop', { last_assistant_message: 'Yes.' });
  assert.equal((w.events.findLast((e) => e.kind === 'hook.Stop')!.data.said as { id: string }).id, 'c');
  assert.ok(live > 0);
  for (const role of ['supervisor', 'login', 'probe'] as const) assert.equal(typed(t, false, { role }, undefined, { words }).s.words, null, role);
});
