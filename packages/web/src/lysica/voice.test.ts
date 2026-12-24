// The microphone (voice.ts): never left open, and never opened twice, when it is let go before the browser has opened it.
// The browser's own parts are stood in for: a stream that opens when the test says so, and a recorder that hears nothing.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Recorder } from './voice.ts';

class Track { live = true; stop() { this.live = false; } }
let asked: Array<{ track: Track; open: () => void; refuse: () => void }> = [];
const opened = () => asked.filter((a) => a.track.live).length;
const settled = () => new Promise((r) => setTimeout(r, 0));

/** The recorder made last. */
let last: FakeRecorder;
class FakeRecorder {
  constructor() { last = this; }
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  onstop: (() => void) | null = null;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['said']) }); this.onstop?.(); }
}
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
put('window', {});
put('MediaRecorder', FakeRecorder);
put('cancelAnimationFrame', () => undefined);
put('navigator', { mediaDevices: { getUserMedia: () => new Promise((resolve, reject) => {
  const track = new Track();
  asked.push({ track, open: () => resolve({ getTracks: () => [track] }), refuse: () => { track.live = false; reject(new Error('no microphone')); } });
}) } });
beforeEach(() => { asked = []; });

test('let go before the microphone is open: nothing was said, and it is shut as soon as it opens', async () => {
  const mic = new Recorder();
  const started = mic.start(() => assert.fail('no limit here'));
  assert.equal((await mic.stop()).size, 0);
  asked[0].open();
  assert.equal(await started, false);
  assert.equal(mic.recording, false);
  assert.equal(opened(), 0);
});

test('pressed twice while it opens, or again after it was let go: one microphone is open, and stopping shuts it', async () => {
  const mic = new Recorder();
  const first = mic.start(() => undefined);
  assert.equal(await mic.start(() => undefined), false);
  assert.equal(asked.length, 1, 'the second press asks for no second microphone');
  mic.cancel();
  const again = mic.start(() => undefined);
  asked[1].open();
  asked[0].open();
  assert.deepEqual(await Promise.all([first, again]), [false, true]);
  assert.equal(mic.recording, true);
  assert.deepEqual(asked.map((a) => a.track.live), [false, true]);
  assert.equal((await mic.stop()).size, 4);
  assert.equal(opened(), 0);
});

test('a refused microphone is said to who still waits for it, and it can be tried again', async () => {
  const mic = new Recorder();
  const waits = mic.start(() => undefined);
  asked[0].refuse();
  await assert.rejects(waits, /no microphone/);
  const gone = mic.start(() => undefined);
  mic.cancel();
  asked[1].refuse();
  assert.equal(await gone, false);
  const again = mic.start(() => undefined);
  asked[2].open();
  assert.equal(await again, true);
  mic.cancel();
  await settled();
  assert.equal(opened(), 0);
});

test('a recording that the browser ends itself, as the microphone is unplugged or a call takes it, is handed over; one that was stopped or given up brings nothing more', async () => {
  const mic = new Recorder(), got: Array<[number, string]> = [];
  const begin = async () => { const on = mic.start((b, by) => got.push([b.size, by])); asked.at(-1)!.open(); await on; };
  await begin();
  last.stop();
  assert.deepEqual([got, mic.recording, opened()], [[[4, 'browser']], false, 0]);
  await begin();
  assert.equal((await mic.stop()).size, 4);
  await begin();
  mic.cancel();
  last.onstop?.();
  await settled();
  assert.deepEqual([got.length, mic.recording, opened()], [1, false, 0]);
});
