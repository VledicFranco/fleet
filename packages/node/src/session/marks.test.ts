// A message with a mark, on a session whose terminal the test draws: typed once, however often it is sent, also by a node that started since.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MARK_KEPT_MS, MENU_OPEN, SHELL_MODE } from '@fleet/protocol';
import { claude } from './box.testkit.ts';
import { Marks } from './marks.ts';
import { HANDING_OFF, KEYS_MEANWHILE } from './note.ts';
import { ASKS, BOX, rule, typed, until, type Typed } from './typed.testkit.ts';

/** As the hub asks for it (daemon/rpc.ts): with its words, or for what became of them alone; first sent `age` ms ago. */
const node = (s: Typed['s'], marks = s.marks) => ({
  send: (mark: string, text: string, age = 0, only: Parameters<typeof s.submit>[1] = undefined) => marks.once(mark, Date.now() - age, () => s.submit(text, only)), ask: (mark: string, age = 0) => marks.became(mark, Date.now() - age),
});
/** A node started now, on what one before it wrote; no key was typed there. */
const anew = (file: string) => new Marks(() => file, () => 0);
const pastes = (w: Typed, text: string) => w.written.filter((x) => x.includes(text)).length;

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
  const next = anew(file), never = () => assert.fail('typed again'), at = Date.now();
  assert.deepEqual([await next.once('m1', at, never), await next.once('m2', at, never), await next.became('m2', at), await next.became('m3', 0)], [{ accepted: true }, { unknown: true }, { unknown: true }, null]);
});

test('a file of marks that cannot be read is not one without marks: of a message sent before the node started nobody can tell, for as long as marks are kept; one sent since goes in once', async (t) => {
  for (const damaged of ['\0'.repeat(200), '', '[]', '{"marks":[{"mark":7}]}', '{"marks":[],"lost":"x"}', null]) {
    const w = typed(t, true), file = path.join(w.s.dir, 'marks.json');
    w.draw(BOX);
    await node(w.s).send('m1', 'pay the bill');
    w.hook('Stop', { last_assistant_message: 'done' });
    fs.writeFileSync(file, damaged ?? fs.readFileSync(file, 'utf8').slice(0, 30));
    await new Promise((r) => setTimeout(r, 5));
    const next = node(w.s, anew(file)), before = 1000;
    assert.deepEqual([await next.ask('m1', before), await next.send('m1', 'pay the bill', before), pastes(w, 'pay the bill')], [{ unknown: true }, { unknown: true }, 1], String(damaged));
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([await next.ask('m2'), await next.send('m2', 'and the rent'), await next.send('m2', 'and the rent', before), pastes(w, 'and the rent')], [null, { accepted: true }, { accepted: true }, 1]);
    const third = node(w.s, anew(file));
    assert.deepEqual([await next.ask('m1', before), await third.ask('m1', before), await third.ask('m2', before)], [{ unknown: true }, { unknown: true }, { accepted: true }], 'also once the file is written again');
  }
});

test('a file that another program holds for a moment is read the next time it is asked for', async (t) => {
  const w = typed(t), file = path.join(w.s.dir, 'marks.json');
  await anew(file).once('m1', 1, async () => ({ accepted: true }));
  const next = anew(file), read = mock.method(fs, 'readFileSync', () => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); });
  t.after(() => read.mock.restore());
  assert.deepEqual(await next.became('m1', 0), { unknown: true });
  read.mock.restore();
  assert.deepEqual([await next.became('m1', 0), await next.became('m2', 0)], [{ accepted: true }, null]);
});

test('keys typed into its terminal since a message was first sent refuse it as it is sent again: nothing is typed behind them, and that stays its answer', async (t) => {
  const w = typed(t, true), { send, ask } = node(w.s);
  w.draw(BOX);
  w.s.write('rm -rf bu', { human: true });
  assert.deepEqual([await send('m1', 'deploy it', 5000), await ask('m1', 5000)], [{ refused: KEYS_MEANWHILE }, { refused: KEYS_MEANWHILE }]);
  assert.deepEqual(w.written, ['rm -rf bu']);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([await send('m2', 'build it'), await send('m1', 'deploy it'), pastes(w, 'build it')], [{ accepted: true }, { refused: KEYS_MEANWHILE }, 1], 'one sent after them goes in');
});

test('a mark that cannot be written down is refused before anything is typed, and the node\'s log says which file it was; one whose answer cannot be is answered all the same', async (t) => {
  const w = typed(t), dir = path.join(w.s.dir, 'marks');
  let types = 0;
  const type = async () => { types++; return { accepted: true }; };
  fs.mkdirSync(path.join(dir, 'taken', 'by a folder'), { recursive: true });
  const blocked = anew(path.join(dir, 'taken')), at = Date.now() + 1000;
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(blocked.once('m1', at, type), /^Error: not sent: its computer could not write down that it was going to \(E[A-Z]+\)$/, 'its code alone: the system\'s own words hold the path');
  assert.ok(log.mock.calls.some(({ arguments: [line] }: { arguments: unknown[] }) => /rename/.test(String(line)) && String(line).includes(path.join(dir, 'taken'))));
  assert.deepEqual([types, await blocked.became('m1', at)], [0, null], 'sent again it can still go in');
  const file = path.join(dir, 'marks.json'), marks = anew(file);
  const full = async () => { fs.rmSync(file); fs.mkdirSync(path.join(file, 'x'), { recursive: true }); return type(); };
  assert.deepEqual([await marks.once('m1', at, full), await marks.became('m1', at), types], [{ accepted: true }, { accepted: true }, 1]);
});

test('a session that is removed while its message is typed leaves no folder behind, and marks are kept for a week', async (t) => {
  const w = typed(t), file = path.join(w.s.dir, 'x', 'marks.json');
  await anew(file).once('m1', Date.now(), async () => { fs.rmSync(path.dirname(file), { recursive: true }); return { accepted: false }; });
  assert.equal(fs.existsSync(path.dirname(file)), false);
  mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  t.after(() => mock.timers.reset());
  const marks = anew(file), once = (mark: string) => marks.once(mark, Date.now() + 1, async () => ({ accepted: true })), became = (mark: string) => marks.became(mark, 0);
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'damaged');
  await once('m1');
  mock.timers.tick(MARK_KEPT_MS - 1);
  await once('m2');
  assert.deepEqual([await became('m1'), await became('m0')], [{ accepted: true }, { unknown: true }]);
  mock.timers.tick(1);
  await once('m3');
  assert.deepEqual([await became('m1'), await became('m0'), await became('m2')], [null, null, { accepted: true }]);
});

const IT = 'build it', idle = (c: ReturnType<typeof claude>) => c.idle();
const isIdle = async (w: Typed, screen = BOX) => { w.draw(screen); await until(() => w.s.info.state === 'idle' && w.s.lastClass !== null); };
for (const [what, at, meanwhile, became, over] of [
  ['it waits in the queue of a session at work', async (t) => { const c = claude(t, { queue: true, echoMs: 60 }); await idle(c); c.turn('a report'); return c; }, null, { accepted: false, queued: true }, null],
  ['a handoff took the claude that had it away', async (t) => { const c = claude(t); await idle(c); return c; }, (s) => { s.handingOff = true; s.set({}); }, { accepted: false, cut: true }, (s) => { s.handingOff = false; }],
  ['a handoff was under way', async (t) => { const c = claude(t); await idle(c); c.s.handingOff = true; return c; }, null, { refused: HANDING_OFF }, (s) => { s.handingOff = false; }],
  ['keys came in while it waited for its turn', async (t) => { const c = claude(t); await idle(c); void c.s.submit('first'); return c; }, (s) => s.write(' and', { human: true }), { refused: KEYS_MEANWHILE }, null],
  ['a menu that no hook told of was open', async (t) => { const w = typed(t, true); await isIdle(w, `${rule}\r\n Pick one\r\n\r\n ❯ No\r\n   Yes\r\n\r\n enter to confirm · esc to cancel`); return w; }, null, { refused: MENU_OPEN }, (_, w) => (w as Typed).draw(BOX)],
  ['its box was in shell mode', async (t) => { const w = typed(t, true); await isIdle(w, BOX.replace('❯ ', '!\u00a0ls')); return w; }, null, { refused: SHELL_MODE }, (_, w) => (w as Typed).draw(BOX)],
  ['no Enter was pressed, as somebody typed behind words that go in with nobody\'s', async (t) => { const c = claude(t); await idle(c); return c; }, (s) => s.write(' wait', { human: true }), { accepted: false, reason: 'somebody typed into its prompt box before anything said that it was taken: what stands there now has to be sent or cleared, in its terminal' }, null],
] as Array<[string, (t: Parameters<typeof claude>[0]) => Promise<Pick<Typed, 's' | 'written'>>, ((s: Typed['s']) => void) | null, object, ((s: Typed['s'], w: object) => void) | null]>) {
  test(`what became of it is told under its mark whole and in the same words, while it goes in, afterwards and by a node that started since: ${what}`, async (t) => {
    const w = await at(t), { send, ask } = node(w.s), only = 'reason' in became ? { alone: true } : undefined;
    const first = send('m1', IT, 0, only), again = send('m1', IT, 0, only), asked = ask('m1');
    if (meanwhile) { await until(() => w.written.length > 0); meanwhile(w.s); }
    assert.deepEqual([await first, await again, await asked], [became, became, became]);
    over?.(w.s, w);
    const typedBy = [...w.written], next = anew(path.join(w.s.dir, 'marks.json')), never = () => assert.fail('typed again');
    assert.deepEqual([await send('m1', IT), await ask('m1'), await next.once('m1', Date.now(), never), await next.became('m1', Date.now())], [became, became, became, became]);
    assert.deepEqual(w.written, typedBy);
  });
}

test('a message of the owner\'s behind which somebody types goes in with what they typed, as any prompt of theirs, and that it was taken is what its mark says: only words of Lysica\'s and of Fleet\'s own go in with nobody\'s', async (t) => {
  const c = claude(t), { send } = node(c.s);
  await c.idle();
  const first = send('m1', IT);
  await until(() => c.written.length > 0);
  c.s.write(' and test it', { human: true });
  assert.deepEqual([await first, await send('m1', IT), c.prompts], [{ accepted: true }, { accepted: true }, [`${IT} and test it`]]);
});
