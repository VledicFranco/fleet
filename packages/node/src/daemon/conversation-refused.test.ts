// Which conversation a start goes on in where a copy or an agent beside the terminal tells its hooks here too, and where Claude Code would not go on in the last one
// (docs/spec.md «The conversation a session is in»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLEARED, COPY, NONE, REFUSED, THIRD, computer } from './conversation.testkit.ts';

test('a copy that runs in the background tells its own starts here: the next prompt taken in the terminal says that the session is where it was; an agent started beside it is never gone on in', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  const again = () => { c.last().end(1); d.revive({ sessionId: s.id }); return c.how(); };
  c.prompted(s, s.id);
  c.said(s.id);
  c.starts(s, 'fork', COPY); // `/fork`
  c.said(COPY);
  c.prompted(s, COPY);
  c.prompted(s, s.id);
  c.prompted(s, COPY); // the copy's next one, in the background
  assert.deepEqual(again(), ['--resume', s.id]);
  c.starts(s, 'startup', THIRD);
  c.said(THIRD);
  c.prompted(s, THIRD);
  assert.deepEqual(again(), ['--resume', s.id]);
  c.starts(s, 'compact', THIRD); // its conversation grew long
  assert.deepEqual(again(), ['--resume', s.id], 'nor once it was compacted');
});

test('a /clear in a copy that runs in the background takes nothing from the session: the next prompt in the terminal says where that is, also when something was said in what it began; one in the terminal is still never crossed', async (t) => {
  for (const said of [false, true]) {
    const c = computer(t), d = await c.node(), s = await c.spawn('w');
    c.prompted(s, s.id);
    c.said(s.id);
    c.starts(s, 'fork', COPY);
    c.said(COPY);
    c.starts(s, 'clear', CLEARED);
    if (said) { c.prompted(s, CLEARED); c.said(CLEARED); }
    for (let i = 0; i < 5; i++) c.prompted(s, s.id);
    if (said) c.prompted(s, CLEARED); // the copy goes on in the background
    c.last().end(1);
    d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--resume', s.id], String(said));
  }
  // Its hooks say where it was typed: one in the copy or in an agent is known at once for another's, once the terminal went on; one in the terminal leaves the copy behind.
  for (const [from, source] of [[COPY, 'fork'], [THIRD, 'startup']] as const) {
    const c = computer(t), d = await c.node(), s = await c.spawn('w');
    c.said(s.id);
    c.starts(s, source, from);
    c.said(from);
    c.prompted(s, s.id);
    c.clears(s, from, CLEARED);
    c.said(CLEARED);
    c.last().end(1);
    d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--resume', s.id], `typed in one of source ${source}`);
    c.starts(s, 'resume', s.id);
    c.starts(s, 'fork', COPY);
    c.prompted(s, COPY); // `/fork <what to do>`
    c.clears(s, s.id, CLEARED);
    c.prompted(s, COPY);
    c.last().end(1);
    d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--resume', CLEARED], 'typed in the terminal');
  }
  // The terminal's own /clear began THIRD, and the copy of that cleared as well.
  const c = computer(t);
  let d = await c.node();
  const s = await c.spawn('w');
  c.said(s.id);
  c.starts(s, 'clear', THIRD);
  c.said(THIRD);
  c.starts(s, 'fork', COPY);
  c.starts(s, 'clear', CLEARED);
  d = await c.node();
  assert.deepEqual(c.how(), ['--session-id', CLEARED], 'until then it is in what was cleared last');
  c.prompted(d.session(s.id), THIRD);
  d = await c.node();
  assert.deepEqual(c.how(), ['--resume', THIRD]);
  fs.rmSync(c.file(THIRD));
  await c.node();
  assert.deepEqual(c.how(), ['--session-id', THIRD], 'what was cleared before it stays away');
});

test('where Claude Code says that a conversation runs in the background, and ends, the one before it is gone on in, and the session never shows as ended; with none before it there, or on any other end, its end is an end and it stays where it was', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.forked('w');
  const was = c.runs.length;
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY]);
  const ended = () => c.events.filter((e) => e.kind === 'session.exited').length, before = ended();
  const refuses = () => { c.last().prints(REFUSED.slice(0, 50)); c.last().prints(REFUSED.slice(50)); c.last().end(1); };
  refuses();
  assert.deepEqual([c.how(), c.runs.length - was, s.info.state, ended() - before], [['--resume', s.id], 2, 'spawning', 0]);
  refuses();
  assert.deepEqual([c.runs.length - was, s.info.state, ended() - before], [2, 'exited', 1], 'none before it');
  // On an account where only the last one is, as after a move: nothing begins anew in its place.
  d.revive({ sessionId: s.id });
  c.starts(s, 'resume', s.id);
  c.starts(s, 'fork', COPY);
  await c.moves(s, 'acc_2');
  const moved = c.runs.length;
  refuses();
  assert.deepEqual([c.how(), c.runs.length, s.info.state], [['--resume', COPY], moved, 'exited']);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY]);
  await c.moves(s, 'acc_1');

  // What a /clear began runs there: it was typed in the copy, so the conversation the session had is no cleared one.
  c.last().end(0);
  d.revive({ sessionId: s.id });
  c.starts(s, 'resume', s.id);
  c.starts(s, 'fork', COPY);
  c.starts(s, 'clear', CLEARED);
  c.said(CLEARED);
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', CLEARED]);
  refuses();
  assert.deepEqual(c.how(), ['--resume', COPY]);
  refuses();
  assert.deepEqual([c.how(), s.info.state], [['--resume', s.id], 'spawning']);
  c.last().end(0);
  // With another session in that one it ends: nothing says that it was cleared, so no empty one takes its place.
  const other = await c.spawn('other');
  c.starts(other, 'resume', s.id);
  c.starts(s, 'clear', CLEARED);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', CLEARED]);
  refuses();
  assert.deepEqual([c.how(), s.info.state], [['--resume', CLEARED], 'exited']);
  await other.stop();
  // The terminal's own /clear before that is no copy's: what it cleared stays away, whether a copy runs there or what a /clear in that began.
  for (const last of ['fork', 'clear']) {
    d.revive({ sessionId: s.id });
    c.starts(s, 'resume', s.id);
    c.starts(s, 'clear', THIRD); // and no transcript of it is there
    c.starts(s, 'fork', COPY);
    if (last === 'clear') { fs.rmSync(c.file(COPY)); c.starts(s, 'clear', CLEARED); }
    c.last().end(0);
    d.revive({ sessionId: s.id });
    const went = ['--resume', last === 'fork' ? COPY : CLEARED];
    assert.deepEqual(c.how(), went);
    refuses();
    assert.deepEqual([c.how(), s.info.state], [went, 'exited'], last);
  }
  c.said(COPY);

  // One that had begun, that somebody stopped, that a signal ended, that left, and one that could not start for another reason.
  const over: Array<[string, () => unknown]> = [
    ['begun', () => { c.starts(s, 'resume', COPY); refuses(); }], ['stopped', () => s.stop()], ['killed', () => { c.last().prints(REFUSED); c.last().end(137); }], ['left', () => c.last().end(0)], ['broken', () => { c.last().prints('Error: out of memory\r\n'); c.last().end(1); }],
    ['crashed with a conversation on its screen that holds such words', () => { c.last().prints(`❯ how do I use claude agents here?\r\n⏺ ${REFUSED}  ${REFUSED}Error: out of memory\r\n`); c.last().end(1); }],
  ];
  for (const [what, end] of over) {
    d.revive({ sessionId: s.id });
    c.starts(s, 'resume', s.id);
    c.starts(s, 'fork', COPY);
    c.last().end(0);
    d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--resume', COPY], what);
    const n = c.runs.length;
    await end();
    assert.deepEqual([c.runs.length, s.info.state], [n, 'exited'], what);
  }
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY], 'and it is where it was');
});

test('where Claude Code finds no conversation in the transcript of what a /clear began, an empty one begins under a new id, and the cleared one does not come back; in that of a copy, the one before it is gone on in; the session\'s own first one ends, as it did', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.forked('w');
  const none = () => { c.last().prints(NONE); c.last().end(1); };
  c.last().end(0);
  d.revive({ sessionId: s.id });
  none();
  assert.deepEqual(c.how(), ['--resume', s.id]);
  none();
  assert.deepEqual([c.how(), s.info.state], [['--resume', s.id], 'exited']);
  d.revive({ sessionId: s.id });
  c.starts(s, 'resume', s.id);
  c.starts(s, 'clear', CLEARED);
  c.said(CLEARED);
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', CLEARED]);
  none();
  const [flag, id] = c.how();
  assert.equal(flag, '--session-id');
  assert.ok(![s.id, CLEARED, COPY].includes(id) && s.info.state === 'spawning', id);
  c.starts(s, 'startup', id);
  c.said(id);
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', id]);
});

test('where Claude Code finds no conversation in one that was not empty, the session ends and stays in it: a copy on an account where only that is, one a handoff made under a new id, and one a prompt was taken in since its /clear', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.forked('w');
  const none = () => { const n = c.runs.length, how = c.how(); c.last().prints(NONE); c.last().end(1); assert.deepEqual([c.runs.length, s.info.state, c.how()], [n, 'exited', how]); };
  await c.moves(s, 'acc_2');
  assert.deepEqual(c.how(), ['--resume', COPY]);
  none();
  await d.handoff({ sessionId: s.id, toAccountId: 'acc_1' });
  assert.deepEqual(c.how(), ['--resume', COPY], 'moved back, it is found again');
  c.starts(s, 'resume', COPY);

  const other = await c.spawn('other');
  c.starts(other, 'resume', COPY);
  await c.moves(other, 'acc_2');
  c.starts(other, 'resume', COPY, 'acc_2');
  await c.moves(s, 'acc_2');
  const copy = c.how();
  assert.ok(copy[0] === '--resume' && ![s.id, COPY].includes(copy[1]), copy.join(' '));
  none();
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), copy, 'tried again');
  c.starts(s, 'resume', copy[1], 'acc_2');

  c.starts(s, 'clear', CLEARED, 'acc_2');
  c.prompted(s, CLEARED);
  c.said(CLEARED, 'acc_2');
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', CLEARED]);
  none();
});
