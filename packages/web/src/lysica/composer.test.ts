// The line to Lysica: what is in the box stays the owner's, and its microphone button says what the one microphone does.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { ApiError, ui, type LysicaManifest } from '../data/index.ts';
import { calls, draw, happens, hub, microphone, newPage, put, seen, sight, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';
import { NotTaken, recorder, speaker } from './talk.ts';
import { MAX_RECORDING_MS } from './voice.ts';

microphone();

const manifest = { avatar: { size: 1, moods: {} }, stickers: [{ id: 'wave', file: 'wave.webp', caption: 'Hi!' }] } as LysicaManifest;
/** What becomes of words handed to her: taken, not now (the page knows), or refused by the hub. */
type Fate = 'taken' | 'not now' | 'refused';
let sent: string[] = [], fate: Fate = 'taken';
const onSend = async (words: string) => { sent.push(words); if (fate === 'refused') throw new ApiError(409, 'she is restarting', {}); if (fate === 'not now') throw new NotTaken('She could not take that', 'Waking up'); };
let stopped = 0, failed: string[][] = [];
/** `away`: she is not there, and a line that takes nothing is not drawn (her pane says what the keeper does instead). */
const line = (key: string, away = false, voice = true, disabled = false, busy = false) => createElement(Composer, { key, away, busy, disabled, voice, manifest, onStop: () => { stopped++; }, onError: (what, why) => { failed.push([what, why]); }, onSend });
const type = (p: Drawn, value: string) => p.fire('lys-input', 'onChange', { target: { value } });
const box = (p: Drawn) => p.props('lys-input').value;
const mic = (p: Drawn) => p.props('lys-mic')['aria-label'];
beforeEach(() => { recorder.cancel(); newPage(); sent = []; stopped = 0; failed = []; fate = 'taken'; });

test('a sticker goes to her and leaves the draft, taken or not; words she did not take come back', async () => {
  const p = await draw(line('one'));
  await type(p, 'a long draft');
  for (fate of ['taken', 'refused', 'not now'] as const) {
    await p.tap('lys-stickers');
    await p.tap('Hi!');
    assert.deepEqual([sent.at(-1), box(p)], ['[sticker: wave]', 'a long draft']);
  }
  await p.tap('lys-send');
  assert.deepEqual([sent.at(-1), box(p)], ['a long draft', 'a long draft']);
  fate = 'taken';
  await p.tap('lys-send');
  assert.deepEqual([sent.length, box(p)], [5, '']);
  await p.close();
});

test('what is typed while her page writes down what was said stays, and what she did not take comes back before it', async () => {
  for (fate of ['taken', 'refused', 'not now'] as const) {
    let heard = (_: { text: string }) => undefined as void;
    hub.set('/api/lysica/transcribe', () => new Promise<{ text: string }>((r) => { heard = r; }));
    const p = await draw(line('one'));
    await p.tap('lys-mic');
    await p.tap('lys-mic');
    await wait(50);
    await type(p, 'and the');
    heard({ text: 'fix the build' });
    await wait(50);
    assert.deepEqual([sent.at(-1), box(p)], ['fix the build', fate === 'taken' ? 'and the' : 'fix the build\nand the']);
    await type(p, '');
    await p.close();
  }
});

/** How often the page told the hub, since this was last asked, that the owner writes to her. */
const told = () => calls.splice(0).filter((c) => c.path === '/api/lysica/writing').length;

test('E-12 AC-3: while the owner writes to her, the page says so to the hub at once and again before it forgets, once for all her boxes; a draft left lying or out of sight holds nothing', async () => {
  const p = await draw(createElement('div', null, line('one'), line('one')));
  await wait(60_000);
  assert.equal(told(), 0, 'nothing is written');
  await type(p, 'l');
  assert.equal(told(), 1, 'the first letter');
  for (const words of ['lo', 'loo', 'look']) { await type(p, words); await wait(1000); }
  assert.equal(told(), 0, 'no request for each letter');
  await wait(60_000);
  const often = told();
  assert.ok(often >= 14 && often <= 16, `said every few seconds while they think about it: ${often} in a minute`);
  await seen(false);
  await wait(30_000);
  assert.equal(told(), 0, 'they turned to something else');
  await seen(true);
  await wait(10_000);
  assert.ok(told() > 0);
  await wait(120_000);
  told();
  await wait(60_000);
  assert.equal(told(), 0, 'left lying');
  await type(p, 'look at the shop');
  assert.equal(told(), 1);
  await p.tap('lys-send');
  await wait(60_000);
  assert.deepEqual([told(), box(p)], [0, ''], 'sent');
  await type(p, 'later');
  await p.close();
  told();
  const q = await draw(line('one'));
  await wait(60_000);
  assert.equal(told(), 0, 'a draft from before is not being written');
  await type(q, '');
  await wait(60_000);
  assert.equal(told(), 0, 'nor is one that is wiped');
  await q.close();
});

test('E-12 AC-3: while the owner speaks to her, and until what they said was written down and sent, the page says so too; a hub that cannot hear it bothers nobody', async () => {
  let heard = (_: { text: string }) => undefined as void;
  hub.set('/api/lysica/transcribe', () => new Promise<{ text: string }>((r) => { heard = r; }));
  hub.set('/api/lysica/writing', () => { throw new Error('no such route: an older hub'); });
  const p = await draw(line('one'));
  await p.tap('lys-mic');
  assert.equal(told(), 1);
  await seen(false);
  await wait(20_000);
  assert.ok(told() >= 4, 'the microphone is on, whatever page is looked at');
  await seen(true);
  await p.tap('lys-mic');
  await wait(20_000);
  assert.ok(told() >= 4, 'it is being written down');
  heard({ text: 'fix the build' });
  await wait(50);
  assert.deepEqual(sent, ['fix the build']);
  told();
  await wait(60_000);
  assert.equal(told(), 0);
  await p.close();
});

test('the microphone that is on shows as on in her line drawn anew, and is shut once its button is off the screen', async () => {
  const p = await draw(line('one'));
  assert.equal(mic(p), 'Talk to Lysica');
  await p.tap('lys-mic');
  assert.equal(mic(p), 'Stop and send');
  await p.show(line('two'));
  await wait(50);
  assert.deepEqual([recorder.recording, mic(p), p.props('lys-input').placeholder], [true, 'Stop and send', 'Listening…'], 'the new line goes on with it');
  await p.show(createElement('p', null, 'the studio'));
  await wait(50);
  assert.deepEqual([recorder.recording, sent], [false, []], 'nobody could stop it there: it is shut, and nothing is sent');
  await p.show(line('two'));
  assert.equal(mic(p), 'Talk to Lysica');
  await p.close();
});

test('a space written in a field while the microphone is on is a space: only one let go of outside ends what is said and sends it', async () => {
  const p = await draw(line('one'));
  await p.tap('lys-mic');
  await wait(1000);
  const up = (field: boolean) => happens('keyup', { code: 'Space', target: { matches: () => field, isContentEditable: false }, preventDefault: () => undefined });
  await up(true);
  assert.equal(mic(p), 'Stop and send');
  await up(false);
  assert.notEqual(mic(p), 'Stop and send');
  // Held to talk, it ends what it began wherever the focus went meanwhile.
  const key = (what: string, code: string) => happens(what, { code, key: code === 'Space' ? ' ' : 'x', target: { matches: () => what === 'keyup', isContentEditable: false }, preventDefault: () => undefined });
  await key('keydown', 'Space');
  await wait(1000);
  assert.equal(mic(p), 'Stop and send');
  await key('keyup', 'Space');
  assert.notEqual(mic(p), 'Stop and send');
  await p.close();
});

test('she is quiet as soon as the owner starts to talk', async () => {
  const p = await draw(line('one'));
  speaker.speaking = true;
  await p.tap('lys-mic');
  assert.deepEqual([recorder.recording, speaker.speaking], [true, false]);
  await p.close();
});

test('one draft for her line, however often it is drawn anew: what one sends or gets back, the next shows', async () => {
  for (fate of ['taken', 'not now'] as const) {
    let heard = (_: { text: string }) => undefined as void;
    hub.set('/api/lysica/transcribe', () => new Promise<{ text: string }>((r) => { heard = r; }));
    const p = await draw(line('one'));
    await type(p, 'in the notes repo');
    await p.tap('lys-mic');
    await p.tap('lys-mic');
    await p.show(line('two'));
    assert.equal(box(p), 'in the notes repo');
    // The line before it, gone by now, hands over what was said and what was in the box.
    heard({ text: 'fix the build' });
    await wait(50);
    assert.deepEqual([box(p), localStorage.getItem('fleet.draft.lysica') ?? ''], fate === 'taken' ? ['', ''] : Array(2).fill(sent.at(-1)));
    await type(p, '');
    await p.close();
  }
});

test('the line the owner writes in stays when she comes to a question or goes away, until they leave it; one they are not in goes off at once', async () => {
  const off = (p: Drawn) => (p.text('lys-input') === null ? 'not there' : p.props('lys-input').disabled);
  for (const gone of [true, false]) {
    const away = gone ? 'not there' : true;
    const p = await draw(line('one', gone));
    await p.show(line('one', gone, true, true));
    assert.equal(off(p), away);
    await p.show(line('one', gone));
    await p.focus('lys-input');
    await type(p, 'look at the ');
    await p.show(line('one', gone, true, true));
    assert.deepEqual([off(p), p.props('lys-send').disabled], [false, true]);
    fate = 'not now';
    await type(p, 'look at the shop');
    await p.fire('lys-input', 'onKeyDown', { key: 'Enter', preventDefault: () => undefined, nativeEvent: {} });
    assert.deepEqual([sent.splice(0), box(p)], [['look at the shop'], 'look at the shop'], 'handed over, and back: she cannot take it');
    // Left for a moment only, as another window's, or for good: then not before the click that left it has landed.
    await p.focus(null);
    await wait(200);
    await p.focus('lys-input');
    await wait(400);
    assert.equal(off(p), false);
    await p.focus(null);
    await wait(200);
    assert.equal(off(p), false);
    await wait(200);
    assert.equal(off(p), away);
    await p.show(line('one', gone));
    assert.deepEqual([off(p), box(p)], [false, 'look at the shop']);
    await type(p, '');
    await p.close();
  }
});

test('the line stays under a slow press that leaves it: what it makes room for moves only once the finger is up', async () => {
  const p = await draw(line('one', true));
  await p.focus('lys-input');
  await p.show(line('one', true, true, true));
  await happens('pointerdown');
  await p.focus(null);
  await wait(900);
  assert.notEqual(p.text('lys-input'), null, 'the finger is still down');
  await happens('pointerup');
  await wait(200);
  assert.notEqual(p.text('lys-input'), null);
  await wait(200);
  assert.equal(p.text('lys-input'), null);
  await p.close();
});

test('a microphone that is open can be shut, also while the page does not know yet that she has a voice; shut, the talk button says why it hears nothing', async () => {
  const p = await draw(line('one'));
  assert.equal(p.text('lys-mic-off'), null);
  await p.tap('lys-mic');
  await p.show(line('two', false, false));
  await wait(50);
  assert.equal(mic(p), 'Stop and send');
  await p.tap('lys-mic');
  assert.deepEqual([recorder.recording, p.text('lys-mic')], [false, null], 'and without a voice there is none to open');
  assert.deepEqual([p.props('lys-mic-off').disabled, p.props('lys-mic-off').title, p.props('lys-mic-off')['aria-label']], [true, ...Array(2).fill('Talking to her needs GEMINI_API_KEY on the hub.')], 'the button stays where her line begins, and says what it needs');
  await p.close();
});

test('while she works, words in the line have a button that sends them, and the second tap on it does not stop her', async () => {
  const p = await draw(line('one', false, true, false, true));
  await wait(1100);
  await type(p, 'also the lamps');
  assert.deepEqual([p.text('lys-stop'), p.props('lys-send').disabled], [null, false]);
  await p.tap('lys-send');
  assert.deepEqual([sent, box(p)], [['also the lamps'], '']);
  await wait(500);
  await p.tap('lys-stop'); // it stands where Send stood
  assert.equal(stopped, 0);
  assert.equal(p.props('lys-stop')['aria-disabled'], true);
  await wait(600);
  await p.tap('lys-stop');
  assert.equal(stopped, 1);
  await p.close();
});

test('while she works and the owner speaks to her, the button beside the empty line ends that and sends it: it does not stop her', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'also the lamps' }));
  const p = await draw(line('one', true, true, false, true));
  await p.tap('lys-mic');
  await wait(1100);
  assert.deepEqual([recorder.recording, p.text('lys-stop'), p.props('lys-send').disabled], [true, null, false]);
  await p.tap('lys-send');
  await wait(100);
  assert.deepEqual([recorder.recording, sent, stopped, box(p)], [false, ['also the lamps'], 0, '']);
  assert.notEqual(p.text('lys-stop'), null);
  await p.close();
});

/** A key in the line, as the browser tells of it. Whose it is then: the page's, or the browser's, which writes with it. */
const press = async (p: Drawn, key: string, native: { repeat?: boolean; isComposing?: boolean; keyCode?: number }) => {
  let whose = 'browser';
  await p.fire('lys-input', 'onKeyDown', { key, shiftKey: false, repeat: native.repeat ?? false, nativeEvent: native, preventDefault: () => { whose = 'page'; } });
  return whose;
};

test('an Enter that takes the word a keyboard offers sends nothing, also in Safari, which tells of it once the word is in, nor does one still held down; the next one sends', async () => {
  const p = await draw(line('one', false, true, false, true));
  await type(p, 'we need to acc');
  for (const native of [{ isComposing: true, keyCode: 13 }, { isComposing: true, keyCode: 229 }, { isComposing: false, keyCode: 229 }]) {
    assert.equal(await press(p, 'Enter', native), 'browser', JSON.stringify(native));
    await press(p, 'Escape', native);
  }
  assert.deepEqual([sent, stopped, box(p)], [[], 0, 'we need to acc'], 'and Esc, which puts the offered word away, stops nobody');
  assert.equal(await press(p, 'Enter', { keyCode: 13, repeat: true }), 'page', 'held down it breaks no line either');
  assert.deepEqual([sent, box(p)], [[], 'we need to acc']);
  assert.equal(await press(p, 'Enter', { keyCode: 13 }), 'page');
  assert.deepEqual([sent, box(p)], [['we need to acc'], '']);
  await p.close();
});

test('the microphone shuts by itself after its 90 seconds, in the middle of a word: nothing is sent, and what it heard waits in the line for the rest', async () => {
  const heard = ['copy the session, we need to acc', 'accept it'];
  hub.set('/api/lysica/transcribe', () => ({ text: heard.shift() }));
  const p = await draw(line('one'));
  await type(p, 'in the notes repo:');
  await p.tap('lys-mic');
  await wait(MAX_RECORDING_MS + 100);
  assert.deepEqual([recorder.recording, sent, box(p)], [false, [], 'in the notes repo: copy the session, we need to acc']);
  assert.match(p.text('lys-back') ?? '', /90 seconds.*nothing was sent/);
  await p.tap('lys-mic');
  await p.tap('lys-mic');
  await wait(50);
  assert.deepEqual([sent, box(p), p.text('lys-back')], [['in the notes repo: copy the session, we need to acc accept it'], '', null], 'the rest is said, and it goes whole');
  await p.close();
});

test('Space held past the microphone\'s 90 seconds sends nothing as it is let go, and what was written meanwhile stays beside what was heard', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'we need to acc' }));
  const p = await draw(line('one'));
  const space = (what: string) => happens(what, { code: 'Space', key: ' ', target: { matches: () => false, isContentEditable: false }, preventDefault: () => undefined });
  await space('keydown');
  await wait(1000);
  await type(p, 'and the lamps');
  await wait(MAX_RECORDING_MS);
  await space('keyup');
  await wait(50);
  assert.deepEqual([recorder.recording, sent, box(p)], [false, [], 'we need to acc\nand the lamps']);
  await type(p, '');
  await p.close();
});

/** A Space of the owner's, where the focus is: on nothing, in a field, or on a button a keyboard stands on. */
const space = (what: 'keydown' | 'keyup', on: 'nothing' | 'field' | 'button' = 'nothing') => happens(what, { code: 'Space', key: ' ', repeat: false, preventDefault: () => undefined,
  target: { matches: (q: string) => on !== 'nothing' && q.includes(on === 'field' ? 'textarea' : 'button:focus-visible'), isContentEditable: false } });

for (const [how, leaves] of [
  ['another window takes the keyboard', () => happens('blur')],
  ['another tab is looked at', async () => { await seen(false); await seen(true); }],
  ['only the next Space tells of it', () => Promise.resolve()],
] as const) {
  test(`Space held to talk and let go of where the page does not hear it (${how}): the microphone shuts, nothing is sent, and the next space in a field is a space`, async () => {
    hub.set('/api/lysica/transcribe', () => ({ text: 'wake up the fleet' }));
    const p = await draw(line('one', true));
    await type(p, 'We need to acc');
    await space('keydown');
    await wait(1000);
    assert.equal(recorder.recording, true);
    await leaves();
    await space('keydown', 'field');
    await space('keyup', 'field');
    await wait(50);
    assert.deepEqual([recorder.recording, sent, box(p)], [false, [], 'We need to acc wake up the fleet']);
    assert.match(p.text('lys-back') ?? '', /Space.*nothing was sent/);
    await space('keydown');
    await wait(1000);
    await space('keyup');
    await wait(50);
    assert.deepEqual([sent, box(p)], [['We need to acc wake up the fleet wake up the fleet'], ''], 'held again and let go of here, it goes');
    await p.close();
  });
}

test('under a page that lies over her conversation Space opens no microphone: its button is out of sight, and what the owner says there is not hers', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'wake up the fleet' }));
  const p = await draw(line('one', true));
  sight.hidden = true;
  await space('keydown');
  await wait(1000);
  assert.equal(recorder.recording, false);
  await space('keyup');
  await wait(50);
  assert.deepEqual([sent, calls.filter((c) => c.path.endsWith('/transcribe')).length], [[], 0]);
  // In sight again, it is held to talk as before.
  sight.hidden = false;
  await space('keydown');
  await wait(1000);
  assert.equal(recorder.recording, true);
  await space('keyup');
  await wait(50);
  assert.deepEqual(sent, ['wake up the fleet']);
  await p.close();
});

test('a Space let go of unheard after the microphone had shut by itself takes nothing from the next one that is held', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'we need to acc' }));
  const p = await draw(line('one', true));
  await space('keydown');
  await wait(MAX_RECORDING_MS + 100);
  assert.deepEqual([recorder.recording, sent], [false, []]);
  await space('keydown');
  await wait(1000);
  assert.equal(recorder.recording, true);
  await space('keyup');
  await wait(50);
  assert.deepEqual([sent.length, box(p)], [1, '']);
  await p.close();
});

test('while the microphone is on, a Space that presses a button or is pressed in a dialog is theirs and sends nothing, and another window does not shut it', async () => {
  const p = await draw(line('one'));
  await p.tap('lys-mic');
  await wait(1000);
  await happens('blur');
  await space('keydown', 'button');
  await space('keyup', 'button');
  ui.open({ kind: 'confirm', title: 'Sure?', confirmLabel: 'Yes', body: '', onConfirm: async () => undefined });
  await space('keydown');
  await space('keyup');
  ui.close();
  await space('keydown', 'field'); // its dialog is closed before this one is let go of
  await space('keyup');
  await wait(50);
  assert.deepEqual([recorder.recording, sent], [true, []]);
  await space('keydown');
  await space('keyup');
  assert.equal(recorder.recording, false);
  await p.close();
});

test('what the microphone heard as it shut by itself is told of also where no line stands for it, as she takes none meanwhile', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'we need to acc' }));
  const p = await draw(line('one', true));
  await p.tap('lys-mic');
  await p.show(line('one', true, true, true)); // she comes to a question
  await wait(MAX_RECORDING_MS + 100);
  assert.deepEqual([recorder.recording, sent, p.text('lys-input')], [false, [], null]);
  assert.equal(failed.length, 1);
  assert.match(failed[0].join(': '), /^Nothing was sent: .*90 seconds.*waits in the line to her/);
  await p.show(line('one', true));
  assert.equal(box(p), 'we need to acc');
  await type(p, '');
  await p.close();
});

test('with a mouse her line has the keys as a picture is picked, not once it is there: what is asked meanwhile goes on where it was as the picture comes under it; under a finger it gets them once it is there', async () => {
  const had = matchMedia;
  for (const fine of [true, false]) {
    const p = await draw(line(`picture ${fine}`)), did: Array<string | number[]> = [], field = p.node('lys-input') as { value: string };
    put('matchMedia', (what: string) => ({ ...had(what), matches: what === '(pointer: fine)' && fine }));
    try {
      let there = () => undefined as void;
      hub.set('/api/lysica/media', () => new Promise((is) => { there = () => is({ markdown: '![a](/a.png)' }); }));
      await type(p, 'look');
      Object.assign(field, { selectionStart: 2, selectionEnd: 2, focus: () => { did.push('the keys'); (document as { activeElement: unknown }).activeElement = field; }, setSelectionRange: (...at: number[]) => { did.push(at); } });
      await p.fire('lys-picture-field', 'onChange', { target: { files: [new File(['x'], 'a.png')] } });
      assert.deepEqual(did, fine ? ['the keys', [4, 4]] : []);
      did.length = 0;
      field.value = 'look';
      there();
      await wait(10);
      assert.deepEqual([box(p), did], ['look\n![a](/a.png)\n', fine ? ['the keys', [2, 2]] : ['the keys']]);
    } finally { put('matchMedia', had); }
    await type(p, '');
    await p.close();
  }
});
