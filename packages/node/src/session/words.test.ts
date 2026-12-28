// What Claude writes in a running turn, from the hooks that bring it to what the hub is sent: live while it is written, an event once something came after it, and the answer never twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORDS_LIVE, withMore, type Words as Said } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { BOX, OVER, read, typed, until } from './typed.testkit.ts';
import { CROSS_MS, ENDED_MS, KEPT_CHARS, KEPT_OF_TURN, TOGETHER_MS, Words } from './words.ts';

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
  b.hook(4000, 'PreToolUse', { tool_use_id: '2' });
  b.says(4018, 'b', 0, 'Now I write.', true);
  assert.deepEqual(b.filed[1], { id: 'b', at: iso(4000), text: 'Now I write.' }, 'its call was told 18 ms before it');
  b.says(4300, 'c', 0, 'Done.', true);
  assert.deepEqual(b.hook(4600, 'Stop', { last_assistant_message: 'Done.' }), { said: { id: 'c', at: iso(4300) } }, 'the call has its words: these come after it');
  assert.equal(b.filed.length, 2);
});

test('as measured: the words before calls made together stand before the first of them, and those of the next message after them all', () => {
  const b = bench(), call = (name: string, ms: number, id: string) => b.hook(ms, name, { tool_use_id: id });
  call('PreToolUse', 2360, 'a'); call('PreToolUse', 2467, 'b'); call('PreToolUse', 2928, 'c');
  b.says(2942, '1', 0, 'I start all three.', true);
  call('PostToolUse', 3098, 'b'); call('PostToolUse', 4118, 'a'); call('PostToolUse', 5113, 'c');
  call('PreToolUse', 6453, 'd');
  b.says(6481, '2', 0, 'Now the last.', true);
  call('PostToolUse', 6600, 'd');
  b.says(8079, '3', 0, 'It went well.\n\n');
  b.says(8100, '3', 1, 'Nothing changed.', true);
  assert.deepEqual(b.hook(8101, 'Stop', { last_assistant_message: 'It went well.\n\nNothing changed.' }), { said: { id: '3', at: iso(8079) } });
  assert.deepEqual(b.filed.map((d) => [d.id, d.at]), [['1', iso(2360)], ['2', iso(6453)]]);
  // A call that ends at once, as one that sends a helper to the background does, ended before its words came.
  const c = bench();
  c.hook(5659, 'PreToolUse', { tool_use_id: 'a' }); c.hook(5721, 'PostToolUse', { tool_use_id: 'a' });
  c.says(5766, '1', 0, 'I send a helper.', true);
  c.says(7712, '2', 0, 'It is on its way.', true);
  assert.deepEqual([c.filed.map((d) => d.at), c.hook(7720, 'Stop', { last_assistant_message: 'It is on its way.' }).said?.at], [[iso(5659)], iso(7712)]);
});

test('words come after a call that ended a while ago, or that never said it ended, and before a later one that has none before it', () => {
  const at = (...calls: Array<[began: number, ended?: number]>) => (words: number) => {
    const b = bench();
    calls.forEach(([began], i) => { b.hook(began, 'PreToolUse', { tool_use_id: `${i}` }); });
    calls.forEach(([, ended], i) => { if (ended) b.hook(ended, 'PostToolUseFailure', { tool_use_id: `${i}` }); });
    b.says(words, 'a', 0, 'So.', true);
    return b.hook(words + 1, 'StopFailure') && b.filed[0].at;
  };
  assert.deepEqual([ENDED_MS, ENDED_MS + 1].map((ms) => at([0, 40])(40 + ms)), [iso(0), iso(40 + ENDED_MS + 1)], 'it ended');
  assert.equal(at([0, 40], [10])(700), iso(0), 'one of them is open yet');
  for (const [ms, place] of [[ENDED_MS, 0], [ENDED_MS + 1, 40 + ENDED_MS + 1]]) {
    const b = bench();
    b.hook(0, 'PreToolUse', { tool_use_id: '1' }); b.hook(40, 'PostToolUse', { tool_use_id: '1' }); b.hook(40 + ms, 'PreToolUse', { tool_use_id: '2' });
    b.says(50 + ms, 'a', 0, 'So.', true);
    assert.equal(b.filed[0].at, iso(place), 'one that waited for the one before is of the same message; one that began later is not');
  }
  // Between two calls of one message: the first has the words before it.
  const b = bench();
  b.says(1000, 'a', 0, 'First.', true); b.hook(1005, 'PreToolUse', { tool_use_id: '1' });
  b.hook(1300, 'PreToolUse', { tool_use_id: '2' }); b.says(1310, 'b', 0, 'Then.', true);
  assert.deepEqual(b.filed.map((d) => d.at), [iso(1000), iso(1300)]);
});

test('as measured: a call\'s hook comes as what it is given is written, seconds before the words before it and before the next call of the same message', () => {
  const b = bench(), call = (name: string, ms: number, id: string) => b.hook(ms, name, { tool_use_id: id });
  call('PreToolUse', 4984, 'a'); call('PreToolUse', 7761, 'b');
  b.says(7810, '1', 0, 'I send both helpers.', true);
  call('PostToolUse', 7833, 'a'); call('PostToolUse', 7834, 'b');
  b.says(8582, '2', 0, 'Done.', true);
  assert.deepEqual([b.filed.map((d) => d.at), b.hook(8582, 'Stop', { last_assistant_message: 'Done.' }).said?.at], [[iso(4984)], iso(8582)]);
  const c = bench();
  c.hook(7070, 'PreToolUse', { tool_use_id: 'a' }); c.says(12_674, '1', 0, 'I write both texts.', true); c.hook(12_680, 'PostToolUse', { tool_use_id: 'a' });
  c.hook(12_693, 'PreToolUse', { tool_use_id: 'b' }); c.hook(12_705, 'PostToolUse', { tool_use_id: 'b' });
  c.says(13_400, '2', 0, 'Done.', true);
  assert.deepEqual([c.filed.map((d) => d.at), c.hook(13_405, 'Stop', { last_assistant_message: 'Done.' }).said?.at], [[iso(7070)], iso(13_400)]);
});

test('calls without a word, one after the other, are each a message of its own: what is said next stands after all that ended, also where they follow each other closely', () => {
  for (const [calls, words, place] of [
    [[[4596, 4619], [5876, 5900], [7010, 7028]], 8602, 8602], // (as measured)
    [[[1000, 1040], [1850, 1890], [2700, 2740], [3550, 3590], [4400]], 4412, 4400],
  ] as Array<[number[][], number, number]>) {
    const b = bench();
    calls.forEach(([began, ended], i) => { b.hook(began, 'PreToolUse', { tool_use_id: `${i}` }); if (ended) b.hook(ended, 'PostToolUse', { tool_use_id: `${i}` }); });
    b.says(words, 'a', 0, 'So.', true);
    b.w.over();
    assert.equal(b.filed[0].at, iso(place));
  }
});

test('a call that was refused never says that it ended: that all which were made together are over does, and later words stand under it, and not above a later call; a helper\'s say nothing of these', () => {
  const at = (more: object | null, next?: number) => {
    const b = bench();
    b.hook(1000, 'PreToolUse', { tool_use_id: 'a' }); b.hook(1010, 'PreToolUse', { tool_use_id: 'b' }); b.hook(1050, 'PostToolUse', { tool_use_id: 'b' });
    if (more) assert.equal(b.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }, { tool_use_id: 'b' }], ...more }, T + 1060), true, 'no event of its own');
    if (next) b.hook(next, 'PreToolUse', { tool_use_id: 'c' });
    b.says(2500, 'w', 0, 'So.', true);
    b.w.over();
    return b.filed[0].at;
  };
  assert.deepEqual([at({}), at({}, 2490), at({ agent_id: 'x' }), at({ tool_calls: [{ tool_use_id: 'z' }] }), at({ tool_calls: undefined }), at(null)], [iso(2500), iso(2490), iso(1000), iso(1000), iso(1000), iso(1000)]);
  // Words can come after it, too, by as much as after the end of a call.
  const b = bench();
  b.hook(1000, 'PreToolUse', { tool_use_id: 'a' });
  b.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }] }, T + 1010);
  b.says(1050, 'w', 0, 'I try.', true);
  assert.equal(b.filed[0].at, iso(1000));
});

test('as measured: the first of two reads can end before the next of its message is written; the hook that all of a message are over names them, and its sentence stands before the first', () => {
  /** Each call: when it began, and when it ended (0: never, it was refused). */
  const run = (calls: number[][], words: number, over: number) => {
    const b = bench(), hooks = calls.flatMap(([began, ended], i) => [[began, 'PreToolUse', `${i}`], ...(ended ? [[ended, 'PostToolUse', `${i}`]] : [])] as Array<[number, string, string]>);
    for (const [ms, name, tool_use_id] of [...hooks, [words, '', ''] as [number, string, string]].sort((x, y) => x[0] - y[0])) if (name) b.hook(ms, name, { tool_use_id }); else b.says(ms, 'a', 0, 'I read them.', true);
    const soon = b.filed.map((d) => d.at);
    b.w.took({ hook_event_name: 'PostToolBatch', tool_calls: calls.map((_, i) => ({ tool_use_id: `${i}` })) }, T + over);
    assert.ok(b.filed.every((d) => d.id === 'a' && d.text === 'I read them.'));
    b.says(over + 1200, 'z', 0, 'I read them.', true);
    assert.deepEqual(b.hook(over + 1210, 'Stop', { last_assistant_message: 'I read them.' }), { said: { id: 'z', at: iso(over + 1200) } }, 'the answer is the later one, also in the same words');
    return [soon, b.filed.slice(soon.length).map((d) => d.at)];
  };
  assert.deepEqual(run([[2156, 2382], [2574, 2725]], 2586, 2744), [[iso(2156)], []], 'as it was seen: right at once, and told once');
  assert.deepEqual(run([[2156, 2382], [3882, 4033]], 3894, 4052), [[iso(3882)], [iso(2156)]], 'the second 1.5 s after the end of the first');
  assert.deepEqual(run([[2156, 2382], [5000, 5100], [7000, 7100]], 7010, 7120), [[iso(7000)], [iso(2156)]], 'three, the first two over long before');
  assert.deepEqual(run([[4614, 0], [5022, 5049]], 5031, 5061), [[iso(4614)], []], 'the first was refused, as seen');
  assert.deepEqual(run([[1000, 1100], [2000, 2100]], 2900, 2905), [[], [iso(1000)]], 'the words so late that they seemed to be new');
});

test('the end of one message\'s calls says nothing of the next: a refused call without words, then a sentence with its own', () => {
  const b = bench(), over = (ms: number, ...ids: string[]) => b.w.took({ hook_event_name: 'PostToolBatch', tool_calls: ids.map((tool_use_id) => ({ tool_use_id })) }, T + ms);
  b.hook(1648, 'PreToolUse', { tool_use_id: 'a' }); over(1666, 'a');
  b.hook(3172, 'PreToolUse', { tool_use_id: 'b' }); b.says(3181, 'w', 0, 'It was refused.', true); b.hook(3293, 'PostToolUse', { tool_use_id: 'b' }); over(3305, 'b');
  assert.deepEqual(b.filed.map((d) => d.at), [iso(3172)]);
  // It can be told after the next message's first call, whose words come later still.
  const d = bench();
  d.hook(1648, 'PreToolUse', { tool_use_id: 'a' }); d.hook(3000, 'PreToolUse', { tool_use_id: 'b' });
  d.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }] }, T + 3005);
  d.says(5000, 'w', 0, 'It was refused.', true);
  assert.deepEqual(d.filed.map((x) => x.at), [iso(3000)]);
  for (const [ended, places] of [[1100, [3000]], [0, [1000, 3000]]] as Array<[number, number[]]>) {
    const f = bench();
    f.hook(1000, 'PreToolUse', { tool_use_id: 'a' }); if (ended) f.hook(ended, 'PostToolUse', { tool_use_id: 'a' });
    f.hook(3000, 'PreToolUse', { tool_use_id: 'b' }); f.says(3002, 'w', 0, 'So.', true);
    for (const [ms, id] of [[3005, 'a'], [3100, 'b']] as const) f.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: id }] }, T + ms);
    assert.deepEqual(f.filed.map((x) => x.at), places.map(iso), 'the words of the next message are its own');
  }
  // One that was refused and that nothing names is over once a later message is.
  const e = bench();
  e.hook(1000, 'PreToolUse', { tool_use_id: 'lost' }); e.hook(3000, 'PreToolUse', { tool_use_id: 'a' }); e.hook(3050, 'PostToolUse', { tool_use_id: 'a' });
  e.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }] }, T + 3060);
  e.hook(5000, 'PreToolUse', { tool_use_id: 'b' }); e.says(5010, 'w', 0, 'So.', true);
  assert.deepEqual(e.filed.map((x) => x.at), [iso(5000)]);
  // One whose end was never told does not take the place of those that are named.
  const c = bench();
  c.hook(1000, 'PreToolUse', { tool_use_id: 'lost' }); c.says(1010, 'v', 0, 'Before it.', true);
  c.hook(3000, 'PreToolUse', { tool_use_id: 'a' }); c.hook(3050, 'PostToolUse', { tool_use_id: 'a' }); c.hook(4000, 'PreToolUse', { tool_use_id: 'b' }); c.says(4010, 'w', 0, 'Both.', true);
  c.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }, { tool_use_id: 'b' }] }, T + 4100);
  assert.deepEqual(c.filed.map((d) => [d.text, d.at]), [['Before it.', iso(1000)], ['Both.', iso(4000)], ['Both.', iso(3000)]]);
});

test('a sentence that stood before its calls leaves one between two of them where it is; the words of a quick call can come after its message is over, before the first it names', () => {
  const b = bench(), over = (w: Words, ms: number) => w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }, { tool_use_id: 'b' }] }, T + ms);
  b.says(1000, '1', 0, 'First.', true); b.hook(1005, 'PreToolUse', { tool_use_id: 'a' }); b.hook(1050, 'PostToolUse', { tool_use_id: 'a' });
  b.hook(2000, 'PreToolUse', { tool_use_id: 'b' }); b.says(2010, '2', 0, 'Then.', true); over(b.w, 2100);
  assert.deepEqual(b.filed.map((d) => d.at), [iso(1000), iso(2000)]);
  b.says(2130, '3', 0, 'And.', true); b.w.over();
  assert.equal(b.filed[2].at, iso(2130), 'nor does one behind them stand above');
  const c = bench();
  c.hook(1000, 'PreToolUse', { tool_use_id: 'a' }); c.hook(1050, 'PostToolUse', { tool_use_id: 'a' }); c.hook(2000, 'PreToolUse', { tool_use_id: 'b' }); c.hook(2030, 'PostToolUse', { tool_use_id: 'b' });
  over(c.w, 2045); c.says(2075, 'w', 0, 'So.', true);
  assert.deepEqual(c.filed.map((d) => d.at), [iso(1000)]);
});

test('what was said before the calls of a message were over is no answer, and gives the next message no words; what ends a turn ends what its calls say', () => {
  const b = bench(), over = (x: ReturnType<typeof bench>, ms: number, ...ids: string[]) => x.w.took({ hook_event_name: 'PostToolBatch', tool_calls: ids.map((tool_use_id) => ({ tool_use_id })) }, T + ms);
  const read = (x: ReturnType<typeof bench>, id: string, began: number, ended: number) => { x.hook(began, 'PreToolUse', { tool_use_id: id }); x.hook(ended, 'PostToolUse', { tool_use_id: id }); };
  read(b, 'a', 1000, 1100); b.says(1500, '1', 0, 'Done.', true); over(b, 1510, 'a');
  assert.deepEqual(b.filed.map((d) => d.at), [iso(1000)], 'kept at once');
  read(b, 'b', 3000, 3100); read(b, 'c', 4000, 4100); b.says(4110, '2', 0, 'Done.', true); over(b, 4120, 'b', 'c');
  assert.deepEqual(b.filed.slice(1).map((d) => d.at), [iso(4000), iso(3000)]);
  assert.deepEqual(b.hook(6000, 'Stop', { last_assistant_message: 'Done.' }), {}, 'the words of the answer have yet to come');
  const c = bench();
  read(c, 'a', 1000, 1100); c.hook(1500, 'UserPromptSubmit'); c.says(1600, '1', 0, 'So.', true); over(c, 1700, 'a');
  c.w.again();
  assert.deepEqual([c.live.map((w) => w.at), c.filed], [[iso(1600)], []]);
});

test('a sentence that is still written as its calls are over moves live, whole, and is no answer, though its last batch never comes and the answer says it again', () => {
  const b = bench();
  b.hook(1000, 'PreToolUse', { tool_use_id: 'a' }); b.hook(1050, 'PostToolUse', { tool_use_id: 'a' }); b.hook(2000, 'PreToolUse', { tool_use_id: 'b' });
  b.says(2010, 'w', 0, 'I look.\n\n');
  assert.equal(b.live[0].at, iso(2000));
  b.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }, { tool_use_id: 'b' }] }, T + 2100);
  assert.deepEqual(b.live, [{ id: 'w', at: iso(1000), text: 'I look.\n\n' }]);
  const c = bench();
  c.hook(1000, 'PreToolUse', { tool_use_id: 'a' }); c.hook(1050, 'PostToolUse', { tool_use_id: 'a' }); c.says(1500, 'w', 0, 'I look.');
  c.w.took({ hook_event_name: 'PostToolBatch', tool_calls: [{ tool_use_id: 'a' }] }, T + 1510);
  c.says(1520, 'w', 1, ' And.', true);
  assert.deepEqual(c.filed.map((d) => [d.at, d.text]), [[iso(1000), 'I look. And.']], 'kept as it ends');
  assert.deepEqual(b.hook(4000, 'Stop', { last_assistant_message: 'I look. Done.' }), {});
  assert.deepEqual(b.filed, [{ id: 'w', at: iso(1000), text: 'I look.\n\n', stopped: true }]);
});

test('the last words of an answer that come after the next prompt too are known by the prompt they were on; the next turn may say the same', () => {
  const b = bench(), of = (prompt_id: string) => ({ prompt_id });
  b.hook(0, 'UserPromptSubmit', of('1'));
  b.hook(5000, 'Stop', { last_assistant_message: 'Done.', ...of('1') });
  b.hook(5004, 'UserPromptSubmit', of('2'));
  b.w.took(batch('a', 0, 'Done.', true, of('1')), T + 5006);
  b.w.again();
  assert.deepEqual([b.sends, b.filed], [0, []]);
  b.w.took(batch('b', 0, 'Done.', true, of('2')), T + 6000);
  b.w.again();
  assert.deepEqual(b.live.map((w) => w.id), ['b']);
  const c = bench();
  c.hook(5000, 'Stop', { last_assistant_message: 'Done.', ...of('1') });
  c.hook(5004, 'UserPromptSubmit', of('2'));
  c.says(6000, 'c', 0, 'Done.', true);
  c.w.again();
  assert.deepEqual(c.live.map((w) => w.id), ['c'], 'words that do not say which prompt they are on are kept');
});

test('where all of an answer had come, a turn that goes on without a prompt may say some of it again at once', () => {
  const b = bench();
  b.says(4000, 'a', 0, 'I look at it. OK.', true);
  b.hook(5000, 'Stop', { last_assistant_message: 'I look at it. OK.' });
  b.says(6500, 'b', 0, 'OK.\n\n');
  b.w.again();
  assert.deepEqual(b.live.map((w) => w.id), ['a', 'b']);
});

test('a turn is told as over before the last words of its answer come: they neither stay as words, nor begin a message, nor stand twice', () => {
  for (const first of [true, false]) {
    const b = bench(), stop = () => b.hook(5200, 'Stop', { last_assistant_message: 'One.\n\nTwo.' });
    b.says(1000, 'a', 0, 'One.\n\n');
    if (first) b.says(5200, 'a', 1, 'Two.', true);
    assert.deepEqual(stop(), { said: { id: 'a', at: iso(1000) } });
    const sends = b.sends;
    if (!first) b.says(5200, 'a', 1, 'Two.', true);
    b.w.again();
    b.hook(9000, 'UserPromptSubmit');
    assert.deepEqual([b.sends, b.filed], [sends, []], first ? 'the words first' : 'the end first');
  }
  // None of it had come, and a sentence of before stands there yet: that is not the answer.
  const b = bench();
  b.says(1000, 'a', 0, 'Not of it.', true);
  assert.deepEqual(b.hook(5200, 'Stop', { last_assistant_message: '**One.**\n\nTwo.' }), {});
  const sends = b.sends;
  b.says(5201, 'b', 0, '**One.**\n\n');
  b.says(5202, 'b', 1, 'Two.', true);
  b.w.again();
  assert.deepEqual([b.sends, texts(b)], [sends, ['Not of it.']]);
  b.says(5200 + CROSS_MS + 1, 'c', 0, 'One.', true);
  b.w.again();
  assert.equal(b.live.at(-1)!.id, 'c', 'a turn that goes on by itself says something new');
  b.hook(9000, 'Stop', { last_assistant_message: 'One.' });
  b.hook(9100, 'UserPromptSubmit');
  b.says(9200, 'd', 0, 'One.', true);
  b.w.again();
  assert.equal(b.live.at(-1)!.id, 'd', 'the next turn may answer in the same words');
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

test('an answer that was filed, as a call that ended just before it seemed to come after it, is named by the end of its turn, where it was said; so is one that waits for its last batch', () => {
  const b = bench();
  b.hook(1000, 'PreToolUse', { tool_use_id: '1' });
  b.hook(1020, 'PostToolUse', { tool_use_id: '1' });
  b.says(1100, 'a', 0, '**Done.**', true);
  assert.deepEqual(b.filed.map((d) => d.at), [iso(1000)]);
  assert.deepEqual(b.hook(1105, 'Stop', { last_assistant_message: 'Done.' }), { said: { id: 'a', at: iso(1100) } });
  assert.equal(b.filed.length, 1);
  b.hook(2000, 'UserPromptSubmit');
  assert.deepEqual(b.hook(5000, 'Stop', { last_assistant_message: 'Done.' }), {}, 'the next turn answers in the same words, which did not come: they are not the last one\'s');
  const c = bench();
  c.hook(1000, 'PreToolUse', { tool_use_id: '1' });
  c.hook(1020, 'PostToolUse', { tool_use_id: '1' });
  c.says(1100, 'a', 0, 'One.\n\n');
  assert.deepEqual([c.hook(1105, 'Stop', { last_assistant_message: 'One.\n\nTwo.' }), c.filed], [{ said: { id: 'a', at: iso(1100) } }, []]);
});

test('a sentence whose last batch never came is no answer: it is filed, and says that it may be cut short', () => {
  for (const answer of ['Done.', 'I look at the calendar. It is done.']) {
    const b = bench();
    b.says(1000, 'a', 0, 'I look at the calendar.');
    b.hook(1005, 'PreToolUse', { tool_use_id: '1' });
    b.hook(1100, 'PostToolUse', { tool_use_id: '1' });
    assert.deepEqual(b.hook(4000, 'Stop', { last_assistant_message: answer }), {});
    assert.deepEqual(b.filed, [{ id: 'a', at: iso(1000), text: 'I look at the calendar.', stopped: true }]);
  }
});

test('a prompt that is taken in the middle of a message files what there is of it; as it goes on it is live again, whole, under that prompt', async () => {
  const b = bench();
  b.says(1000, 'a', 0, 'Half');
  b.hook(1500, 'UserPromptSubmit');
  assert.deepEqual(b.filed, [{ id: 'a', at: iso(1000), text: 'Half', stopped: true }]);
  b.live = [];
  b.says(2000, 'a', 1, ' and the rest.', true);
  await sleep(TOGETHER_MS + 50);
  assert.deepEqual(b.live, [{ id: 'a', at: iso(2000), text: 'Half and the rest.' }]);
  assert.deepEqual([b.hook(2005, 'Stop', { last_assistant_message: 'Half and the rest.' }), b.filed.length], [{ said: { id: 'a', at: iso(2000) } }, 1]);
  const c = bench();
  c.says(1000, 'a', 0, 'Half');
  c.hook(1500, 'UserPromptSubmit');
  c.says(2000, 'b', 0, 'Another.', true);
  c.says(2001, 'a', 1, ' more');
  c.w.again();
  assert.deepEqual([texts(c), c.live.map((w) => w.id)], [['Half'], ['a', 'b']], 'once another began, it is over');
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
  b.says(990_000, 'over', 0, 'Kept by nobody.', true);
  b.w.again();
  assert.equal(b.live.at(-1)!.id, 'over');
  b.hook(990_001, 'PreToolUse');
  assert.ok(!b.live.some((w) => w.id === 'over'), 'the pages are told that it is gone');
  b.hook(999_000, 'Stop', { last_assistant_message: 'x' });
  b.says(1_000_000, 'next', 0, 'Again.', true);
  b.hook(1_000_001, 'PreToolUse');
  assert.equal(b.filed.at(-1)!.text, 'Again.');
});

test('of a turn no more messages are kept than its bound where each is put in its right place later: each of them is an event once more then, and no more than that', () => {
  const b = bench(), call = (ms: number, name: string, tool_use_id: string) => b.hook(ms, name, { tool_use_id }), late = ENDED_MS + 100;
  const over = (ms: number, ...ids: string[]) => b.w.took({ hook_event_name: 'PostToolBatch', tool_calls: ids.map((tool_use_id) => ({ tool_use_id })) }, T + ms);
  for (let i = 0, ms = 0; i < KEPT_OF_TURN + 20; i++, ms += 5000) {
    call(ms, 'PreToolUse', `${i}a`); call(ms + 10, 'PostToolUse', `${i}a`); call(ms + late, 'PreToolUse', `${i}b`);
    b.says(ms + late + 10, `${i}`, 0, 'x', true); over(ms + late + 50, `${i}a`, `${i}b`);
  }
  call(1, 'PreToolUse', 'back'); over(2, 'back'); // its computer's clock was set back: all of them came since this call, by it
  const each = [...Map.groupBy(b.filed, (d) => d.id)].map(([id, x]) => x.length === 2 && x[1].at === iso(5000 * Number(id)) && x.every((d) => d.last === (Number(id) === KEPT_OF_TURN - 1 || undefined)));
  assert.deepEqual([each.length, b.filed.length, each.every(Boolean)], [KEPT_OF_TURN, 2 * KEPT_OF_TURN, true]);
});

test('a helper\'s words, and those of a conversation in the background, are not this one\'s; nor do its hooks say anything of these', () => {
  const b = bench(), other = { transcript_path: '/x/00000000-0000-4000-8000-000000000002.jsonl' }, own = { transcript_path: '/x/00000000-0000-4000-8000-000000000001.jsonl' };
  assert.equal(b.w.took(batch('h', 0, 'A helper.', true, { agent_id: 'x' })), true, 'taken, and dropped');
  b.w.took(batch('o', 0, 'Another.', true, other));
  b.w.took(batch('a', 0, 'Mine.', true, own));
  for (const more of [other, { agent_id: 'x' }]) {
    assert.deepEqual(b.hook(1, 'PreToolUse', more), {});
    for (const end of ['Stop', 'StopFailure', 'UserPromptSubmit']) assert.deepEqual(b.hook(2, end, { ...more, last_assistant_message: 'Mine.' }), { aside: true }, 'its event says that it ends no turn of this one');
  }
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
  assert.deepEqual(kinds(), ['hook.UserPromptSubmit', 'hook.MessageDisplay', 'hook.PreToolUse', 'hook.PostToolUse'], 'the last may be the answer yet');
  w.hook('UserPromptSubmit', { prompt: 'on' });
  assert.deepEqual(kinds().slice(4), ['hook.MessageDisplay', 'hook.UserPromptSubmit']);
  w.s.handleHook(batch('c', 0, 'Yes.', true));
  w.hook('Stop', { last_assistant_message: 'Yes.' });
  assert.equal((w.events.findLast((e) => e.kind === 'hook.Stop')!.data.said as { id: string }).id, 'c');
  assert.ok(live > 0);
  for (const role of ['supervisor', 'login', 'probe'] as const) assert.equal(typed(t, false, { role }, undefined, { words }).s.words, null, role);
});

test('words that somebody stopped with Esc say that they may have been cut short, also under an offer that comes over the prompt box; what Claude goes on to write takes that back', async (t) => {
  let live: readonly Said[] = [];
  const w = typed(t, false, {}, undefined, { words: { told: true, read: () => true, live: (_, said) => { live = withMore(live, said); } } }), WORKS = `⏺ One.\r\n\r\n✻ Baking… (3s · esc to interrupt)\r\n\r\n${BOX}`;
  w.hook('UserPromptSubmit', { prompt: 'go' });
  w.s.handleHook(batch('a', 0, 'One.\n\n'));
  w.draw(WORKS);
  await read(w);
  assert.equal(live[0].stopped, undefined);
  w.s.interrupt();
  w.draw(WORKS.replace('3s', '4s'));
  await read(w);
  assert.equal(live[0].stopped, undefined, 'its screen says that it works');
  w.draw(OVER);
  assert.ok(await until(() => live[0].stopped === true).then(() => live[0].stopped));
  assert.deepEqual([live[0].text, w.s.info.state], ['One.\n\n', 'busy']);
  w.s.handleHook(batch('a', 1, 'Two.'));
  await until(() => live[0].text.endsWith('Two.'));
  assert.deepEqual([live[0].text, live[0].stopped], ['One.\n\nTwo.', undefined]);
  w.hook('UserPromptSubmit', { prompt: 'on' });
  const filed = w.events.filter((e) => e.kind === 'hook.MessageDisplay');
  assert.deepEqual(filed.map((e) => [e.data.text, e.data.stopped]), [['One.\n\nTwo.', true]]);
});
