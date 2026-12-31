// A picture for her that is still on its way as its question is sent or said: the two go together, once, and nothing goes that its owner is still writing.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { LysicaManifest } from '../data/index.ts';
import { answered, draw, hub, microphone, newPage, sleeps, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';
import { NotTaken, recorder } from './talk.ts';

microphone();
const PIC = '![a](/a.png)', manifest = { avatar: { size: 1, moods: {} }, stickers: [{ id: 'wave', file: 'wave.webp', caption: 'Hi!' }] } as LysicaManifest;
let sent: string[] = [], failed: string[] = [], takes = true, up: (is: boolean) => Promise<void>;
const line = (key: string, disabled = false) => createElement(Composer, {
  key, away: false, busy: false, disabled, voice: true, manifest, onStop: () => undefined, onError: (what) => { failed.push(what); },
  onSend: async (words) => { sent.push(words); if (!takes) throw new NotTaken('She could not take that', 'She asks something'); },
});
const box = (p: Drawn) => p.props('lys-input').value, type = (p: Drawn, value: string) => p.fire('lys-input', 'onChange', { target: { value } });
const shown = (p: Drawn, what: string) => p.text(what) !== null;
const enter = (p: Drawn) => p.fire('lys-input', 'onKeyDown', { key: 'Enter', shiftKey: false, repeat: false, nativeEvent: { isComposing: false, keyCode: 13 }, preventDefault: () => undefined });
const picks = async (p: Drawn) => {
  hub.set('/api/lysica/media', () => new Promise((is, not) => { up = async (there) => { if (there) is({ markdown: PIC }); else not(new Error('too large')); await wait(10); }; }));
  await p.fire('lys-picture-field', 'onChange', { target: { files: [new File(['x'], 'a.png')] } });
};
/** Said, and written down once `heard` is called. */
const says = async (p: Drawn) => { let heard = (_: { text: string }) => undefined as void; hub.set('/api/lysica/transcribe', () => new Promise((is) => { heard = is; })); await p.tap('lys-mic'); await p.tap('lys-mic'); await wait(50); return async (text: string) => { heard({ text }); await wait(50); }; };
beforeEach(() => { recorder.cancel(); newPage(); sent = []; failed = []; takes = true; });

test('sent while its picture goes up, a question waits for it and says so, and goes with it, once; a sticker goes meanwhile; what is sent after that has no picture', async () => {
  const p = await draw(line('one'));
  await picks(p);
  await type(p, 'what is this?');
  assert.deepEqual([p.props('lys-send').disabled, shown(p, 'lys-waits')], [false, false]);
  await enter(p);
  await enter(p);
  assert.deepEqual([sent, box(p), p.props('lys-send').disabled, shown(p, 'lys-waits')], [[], 'what is this?', true, true]);
  await p.tap('lys-stickers');
  await p.tap('Hi!');
  assert.deepEqual([sent, box(p)], [['[sticker: wave]'], 'what is this?']);
  await up(true);
  assert.deepEqual([sent.slice(1), box(p), shown(p, 'lys-waits'), failed], [[`what is this?\n${PIC}`], '', false, []]);
  await type(p, 'thanks');
  await enter(p);
  assert.deepEqual([sent.slice(2), box(p)], [['thanks'], '']);
  await p.close();
});

test('a picture that does not get up takes nothing with it: the words stay, nothing is sent, and it is said; whoever writes on after they sent takes that back, and sends both later', async () => {
  const p = await draw(line('two'));
  await picks(p);
  await type(p, 'what is this?');
  await enter(p);
  await up(false);
  assert.deepEqual([sent, box(p), failed, shown(p, 'lys-waits'), p.props('lys-send').disabled], [[], 'what is this?', ['The picture was not added, and nothing was sent'], false, false]);
  await picks(p);
  await enter(p);
  await type(p, 'what is this? And');
  assert.deepEqual([shown(p, 'lys-waits'), p.props('lys-send').disabled], [false, false]);
  await up(true);
  assert.deepEqual([sent, box(p)], [[], `what is this? And\n${PIC}\n`]);
  // A second one, under the first.
  await picks(p);
  await enter(p);
  await up(true);
  assert.deepEqual([sent, box(p)], [[`what is this? And\n${PIC}\n\n${PIC}`], '']);
  // Nothing sent, nothing waited for: it comes into the line as ever, and not one is left over for the next.
  await picks(p);
  await up(false);
  assert.deepEqual([failed.at(-1), sent.length], ['The picture was not added', 1]);
  await p.close();
});

test('a picture nobody answers for is given up after half a minute, or what a large one takes on a slow line: the words sent with it are the owner\'s again, and the next go without it', async () => {
  for (const [bytes, ms] of [[1, 30_000], [15 << 20, 30_000 + 335_545]]) {
    const p = await draw(line(`given up ${bytes}`));
    sent = []; failed = [];
    hub.set('/api/lysica/media', () => new Promise(() => undefined));
    await p.fire('lys-picture-field', 'onChange', { target: { files: [new File([new Uint8Array(bytes)], 'a.png')] } });
    await answered();
    await type(p, 'what is this?');
    await enter(p);
    await sleeps(ms - 1000);
    assert.deepEqual([shown(p, 'lys-waits'), failed], [true, []]);
    await sleeps(1000);
    await answered();
    assert.deepEqual([shown(p, 'lys-waits'), sent, box(p), failed, p.props('lys-send').disabled], [false, [], 'what is this?', ['The picture was not added, and nothing was sent'], false]);
    await enter(p);
    assert.deepEqual([sent, box(p)], [['what is this?'], '']);
    await p.close();
  }
});

test('with another of her tabs open by then it goes all the same, and the line drawn anew says that it waits; where she takes nothing by then, both are back in the line with why', async () => {
  let p = await draw(line('three'));
  await picks(p);
  await type(p, 'what is this?');
  await enter(p);
  await p.close();
  p = await draw(line('three again'));
  assert.deepEqual([box(p), shown(p, 'lys-waits'), p.props('lys-send').disabled], ['what is this?', true, true]);
  await p.close();
  await up(true);
  assert.deepEqual(sent, [`what is this?\n${PIC}`]);
  p = await draw(line('four'));
  assert.equal(box(p), '');
  await picks(p);
  await type(p, 'and this?');
  await enter(p);
  takes = false;
  await up(true);
  assert.deepEqual([sent.slice(1), box(p), failed, shown(p, 'lys-back')], [[`and this?\n${PIC}`], `and this?\n${PIC}`, ['She could not take that'], true]);
  await type(p, '');
  await p.close();
});

test('what is said while a picture goes up goes with it too, also where that came as it was written down; beside words that are still being written it waits, and says why', async () => {
  const p = await draw(line('five'));
  await picks(p);
  await (await says(p))('what is this');
  assert.deepEqual([sent, box(p), shown(p, 'lys-waits')], [[], 'what is this', true]);
  await up(true);
  assert.deepEqual([sent, box(p)], [[`what is this\n${PIC}`], '']);
  await picks(p);
  await type(p, 'look:');
  const heard = await says(p);
  await up(true);
  await heard('what is that');
  assert.deepEqual([sent.slice(1), box(p)], [[`look: what is that\n${PIC}`], '']);
  await picks(p);
  const late = await says(p);
  await type(p, 'and the');
  await late('what is it');
  assert.deepEqual([sent.length, box(p), shown(p, 'lys-waits'), shown(p, 'lys-back')], [2, 'what is it\nand the', false, true]);
  await up(true);
  assert.deepEqual([sent.length, box(p)], [2, `what is it\nand the\n${PIC}\n`]);
  await type(p, '');
  await p.close();
});
