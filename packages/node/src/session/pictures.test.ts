// The owner's pictures on their computer: what comes in pieces, what is kept and for how long, and the message they go with, on a session
// whose terminal the test draws. As the node's RPCs have it, which is how a hub asks for it.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bracketedPaste, KEYS, NO_PICTURE, PICTURE_MAX, PICTURE_UNSENT_MS, RpcMethods, SHELL_MODE } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { dropLeftovers, Pictures, takePiece, typePictured } from './pictures.ts';
import { ASKS, BOX, dialog, holds, read, typed, until, type Typed } from './typed.testkit.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('one')]), JPG = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
const idOf = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 32);
/** As the hub asks for it: what it says is checked first (daemon/rpc.ts). */
const call = async <R>(w: Typed, method: 'session.picture' | 'session.pictured', does: (s: Typed['s'], p: never) => R | Promise<R>, p: object): Promise<R> => does(w.s, RpcMethods[method].parse({ sessionId: w.s.id, ...p }) as never);
const piece = (w: Typed, b: Buffer, from = 0, to = b.length, more: object = {}) => call(w, 'session.picture', takePiece, { id: idOf(b), size: b.length, from, data: b.subarray(from, to).toString('base64'), ...more });
const send = (w: Typed, mark: string, text: string, ...pictures: Buffer[]) => call(w, 'session.pictured', typePictured, { mark, age: 0, text, pictures: pictures.map(idOf) });
const dirOf = (w: Typed) => path.join(w.s.dir, 'pictures');
const files = (w: Typed) => (fs.existsSync(dirOf(w)) ? fs.readdirSync(dirOf(w)).sort() : []);
const pastes = (w: Typed) => w.written.filter((x) => x.startsWith('\x1b[200~')).map((x) => x.slice(6, -6));

/** What the node's own log is told from here on. */
const logOf = (t: TestContext) => { const log: string[] = []; t.mock.method(console, 'error', (line: string) => { log.push(line); }); return log; };

test('a picture comes in pieces, each where the last one ended, and is kept whole, named by its bytes, for its user alone', async (t) => {
  const w = typed(t);
  assert.deepEqual(await piece(w, PNG, 0, 4), { got: 4, done: false });
  assert.deepEqual(await piece(w, PNG, 0, 4), { got: 4, done: false }, 'sent twice, for its answer was lost: it goes on from where it is');
  assert.deepEqual(await piece(w, PNG, 7), { got: 4, done: false }, 'a piece that is not the next one adds nothing');
  assert.deepEqual(await piece(w, PNG, 4), { got: PNG.length, done: true });
  assert.deepEqual(await piece(w, PNG), { got: PNG.length, done: true }, 'the same one again');
  assert.deepEqual(files(w), [`new-${idOf(PNG)}.png`]);
  const file = path.join(dirOf(w), files(w)[0]);
  assert.deepEqual(fs.readFileSync(file), PNG);
  if (process.platform !== 'win32') assert.deepEqual([fs.statSync(dirOf(w)).mode & 0o777, fs.statSync(file).mode & 0o777], [0o700, 0o600]);
});

test('what is no picture, is not what its id says, is too large, or is for one that is no worker is refused, and nothing of it stays', async (t) => {
  const w = typed(t), html = Buffer.from('<html>x.png</html>');
  await assert.rejects(piece(w, html), new RegExp(NO_PICTURE));
  await assert.rejects(piece(w, PNG, 0, PNG.length, { id: idOf(JPG) }), /^Error: It is not the image that was sent/);
  await assert.rejects(piece(w, PNG, 0, PNG.length, { size: PNG.length - 1 }), /^Error: It is not the image that was sent/);
  await assert.rejects(piece(w, PNG, 0, PNG.length, { size: PICTURE_MAX + 1 }), /too_big/);
  for (const id of ['../../../x', `${idOf(PNG)}/..`, '']) await assert.rejects(piece(w, PNG, 0, PNG.length, { id }), /invalid_string|Invalid/, id);
  assert.deepEqual(files(w), []);
  for (const role of ['supervisor', 'login'] as const) {
    const other = typed(t, true, { role });
    await assert.rejects(piece(other, PNG), /only a worker takes images/);
    await assert.rejects(send(other, 'm', 'look', PNG), /only a worker takes images/);
    assert.deepEqual([files(other), other.written], [[], []]);
  }
});

test('a message with pictures: their paths in a paste of their own, then its words on a line of theirs, and one Enter; its answer has their sizes', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG); await piece(w, JPG);
  // Words that end as a picture's path does stay words.
  const words = 'what is wrong here?\nsee /tmp/none.png';
  assert.deepEqual(await send(w, 'm1', words, PNG, JPG), { accepted: true, pictures: [PNG.length, JPG.length] });
  const at = (name: string) => path.join(path.resolve(dirOf(w)), name);
  assert.deepEqual(w.written, [bracketedPaste(`${at(`${idOf(PNG)}.png`)}\n${at(`${idOf(JPG)}.jpg`)}`), bracketedPaste(`\n${words}`), KEYS.enter]);
  assert.deepEqual(files(w), [`${idOf(JPG)}.jpg`, `${idOf(PNG)}.png`].sort());
  assert.deepEqual(await send(w, 'm1', words, PNG, JPG), { accepted: true, pictures: [PNG.length, JPG.length] }, 'sent again, as its answer was lost');
  assert.deepEqual(await w.s.marks.became('m1', Date.now()), { accepted: true, pictures: [PNG.length, JPG.length] }, 'or asked for');
  assert.equal(w.written.length, 3, 'typed once');
});

test('pictures alone: no second paste, never an empty one, and taken by what stands for them in the prompt', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG);
  assert.deepEqual(await send(w, 'm1', '', PNG), { accepted: true, pictures: [PNG.length] });
  w.hook('Stop', { last_assistant_message: 'a login page' });
  assert.deepEqual(await send(w, 'm2', ' \n', PNG), { accepted: true, pictures: [PNG.length] }, 'the same one in another message');
  assert.deepEqual([pastes(w).length, pastes(w).includes(''), w.enters()], [2, false, 2]);
});

test('nothing is typed where its box has words, it asks something, or a picture is not there; the pictures stay for when it is sent again', async (t) => {
  const w = typed(t, true);
  await piece(w, PNG);
  w.draw(holds('half a sentence'));
  await until(() => w.s.lastClass?.box === true);
  const refused = async (mark: string, ...p: Buffer[]) => (await send(w, mark, 'look', ...p) as { refused: string }).refused;
  assert.match(await refused('m1', PNG), /^It has words in its prompt box/);
  w.draw(BOX);
  assert.match(await refused('m2', PNG, JPG), /^It is missing image 2 of this message, added too long ago: add that one again, then send it$/);
  assert.match(await refused('m2b', JPG, PNG, Buffer.from('GIF89a')), /^It is missing images 1 and 3 of this message, .*: add those again/);
  w.hook('UserPromptSubmit', { prompt: 'write it' });
  w.hook('PermissionRequest', ASKS);
  assert.match(await refused('m3', PNG), /^It asks for a permission/);
  assert.deepEqual(w.written, []);
  w.hook('PostToolUse', ASKS);
  w.hook('Stop', { last_assistant_message: 'done' });
  w.draw(BOX);
  assert.deepEqual(await send(w, 'm4', 'look', PNG), { accepted: true, pictures: [PNG.length] });
});

/** Sends one message with pictures, and has `meanwhile` happen once their paths are pasted: what it answers, with no Enter and no word typed. */
async function givenBack(t: { after(f: () => void): void }, meanwhile: (w: Typed) => unknown, ...pictures: Buffer[]): Promise<{ w: Typed; reason: string | undefined; cut: boolean | undefined }> {
  const w = typed(t); // it echoes nothing by itself
  w.draw(BOX);
  for (const b of pictures) await piece(w, b);
  const sent = send(w, 'm1', 'look', ...pictures);
  await until(() => pastes(w).length === 1);
  await meanwhile(w);
  const r = await sent as { accepted: boolean; reason?: string; cut?: boolean };
  assert.deepEqual([r.accepted, w.enters(), pastes(w).length], [false, 0, 1]);
  return { w, reason: r.reason, cut: r.cut };
}
const refusal = (w: Typed, text = 'the next') => w.s.submit(text).then(() => null, (e: Error) => e.message);
const IN_BOX = /^It has images of a message that did not go in, or their paths, in its prompt box, .*: open its terminal and press Ctrl-C there once while it is not at work, which clears that box \(a second one right after ends Claude\); then send this again$/, MAY_COME = /^It is possibly still reading images of a message that did not go in/;

test('a Stop after their paste gives the message back, though its box comes to show them only then; and one after its words too', async (t) => {
  const { w, reason } = await givenBack(t, async (w) => { w.s.interrupt(); await read(w); w.draw(holds('[Image #1]')); }, PNG);
  assert.match(reason!, /^A Stop came as the images went in, so nothing was sent\. Look at its prompt box, in its terminal: only if images or paths stand there, press Ctrl-C there once while it is not at work, .*\(a second one right after ends Claude\)\. Then send this again$/);
  await read(w);
  assert.match((await refusal(w))!, IN_BOX);
  const late = typed(t, true);
  late.draw(BOX);
  await piece(late, PNG);
  const sent = send(late, 'm1', 'look', PNG);
  await until(() => pastes(late).length === 2);
  late.s.interrupt();
  assert.match((await sent as { reason: string }).reason, /^A Stop came as the images went in/);
  assert.equal(late.enters(), 0);
  assert.match((await refusal(late))!, IN_BOX);
});

test('no Enter goes in where the box does not come to show each picture, a question opens over it, keys come meanwhile, or its claude goes', async (t) => {
  const all = await Promise.all([
    givenBack(t, (w) => w.draw(dialog('Do you want to proceed?')), PNG),
    givenBack(t, (w) => w.s.write('x', { human: true }), PNG),
    // Claude Code took its path for words, or read one of the two: 12 s, as long as it may take to read one.
    givenBack(t, (w) => w.draw(holds('/a/b.png')), PNG),
    givenBack(t, (w) => w.draw(holds('[Image #1]')), PNG, JPG),
    givenBack(t, (w) => w.s.stop(), PNG),
    givenBack(t, (w) => { w.s.handingOff = true; w.draw(holds('[Image #1]')); }, PNG),
  ]);
  const says = [/^It began to ask something as the images went in, so nothing was sent\. Answer that first\. Look at its prompt box/, /^Keys came into its terminal as the images went in/, /^Its prompt box does not show the images, so nothing was sent/, /^Its prompt box does not show the images/, /^Its claude ended as the images went in/];
  for (const [i, re] of says.entries()) assert.match(all[i].reason!, re);
  assert.deepEqual([all[5].reason, all[5].cut], [undefined, true], 'a handoff took it away: it is to be sent again');
  // No reason that promises a way out where none is needed.
  assert.doesNotMatch(all[4].reason!, /Ctrl-C/);
});

/** As it is a minute and more from now. */
const later = async (f: () => Promise<void>) => { const real = Date.now; Date.now = () => real() + 61_000; try { await f(); } finally { Date.now = real; } };
/** An empty box whose hint Claude Code draws dim. */
const hinted = (hint: string) => BOX.replace('❯ ', `❯ \x1b[2m${hint}\x1b[22m`);
/** Two images that were seen in the box of a message a Stop gave back. */
const twoLeft = async (t: { after(f: () => void): void }) => { const { w } = await givenBack(t, (w) => { w.draw(holds('[Image #1] [Image #2]')); w.s.interrupt(); }, PNG, JPG); await read(w); assert.match((await refusal(w))!, IN_BOX); return w; };
/** The next prompt is typed, alone. */
const goesIn = async (w: Typed, text = 'the next') => { const n = pastes(w).length; void w.s.submit(text).catch(() => undefined); await until(() => pastes(w).length > n); assert.deepEqual(pastes(w).slice(n), [text]); };

test('images that were seen in the box and are gone from it hold nothing back, also where it shows something Fleet does not know, a helper\'s box or shell mode', async (t) => {
  const grey = await twoLeft(t), helper = await twoLeft(t), shell = await twoLeft(t);
  for (const [w, screen] of [[grey, hinted('Ask anything about this project')], [helper, hinted('Message @helper…')], [shell, BOX.replace('❯ ', '! ls')]] as const) { w.draw(screen); await read(w); }
  await later(async () => {
    await goesIn(grey);
    await goesIn(helper);
    for (let i = 0; i < 2; i++) assert.equal(await refusal(shell), SHELL_MODE);
    shell.draw(BOX);
    await read(shell);
    await goesIn(shell);
  });
});

test('images that still stand there are never let go: not after a while, a helper\'s box, shell mode, a dialog, or a screen without the box', async (t) => {
  const w = await twoLeft(t), n = pastes(w).length;
  for (const screen of [hinted('Message @helper…'), BOX.replace('❯ ', '! ls'), dialog('Do you want to proceed?'), 'a page of its own']) {
    w.draw(screen);
    await read(w);
    w.draw(holds('[Image #1] [Image #2]'));
    await read(w);
    await later(async () => { assert.match((await refusal(w))!, IN_BOX, screen); });
  }
  // One of the two, grey as a theme may draw it, beside words, or a path of Fleet's in such a colour.
  for (const left of ['[Image #2]', '\x1b[2mmine [Image #2]\x1b[22m', '\x1b[2mC:\\f\\sessions\\s\\pictures\\' + 'a'.repeat(32) + '.png\x1b[22m']) {
    w.draw(holds(left));
    await read(w);
    await later(async () => { assert.match((await refusal(w))!, IN_BOX, left); });
  }
  // Not drawn, nobody can tell: it is waited for, and then said as it is.
  w.draw('a page of its own');
  await read(w);
  const waits = refusal(w);
  assert.equal(await Promise.race([waits, sleep(300).then(() => 'waits')]), 'waits');
  w.draw(holds('[Image #2]'));
  assert.match((await waits)!, IN_BOX);
  w.draw('a page of its own');
  await read(w);
  assert.match((await w.s.submit('the next', { wait: false }).catch((e: Error) => e.message)) as string, /^It is not showing its prompt box, where images of a message that did not go in may stand/);
  assert.equal(pastes(w).length, n);
});

test('a handoff that fails leaves the old claude with the images in its box: the next words do not go in behind them; its end takes them along', async (t) => {
  const { w, cut } = await givenBack(t, (w) => { w.s.handingOff = true; w.draw(holds('[Image #1]')); }, PNG);
  assert.equal(cut, true);
  w.s.handingOff = false;
  await read(w);
  assert.match((await refusal(w))!, IN_BOX);
  // The same as its words went in behind them.
  const late = typed(t, true);
  late.draw(BOX);
  await piece(late, PNG);
  const sent = send(late, 'm1', 'look', PNG);
  await until(() => pastes(late).length === 2);
  late.s.handingOff = true;
  assert.equal((await sent as { cut?: boolean }).cut, true);
  late.s.handingOff = false;
  assert.match((await refusal(late))!, IN_BOX);
  await late.s.stop();
  late.s.start(true);
  late.hook('SessionStart');
  late.draw(BOX);
  await read(late);
  await goesIn(late);
});

test('an Enter that was held for a question and never pressed leaves the images in the box too', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG);
  const sent = send(w, 'm1', 'look', PNG);
  await until(() => pastes(w).length === 2);
  w.hook('PermissionRequest', ASKS);
  w.draw(dialog('Do you want to create x.txt?', 'Create file'));
  assert.equal((await sent as { queued?: boolean }).queued, true);
  // It is answered, and somebody types before the box shows the message again: whose words stand there then, nobody can tell.
  w.hook('PostToolUse', ASKS);
  w.draw(BOX);
  await read(w);
  w.s.write('x', { human: true });
  w.draw(holds('[Image #1]').replace(/\r\n─+\r\n {2}\?/, '\r\n  lookx$&'));
  await until(() => w.events.some((e) => e.kind === 'session.submit.undelivered'), 6000);
  w.hook('Stop', { last_assistant_message: 'done' });
  await read(w);
  assert.match((await refusal(w))!, IN_BOX);
  assert.equal(w.enters(), 0);
});

test('what stays in the box goes in with no other prompt, whoever\'s, also one that waited already: from then until that box is seen without it', async (t) => {
  const w = typed(t);
  w.draw(BOX);
  await piece(w, PNG);
  await piece(w, JPG);
  const sent = send(w, 'm1', 'look', PNG, JPG);
  await until(() => pastes(w).length === 1);
  const waited = refusal(w, 'I waited');
  w.draw(holds('[Image #1] [Image #2]').replace('─'.repeat(60) + '\r\n  ?', '  and mine\r\n' + '─'.repeat(60) + '\r\n  ?'));
  w.s.interrupt();
  assert.match((await sent as { reason: string }).reason, /^A Stop came/);
  assert.match((await waited)!, IN_BOX);
  for (const text of ['the next', 'look']) assert.match((await refusal(w, text))!, IN_BOX);
  assert.match((await send(w, 'm2', 'look', PNG) as { refused: string }).refused, IN_BOX);
  await assert.rejects(w.s.submit('[Fleet] a note', { emptyBox: true }), { message: IN_BOX });
  await assert.rejects(w.s.submit('hers', { hers: true }), /words in its prompt box/);
  assert.equal(pastes(w).length, 1);
  // As the owner does it, on the page or at the terminal; then what they send goes in as ever.
  w.s.write(KEYS['ctrl-c'], { human: true });
  w.draw(BOX);
  await read(w);
  const next = w.s.submit('the next');
  await until(() => pastes(w).length === 2);
  w.hook('UserPromptSubmit', { prompt: 'the next' });
  assert.deepEqual([await next, w.written.slice(-2)], [{ accepted: true }, [bracketedPaste('the next'), KEYS.enter]]);
});

test('an image that was not seen there may come yet, for a Ctrl-C calls no reading off: an empty box counts a minute later, and not while it says that it reads', async (t) => {
  const { w } = await givenBack(t, (w) => { w.s.interrupt(); w.s.write(KEYS['ctrl-c'], { human: true }); }, PNG);
  assert.match((await refusal(w))!, MAY_COME);
  w.draw(BOX.replace('? for shortcuts', 'Pasting…'));
  await read(w);
  await later(async () => { assert.match((await refusal(w))!, MAY_COME); });
  w.draw(holds('[Image #1]'));
  await read(w);
  assert.match((await refusal(w))!, IN_BOX);
  w.draw(BOX);
  await read(w);
  void w.s.submit('the next').catch(() => undefined);
  await until(() => pastes(w).length === 2);
  assert.equal(pastes(w)[1], 'the next', 'seen there, and gone: at once');
  // One that never came, after that minute; and a claude that is started anew has a box of its own.
  const never = (await givenBack(t, (w) => w.s.interrupt(), PNG)).w, anew = (await givenBack(t, (w) => w.s.interrupt(), PNG)).w;
  await later(async () => { void never.s.submit('the next').catch(() => undefined); await until(() => pastes(never).length === 2); });
  assert.equal(pastes(never).length, 2);
  await anew.s.stop();
  anew.s.start(true);
  anew.hook('SessionStart');
  anew.draw(BOX);
  await read(anew);
  void anew.s.submit('the next').catch(() => undefined);
  await until(() => pastes(anew).length === 2);
  assert.equal(pastes(anew).length, 2);
});

test('a prompt without pictures is typed as ever, also right behind one with some', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG);
  await read(w);
  const one = send(w, 'm1', 'look', PNG), two = w.s.marks.once('m2', Date.now(), () => w.s.submit('and then'));
  assert.deepEqual([await one, await two], [{ accepted: true, pictures: [PNG.length] }, { accepted: true }]);
  assert.deepEqual(w.written.slice(2), [KEYS.enter, bracketedPaste('and then'), KEYS.enter]);
});

test('what went with no message goes after a day, the oldest once a session\'s are too many, and as the node starts all of a session it does not know', async (t) => {
  const w = typed(t), of = (b: Buffer, from: Pictures) => from.piece({ id: idOf(b), size: b.length, from: 0, data: b.toString('base64') });
  const few = new Pictures(() => dirOf(w), PNG.length + JPG.length), GIF = Buffer.from('GIF89a');
  const old = (b: Buffer, name: string, ms: number) => { const at = new Date(Date.now() - ms); fs.utimesSync(path.join(dirOf(w), `${name}${idOf(b)}.${b === PNG ? 'png' : 'jpg'}`), at, at); };
  of(PNG, few); of(JPG, few);
  few.take([idOf(PNG)]);
  old(PNG, '', 2000);
  of(GIF, few);
  assert.deepEqual(files(w), [`new-${idOf(GIF)}.gif`, `new-${idOf(JPG)}.jpg`].sort(), 'the oldest made room');
  assert.throws(() => few.take([idOf(PNG)]), /^Error: It is missing image 1 of/);
  few.take([idOf(JPG)]);
  old(JPG, '', 2 * PICTURE_UNSENT_MS); // it went with a message: it stays
  fs.writeFileSync(path.join(dirOf(w), `part-${idOf(PNG)}`), 'x');
  const sessions = path.dirname(w.s.dir), gone = path.join(sessions, 'gone', 'pictures');
  fs.mkdirSync(gone, { recursive: true });
  fs.writeFileSync(path.join(gone, 'x.png'), 'x');
  dropLeftovers(sessions, new Set([w.s.id]));
  assert.deepEqual(fs.readdirSync(sessions), [w.s.id], 'its whole folder');
  assert.equal(files(w).length, 3, 'of one it knows only what is a day old');
  for (const f of files(w)) { const at = new Date(Date.now() - PICTURE_UNSENT_MS - 1000); fs.utimesSync(path.join(dirOf(w), f), at, at); }
  dropLeftovers(sessions, new Set([w.s.id]));
  assert.deepEqual(files(w), [`${idOf(JPG)}.jpg`]);
  dropLeftovers(path.join(sessions, 'none'), new Set()); // a node that never had a session
});

/** As it is after `ms`: what every file of these says of its age. */
const aged = (w: Typed, ms: number) => { const at = new Date(Date.now() - ms); for (const f of files(w)) fs.utimesSync(path.join(dirOf(w), f), at, at); };
const asItStarts = (w: Typed) => dropLeftovers(path.dirname(w.s.dir), new Set([w.s.id]));

test('an image of a message that was refused and never typed goes after a day, as one that was never sent; one that was pasted once stays with the session', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG);
  assert.deepEqual(await send(w, 'm1', 'look', PNG), { accepted: true, pictures: [PNG.length] });
  w.hook('Stop', { last_assistant_message: 'done' });
  await piece(w, JPG);
  w.draw(holds('half a sentence'));
  await until(() => w.s.lastClass?.box === true);
  assert.match((await send(w, 'm2', 'and this', PNG, JPG) as { refused: string }).refused, /^It has words in its prompt box/);
  assert.deepEqual(files(w), [`${idOf(PNG)}.png`, `new-${idOf(JPG)}.jpg`].sort());
  aged(w, PICTURE_UNSENT_MS - 60_000);
  asItStarts(w);
  assert.equal(files(w).length, 2, 'a day it has, for its message is back in the page');
  aged(w, PICTURE_UNSENT_MS + 1000);
  asItStarts(w);
  assert.deepEqual(files(w), [`${idOf(PNG)}.png`]);
  // Pasted, and no Enter behind it: Claude Code may read it yet.
  const { w: back } = await givenBack(t, (w) => w.s.interrupt(), PNG);
  aged(back, PICTURE_UNSENT_MS + 1000);
  asItStarts(back);
  assert.deepEqual(files(back), [`${idOf(PNG)}.png`]);
});

test('what the system refuses of an image\'s file is said by what failed and its code, never with the path, which the node\'s log has; nothing is typed then, and none of the message\'s images counts as sent', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG); await piece(w, JPG);
  const log = logOf(t);
  /** The second of the message's files is held by another program, as an antivirus does; the system says so with its path. */
  const held = async (what: 'renameSync' | 'utimesSync' | 'statSync', act: () => Promise<unknown>) => {
    const real = fs[what] as (...a: unknown[]) => unknown;
    const mocked = t.mock.method(fs, what, ((...a: unknown[]) => {
      if (String(a[0]).includes(`new-${idOf(JPG)}`)) throw Object.assign(new Error(`EBUSY: resource busy or locked, ${what} '${String(a[0])}'`), { code: 'EBUSY' });
      return real(...a);
    }) as never);
    try { return await act(); } finally { mocked.mock.restore(); }
  };
  for (const what of ['renameSync', 'utimesSync', 'statSync'] as const) {
    assert.deepEqual(await held(what, () => send(w, what, 'look', PNG, JPG)), { refused: 'It was not able to read the images on its computer (EBUSY), so nothing was typed: send this again' }, what);
    assert.deepEqual(files(w), [`new-${idOf(PNG)}.png`, `new-${idOf(JPG)}.jpg`].sort(), what);
    assert.ok(log.some((line) => line.includes(`${what} '${path.join(dirOf(w), `new-${idOf(JPG)}.jpg`)}'`)), `${what}: ${log.join('\n')}`);
  }
  await assert.rejects(held('utimesSync', () => piece(w, JPG)), { message: 'its computer could not keep the image (EBUSY)' });
  assert.deepEqual(w.written, []);
  assert.deepEqual(await send(w, 'm', 'look', PNG, JPG), { accepted: true, pictures: [PNG.length, JPG.length] });
});

/** Does something while another program holds the files of these images, or every one: they cannot be removed, and the system says so with their paths, as Windows does. */
function whileHeld(t: TestContext, held: readonly Buffer[] | 'all', act: () => void): void {
  const real = fs.rmSync, mocked = t.mock.method(fs, 'rmSync', (file: string, o?: fs.RmOptions) => {
    if (held === 'all' || held.some((b) => file.includes(idOf(b)))) throw Object.assign(new Error(`EPERM, Permission denied: '${file}'`), { code: 'EPERM' });
    real(file, o);
  });
  try { act(); } finally { mocked.mock.restore(); }
}

test('an old image that another program holds keeps no new one out: the next oldest makes room, and only where all are held is the new one refused, by the code alone', (t) => {
  const w = typed(t), log = logOf(t), few = new Pictures(() => dirOf(w), PNG.length + JPG.length), GIF = Buffer.from('GIF89a');
  const of = (b: Buffer, from = 0) => few.piece({ id: idOf(b), size: b.length, from, data: b.subarray(from).toString('base64') });
  const old = (name: string, ms: number) => { const at = new Date(Date.now() - ms); fs.utimesSync(path.join(dirOf(w), name), at, at); };
  const [png, jpg, gif] = [`new-${idOf(PNG)}.png`, `new-${idOf(JPG)}.jpg`, `new-${idOf(GIF)}.gif`];
  for (const age of [PICTURE_UNSENT_MS + 1000, 120_000]) { // (what is a day old is to go before any other)
    of(PNG); of(JPG);
    old(png, age); old(jpg, 60_000);
    whileHeld(t, [PNG], () => assert.deepEqual(of(GIF), { got: GIF.length, done: true }));
    assert.deepEqual(files(w), [png, gif].sort());
    assert.ok(log.splice(0).some((line) => line.includes(path.join(dirOf(w), png))));
    fs.rmSync(path.join(dirOf(w), gif));
  }
  of(GIF);
  whileHeld(t, 'all', () => assert.throws(() => of(JPG), { message: 'its computer could not keep the image (EPERM)' }));
  assert.deepEqual(files(w), [png, gif, `part-${idOf(JPG)}`].sort());
  assert.ok(log.some((line) => line.includes(path.join(dirOf(w), png))));
  assert.deepEqual(of(JPG, JPG.length), { got: JPG.length, done: true }, 'sent again once they are free, it goes on from where it was');
  assert.deepEqual(files(w), [jpg, gif].sort());
});

test('as the node starts, an image that another program holds keeps no other from going, and the log says which it was', async (t) => {
  for (const [held, other] of [[PNG, JPG], [JPG, PNG]]) {
    const w = typed(t), log = logOf(t);
    await piece(w, held); await piece(w, other);
    aged(w, PICTURE_UNSENT_MS + 1000);
    whileHeld(t, [held], () => asItStarts(w));
    assert.deepEqual([files(w).length, files(w)[0].includes(idOf(held))], [1, true]);
    assert.deepEqual([log.length, log[0].includes(path.join(dirOf(w), files(w)[0]))], [1, true], log.join('\n'));
  }
});

test('an image that is there already is new as it is added again: the next one does not push it out, and it has its day from then on', async (t) => {
  const w = typed(t), few = new Pictures(() => dirOf(w), PNG.length + JPG.length), of = (b: Buffer) => few.piece({ id: idOf(b), size: b.length, from: 0, data: b.toString('base64') });
  const old = (name: string, ms: number) => { const at = new Date(Date.now() - ms); fs.utimesSync(path.join(dirOf(w), name), at, at); };
  of(PNG); of(JPG);
  old(`new-${idOf(PNG)}.png`, PICTURE_UNSENT_MS + 1000);
  old(`new-${idOf(JPG)}.jpg`, 60_000);
  assert.deepEqual(of(PNG), { got: PNG.length, done: true });
  of(Buffer.from('GIF89a'));
  assert.deepEqual(files(w), [`new-${idOf(Buffer.from('GIF89a'))}.gif`, `new-${idOf(PNG)}.png`].sort());
});
