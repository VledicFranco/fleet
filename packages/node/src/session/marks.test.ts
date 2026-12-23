// A message with a mark, on a session whose terminal the test draws: typed once, however often it is sent, also by a node that started since.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MARK_KEPT_MS } from '@fleet/protocol';
import { Marks } from './marks.ts';
import { ASKS, BOX, typed } from './typed.testkit.ts';

/** As the hub asks for it (daemon/rpc.ts): with its words, or for what became of them alone. */
const node = (s: ReturnType<typeof typed>['s']) => ({ send: (mark: string, text: string) => s.marks.once(mark, () => s.submit(text)), ask: (mark: string) => s.marks.became(mark) });
const pastes = (w: ReturnType<typeof typed>, text: string) => w.written.filter((x) => x.includes(text)).length;

test('sent again while it is typed, and after: typed once, and each time the first one\'s answer', async (t) => {
  const w = typed(t, true), { send, ask } = node(w.s);
  w.draw(BOX);
  assert.equal(await ask('m1'), null, 'none came');
  const first = send('m1', 'build it'), again = send('m1', 'build it'), asked = ask('m1');
  assert.deepEqual([await first, await again, await asked], [{ accepted: true }, { accepted: true }, { accepted: true }]);
  w.hook('Stop', { last_assistant_message: 'done' });
  assert.deepEqual([await send('m1', 'build it'), await ask('m1'), pastes(w, 'build it')], [{ accepted: true }, { accepted: true }, 1]);
  assert.deepEqual(await send('m2', 'build it'), { accepted: true });
  assert.equal(pastes(w, 'build it'), 2, 'the same words with a mark of their own are another message');
});

test('refused with nothing typed it stays refused, in the same words, though it would go in by now', async (t) => {
  const w = typed(t, true), { send, ask } = node(w.s);
  w.hook('UserPromptSubmit', { prompt: 'write it' });
  w.hook('PermissionRequest', ASKS);
  const refused = await send('m1', 'then the tests') as { refused: string };
  assert.match(refused.refused, /^It asks for a permission/);
  w.hook('PostToolUse', ASKS);
  w.hook('Stop', { last_assistant_message: 'done' });
  w.draw(BOX);
  assert.deepEqual([await send('m1', 'then the tests'), await ask('m1'), w.written], [refused, refused, []]);
});

test('a node that starts again answers as the one before it did, and types nothing twice; of a message that one had in its hands nobody can tell', async (t) => {
  const w = typed(t, true), { send } = node(w.s);
  w.draw(BOX);
  await send('m1', 'build it');
  void send('m2', 'and test it'); // the node ends before this is known
  const file = path.join(w.s.dir, 'marks.json'), text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /build|test it/, 'no words');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const next = new Marks(() => file), never = () => assert.fail('typed again');
  assert.deepEqual([await next.once('m1', never), await next.once('m2', never), await next.became('m2'), await next.became('m3')], [{ accepted: true }, { unknown: true }, { unknown: true }, null]);
});

test('a mark that cannot be written down is refused before anything is typed; one whose answer cannot be is answered all the same', async (t) => {
  const w = typed(t), dir = path.join(w.s.dir, 'marks');
  let types = 0;
  const type = async () => { types++; return { accepted: true }; };
  fs.mkdirSync(path.join(dir, 'taken', 'by a folder'), { recursive: true });
  const blocked = new Marks(() => path.join(dir, 'taken'));
  await assert.rejects(blocked.once('m1', type));
  assert.deepEqual([types, await blocked.became('m1')], [0, null], 'sent again it can still go in');
  const file = path.join(dir, 'marks.json'), marks = new Marks(() => file);
  const full = async () => { fs.rmSync(file); fs.mkdirSync(path.join(file, 'x'), { recursive: true }); return type(); };
  assert.deepEqual([await marks.once('m1', full), await marks.became('m1'), types], [{ accepted: true }, { accepted: true }, 1]);
});

test('a session that is removed while its message is typed leaves no folder behind, and marks are kept for a week', async (t) => {
  const w = typed(t), file = path.join(w.s.dir, 'x', 'marks.json');
  await new Marks(() => file).once('m1', async () => { fs.rmSync(path.dirname(file), { recursive: true }); return { accepted: false }; });
  assert.equal(fs.existsSync(path.dirname(file)), false);
  mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  t.after(() => mock.timers.reset());
  const marks = new Marks(() => file), once = (mark: string) => marks.once(mark, async () => ({ accepted: true }));
  await once('m1');
  mock.timers.tick(MARK_KEPT_MS - 1);
  await once('m2');
  assert.deepEqual(await marks.became('m1'), { accepted: true });
  mock.timers.tick(1);
  await once('m3');
  assert.deepEqual([await marks.became('m1'), await marks.became('m2')], [null, { accepted: true }]);
});
