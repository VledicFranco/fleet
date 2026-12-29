// The terminal relay on stand-in sockets: a viewer whose first snapshot the computer refuses, or answers too late, while it stays linked; and what an
// owner is told of keys that did not arrive.
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { decodeTermFrame, encodeTermFrame, type SessionInfo } from '@fleet/protocol';
import { TermRelay, type RelayHost } from './relay.ts';

/** A page's socket: what it was sent, a terminal's output as the number it has. */
class Page extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  got: string[] = [];
  send(m: string | Uint8Array): void {
    if (typeof m !== 'string') { this.got.push(`output ${decodeTermFrame(m)!.seq}`); return; }
    const said = JSON.parse(m) as { t: string; seq?: number; message?: string; keys?: true };
    if (said.t !== 'fleet') this.got.push(said.t === 'term.snapshot' ? `snapshot ${said.seq}` : said.t === 'term.error' ? `${said.keys ? 'keys' : 'error'} ${said.message}` : said.t);
  }
  say(t: 'attach' | 'detach'): void { this.emit('message', Buffer.from(JSON.stringify({ t, sessionId: 's' })), false); }
  types(data: string): void { this.emit('message', Buffer.from(JSON.stringify({ t: 'input', sessionId: 's', data })), false); }
  close(): void { this.readyState = 3; this.emit('close'); }
}

let asked: Array<{ give: (seq: number) => void; refuse: (why: string) => void }>, typing: Array<{ arrives: () => void; fails: (why: string) => void }>, there: boolean, linked: boolean, relay: TermRelay;
beforeEach(() => { asked = []; typing = []; there = linked = true; });
/** A relay over the session s, whose computer is linked; each snapshot it is asked for waits in `asked`, and what is typed in `typing`. */
function bench(t: TestContext): Page {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  relay = new TermRelay({
    session: (id: string) => (there && id === 's' ? { id, nodeId: 'n' } as SessionInfo : undefined), state: () => ({}), toNode: () => linked,
    type: () => new Promise<void>((ok, no) => { typing.push({ arrives: () => ok(), fails: (why) => no(new Error(why)) }); }),
    rpc: () => new Promise((ok, no) => { asked.push({ give: (seq) => ok({ sessionId: 's', seq, cols: 80, rows: 24, data: '' }), refuse: (why) => no(new Error(why)) }); }),
  } as unknown as RelayHost, 1e9);
  return joins();
}
const joins = (): Page => { const p = new Page(); relay.accept(p as unknown as WebSocket); return p; };
const output = (seq: number) => relay.frame(Buffer.from(encodeTermFrame({ sessionId: 's', seq, data: 'x' })));
const heard = () => new Promise((r) => { setImmediate(r); });
const refuse = async (why = 'timed out') => { asked.at(-1)!.refuse(why); await heard(); };

test('a snapshot that is refused while the computer stays linked is asked for again: the terminal is there, and its output goes on', async (t) => {
  const p = bench(t);
  p.say('attach');
  output(1);
  await refuse();
  output(2);
  assert.deepEqual(p.got, ['error timed out']);
  t.mock.timers.tick(1000);
  assert.equal(asked.length, 2);
  output(3);
  asked[1].give(2);
  await heard();
  output(4);
  assert.deepEqual(p.got.slice(1), ['snapshot 2', 'output 3', 'output 4']);
  t.mock.timers.tick(3_600_000);
  assert.equal(asked.length, 2, 'once it is there nothing is asked for again');
});

test('one that goes on being refused is asked for ever less often, one at a time, and every 30 s at the most', async (t) => {
  const p = bench(t), waits: number[] = [];
  p.say('attach');
  for (let k = 1; k <= 8; k++) {
    t.mock.timers.tick(3_600_000);
    assert.equal(asked.length, k, 'none while one is on its way');
    await refuse();
    let s = 0;
    while (asked.length === k && s < 100) { t.mock.timers.tick(1000); s++; }
    waits.push(s);
  }
  assert.deepEqual(waits, [1, 2, 4, 8, 16, 30, 30, 30]);
});

test('nothing is asked for again for a viewer who left, a page that closed or a session that is gone; and who left hears no more of it', async (t) => {
  for (const leaves of ['detach', 'close', 'gone', 'detach before'] as const) {
    asked = []; there = true;
    const p = leaves === 'detach' ? bench(t) : joins();
    p.say('attach');
    if (leaves === 'detach before') p.say('detach');
    await refuse();
    if (leaves === 'detach') p.say('detach'); else if (leaves === 'close') p.close(); else if (leaves === 'gone') there = false;
    t.mock.timers.tick(3_600_000);
    assert.equal(asked.length, 1, leaves);
    assert.deepEqual(p.got, leaves === 'detach before' ? [] : ['error timed out'], leaves);
  }
});

test('a computer that goes and comes back is asked once, at once: what was waited for before that is over', async (t) => {
  const p = bench(t);
  p.say('attach');
  await refuse();
  linked = false;
  relay.nodeGone('n');
  t.mock.timers.tick(3_600_000);
  assert.equal(asked.length, 1);
  linked = true;
  relay.reattach(['s']);
  assert.equal(asked.length, 2);
  asked[1].give(7);
  await heard();
  output(8);
  t.mock.timers.tick(3_600_000);
  assert.equal(asked.length, 2);
  assert.deepEqual(p.got, ['error timed out', 'error node disconnected', 'snapshot 7', 'output 8']);
});

test('an ask that fails after a newer one was made says nothing over the terminal that is there', async (t) => {
  const p = bench(t);
  p.say('attach');
  p.say('attach');
  asked[1].give(3);
  await heard();
  asked[0].refuse('timed out');
  await heard();
  t.mock.timers.tick(3_600_000);
  output(4);
  assert.deepEqual([asked.length, p.got], [2, ['snapshot 3', 'output 4']]);
});

test('an ask that is answered after a newer one was takes the terminal back to no older screen, and gives no output twice', async (t) => {
  const p = bench(t);
  p.say('attach');
  output(2);
  p.say('attach');
  output(3);
  asked[1].give(3);
  await heard();
  asked[0].give(1);
  await heard();
  output(4);
  assert.deepEqual(p.got, ['snapshot 3', 'output 4']);
});

test('what comes while nothing is asked for is kept for nobody, and the next snapshot goes on exactly where it ends', async (t) => {
  const p = bench(t), kept = () => [...(relay as unknown as { browsers: Set<{ attached: Map<string, { buffer: unknown[] | null }> }> }).browsers][0].attached.get('s')!.buffer?.length ?? 0;
  p.say('attach');
  output(1);
  assert.equal(kept(), 1, 'while its snapshot is on its way');
  await refuse();
  for (let n = 2; n <= 50; n++) output(n);
  assert.equal(kept(), 0, 'while the next is waited for');
  t.mock.timers.tick(1000);
  for (const n of [51, 52, 53]) output(n);
  asked[1].give(51);
  await heard();
  output(53);
  output(54);
  assert.deepEqual([p.got, kept()], [['error timed out', 'snapshot 51', 'output 52', 'output 53', 'output 54'], 0]);
  relay.nodeGone('n');
  output(55);
  assert.equal(kept(), 0, 'nor while its computer is away');
});

test('a viewer whose socket is more than 8 MiB behind is sent no more of it, but a new snapshot and exactly what comes after that', async (t) => {
  const p = bench(t);
  p.say('attach');
  asked[0].give(1);
  await heard();
  p.bufferedAmount = 8 * 1024 * 1024;
  output(2);
  assert.equal(asked.length, 1, 'as far behind as it may be');
  p.bufferedAmount++;
  output(3);
  output(4);
  assert.equal(asked.length, 2, 'asked once, however much comes meanwhile');
  p.bufferedAmount = 0;
  output(5);
  asked[1].give(4);
  await heard();
  output(6);
  assert.deepEqual(p.got, ['snapshot 1', 'output 2', 'snapshot 4', 'output 5', 'output 6']);
});

test('keys that did not arrive are told as keys, and the first that were typed after that and arrive end it, once', async (t) => {
  const p = bench(t), k = async (what: (all: typeof typing) => void) => { what(typing); await heard(); };
  for (const key of ['a', 'b', 'c']) p.types(key);
  await k((all) => all[1].fails('node offline'));
  assert.deepEqual(p.got, ['keys node offline']);
  await k((all) => { all[0].arrives(); all[2].arrives(); });
  assert.equal(p.got.length, 1, 'what was on its way already says nothing of what comes after');
  p.types('d'); p.types('e');
  await k((all) => all[4].fails('node offline'));
  await k((all) => all[3].arrives());
  assert.deepEqual(p.got.slice(1), ['keys node offline'], 'nor do keys from before the last that failed');
  p.types('\u001b[I');
  await k((all) => all[5].arrives());
  assert.equal(p.got.length, 2, 'nor what xterm sends by itself');
  p.types('f'); p.types('g');
  await k((all) => { all[6].arrives(); all[7].arrives(); });
  assert.deepEqual(p.got.slice(2), ['term.typed']);
});

test('what xterm sends by itself and does not arrive is told to nobody, for nobody typed it', async (t) => {
  const p = bench(t);
  p.types('\u001b[I');
  typing[0].fails('node offline');
  await heard();
  assert.deepEqual(p.got, []);
});
