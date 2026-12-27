// Which conversation a start goes on in (docs/spec.md «The conversation a session is in»): the one Claude Code's hooks last named, on every way a session is
// started again, and never one that another session is in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ManagedSession } from '../session/index.ts';
import { loadState } from '../store/index.ts';
import { CLEARED, COPY, THIRD, computer } from './conversation.testkit.ts';

test('a session whose conversation goes on in a copy of Claude Code\'s goes on there at every start: a revive, Lysica\'s new launch, the node\'s restart, also of one an older node saved, and a move to another account and back', async (t) => {
  const c = computer(t), d = await c.node();
  const s = await c.forked('w', { role: 'supervisor', mcp: { hubUrl: 'http://hub', apiToken: 't1' }, appendSystemPrompt: 'charter 1' });
  assert.deepEqual(c.how(), ['--session-id', s.id]);
  c.last().end(1);
  await d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY], 'a revive');
  assert.ok(c.last().opts.args.join(' ').includes(s.id), 'its command line still names the session: what a crash leaves of it is known by that (reaper.ts)');
  c.starts(s, 'resume', COPY);
  await s.stop();
  await d.revive({ sessionId: s.id, mcp: { hubUrl: 'http://hub', apiToken: 't2' }, appendSystemPrompt: 'charter 2' });
  assert.deepEqual(c.how(), ['--resume', COPY], 'a new launch of hers');
  c.starts(s, 'resume', COPY);

  await c.node();
  assert.deepEqual(c.how(), ['--resume', COPY], 'the node started again');
  assert.deepEqual(loadState(c.state).sessions[0].conversations, [{ id: s.id }, { id: COPY }]);
  c.wrote(s.id, 60);
  const n = await c.older();
  assert.deepEqual(c.how(), ['--resume', COPY], 'one an older node saved, at its first start here');

  const moved = n.session(s.id);
  c.starts(moved, 'resume', COPY);
  await c.moves(s, 'acc_2');
  assert.deepEqual([c.how(), c.last().opts.env.CLAUDE_CONFIG_DIR], [['--resume', COPY], path.join(c.dir, 'acc_2')], 'on another account');
  assert.equal(fs.readFileSync(c.file(COPY, 'acc_2'), 'utf8'), `{"in":"${COPY}"}\n`);
  assert.equal(fs.existsSync(c.file(s.id, 'acc_2')), false, 'under its own name, not as the session\'s first');
  c.starts(moved, 'resume', COPY, 'acc_2');
  c.said(COPY, 'acc_2');
  await c.moves(s, 'acc_1');
  assert.deepEqual(c.how(), ['--resume', COPY], 'and back');
  assert.equal(fs.readFileSync(c.file(COPY), 'utf8').split('\n').length, 3, 'with what was said on the other');
  assert.equal(fs.readFileSync(c.file(s.id), 'utf8'), `{"in":"${s.id}"}\n`, 'the first one is left as it was');
});

test('one an older node saved goes on in the transcript its hooks named last only where that was written later than its own: not in a copy in the background, nor in an agent\'s, once the terminal went on', async (t) => {
  for (const [source, id] of [['fork', COPY], ['startup', THIRD]] as const) {
    const c = computer(t);
    await c.node();
    const s = await c.spawn('w');
    c.prompted(s, s.id);
    c.said(s.id);
    c.starts(s, source, id);
    c.said(id);
    c.wrote(id, 60);
    for (let i = 0; i < 3; i++) c.prompted(s, s.id);
    c.wrote(s.id, 5);
    await c.older();
    assert.deepEqual(c.how(), ['--resume', s.id], source);
  }
  // A /clear under it: with words after it, that one; with none, nothing is there to go on in, and what was cleared comes back, once.
  const c = computer(t);
  let s = (await c.node(), await c.spawn('w'));
  c.said(s.id);
  c.wrote(s.id, 60);
  c.starts(s, 'clear', CLEARED);
  s = (await c.older()).session(s.id);
  assert.deepEqual(c.how(), ['--resume', s.id]);
  c.starts(s, 'clear', CLEARED);
  c.said(CLEARED);
  await c.older();
  assert.deepEqual(c.how(), ['--resume', CLEARED]);
});

test('a copy whose transcript is not there is no conversation to go on in: the one before it is, which is not always the session\'s first', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  const again = async () => { c.last().end(1); await d.revive({ sessionId: s.id }); return c.how(); };
  c.said(s.id);
  c.starts(s, 'fork', COPY); // nothing was written there yet
  assert.deepEqual(await again(), ['--resume', s.id]);
  c.starts(s, 'resume', s.id);
  c.starts(s, 'clear', CLEARED);
  c.said(CLEARED);
  c.starts(s, 'fork', COPY);
  assert.deepEqual(await again(), ['--resume', CLEARED], 'not the one that was cleared');
  c.said(COPY); // written after all: nobody went on there
  assert.deepEqual(await again(), ['--resume', CLEARED]);
  c.starts(s, 'resume', CLEARED);
  c.starts(s, 'fork', THIRD);
  await c.moves(s, 'acc_2');
  assert.deepEqual([c.how(), fs.readFileSync(c.file(CLEARED, 'acc_2'), 'utf8')], [['--resume', CLEARED], `{"in":"${CLEARED}"}\n`], 'nor is it on another account');
});

test('a copy made right after a /clear, with neither of the two written: a start begins anew under the id the /clear gave, not under the copy\'s', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  c.starts(s, 'clear', CLEARED);
  c.starts(s, 'fork', COPY);
  c.last().end(1);
  await d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--session-id', CLEARED]);
});

test('after a /clear a start goes on in the conversation it began, and before anything was said there in a new one under its id: what was cleared does not come back, also over the node\'s restart and on another account', async (t) => {
  const c = computer(t);
  let d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  c.starts(s, 'clear', CLEARED);
  for (const what of ['a revive', 'and one more, with nothing said between']) {
    c.last().end(1);
    await d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--session-id', CLEARED], what);
    c.starts(s, 'startup', CLEARED);
  }
  d = await c.node();
  assert.deepEqual(c.how(), ['--session-id', CLEARED], 'the node started again');
  s = d.session(s.id);
  const moved = await c.moves(s, 'acc_2');
  assert.deepEqual([c.how(), moved.accountId, fs.existsSync(path.join(c.dir, 'acc_2', 'projects'))], [['--session-id', CLEARED], 'acc_2', false], 'on another account, with nothing copied');
  c.starts(s, 'startup', CLEARED, 'acc_2');
  c.said(CLEARED, 'acc_2');
  await c.node();
  assert.deepEqual(c.how(), ['--resume', CLEARED], 'once something was said');
});

test('only a plain session id of a transcript in this account\'s projects folder is gone on in; anything else a hook names leaves it as it was', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  const names = async (transcript_path: unknown, source = 'resume') => {
    s.handleHook({ hook_event_name: 'SessionStart', source, transcript_path });
    c.last().end(1);
    await d.revive({ sessionId: s.id });
    return c.how();
  };
  const folder = path.dirname(c.file(s.id)), there = (name: string, dir = folder) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), '{}\n'); return path.join(dir, name); };
  const own = ['--resume', s.id];
  for (const name of ['--dangerously-skip-permissions.jsonl', '-c.jsonl', `${COPY} --bare.jsonl`, `${CLEARED.toUpperCase()}.jsonl`, `x${COPY}.jsonl`, `${COPY}.txt`, 'notes.jsonl', '.jsonl']) assert.deepEqual(await names(there(name)), own, name);
  for (const not of [undefined, null, 7, '', ['x'], { toString: 'x' }, `${folder}\0/${COPY}.jsonl`]) assert.deepEqual(await names(not), own, String(JSON.stringify(not)));
  assert.deepEqual(await names('not-an-id.jsonl', 'clear'), own, 'nor is anything cleared by a hook that names no conversation');
  for (const dir of [path.join(c.dir, 'elsewhere'), path.dirname(c.file(COPY, 'acc_2')), path.join(folder, 'deeper')]) assert.deepEqual(await names(path.join(dir, `${THIRD}.jsonl`), 'clear'), own, `nor by one in ${dir}`);
  for (const dir of [path.join(c.dir, 'elsewhere'), path.dirname(c.file(COPY, 'acc_2')), path.join(c.dir, 'acc_1'), path.join(c.dir, 'acc_1', 'projects'), path.join(folder, 'deeper')]) assert.deepEqual(await names(there(`${THIRD}.jsonl`, dir)), own, dir);
  assert.deepEqual(await names(`${folder}/../../../elsewhere/${THIRD}.jsonl`), own);
  // (A folder Claude Code named otherwise than Fleet would, as it does with a long path, or moved the session's transcript to: `--resume` looks through them all.)
  assert.deepEqual(await names(there(`${COPY}.jsonl`, path.join(c.dir, 'acc_1', 'projects', '-another-name'))), ['--resume', COPY]);
});

test('two sessions never go on in one conversation: one that went over to another\'s stays out of it while that one is there, at a revive and as the node starts both, whichever comes first', async (t) => {
  const c = computer(t);
  let d = await c.node();
  const first = await c.spawn('first'), second = await c.spawn('second');
  for (const s of [first, second]) c.said(s.id);
  const back = async (s: ManagedSession) => { c.runs.findLast((r) => r.opts.args.includes(s.info.name))!.end(0); await d.revive({ sessionId: s.id }); return c.how(); };
  c.starts(second, 'resume', first.id); // `/resume`, and the first one's conversation chosen
  c.starts(first, 'resume', second.id);
  assert.deepEqual(await back(second), ['--resume', first.id], 'the first one is in another');
  assert.deepEqual(await back(first), ['--resume', second.id]);
  c.starts(first, 'resume', first.id);
  assert.deepEqual(await back(second), ['--resume', second.id], 'the first one is there');

  c.starts(second, 'resume', first.id);
  d = await c.node();
  assert.deepEqual([c.how('first'), c.how('second')], [['--resume', first.id], ['--resume', second.id]]);
  c.starts(d.session(first.id), 'resume', second.id);
  d = await c.node();
  assert.deepEqual([c.how('first'), c.how('second')], [['--resume', first.id], ['--resume', second.id]], 'the other way round');
  // Both in one that neither began: one of them goes on there, the other in its own.
  c.said(COPY);
  for (const id of [first.id, second.id]) c.starts(d.session(id), 'fork', COPY);
  d = await c.node();
  assert.deepEqual([c.how('first'), c.how('second')], [['--resume', first.id], ['--resume', COPY]]);
});

test('a session whose own conversation another one is in is not started into it: it says where it is open; once that one has ended, it is', async (t) => {
  const c = computer(t), d = await c.node(), first = await c.spawn('first'), second = await c.spawn('second');
  c.said(first.id);
  await first.stop();
  c.starts(second, 'resume', first.id);
  await assert.rejects(d.revive({ sessionId: first.id }), /^Error: could not revive first: its conversation is open in the session second: end that one first$/);
  assert.equal(first.info.state, 'exited');
  await second.stop();
  await d.revive({ sessionId: first.id });
  assert.deepEqual(c.how(), ['--resume', first.id]);
});

test('a session moved to an account where another one has that conversation takes a copy of its own there, and leaves the other\'s file alone', async (t) => {
  const c = computer(t), d = await c.node(), first = await c.forked('first'), second = await c.spawn('second');
  c.starts(second, 'resume', COPY);
  await c.moves(first, 'acc_2');
  c.starts(first, 'resume', COPY, 'acc_2');
  await first.stop();
  c.said(COPY, 'acc_2');
  c.said(COPY);
  c.said(COPY);
  await c.moves(second, 'acc_2');
  const [flag, id] = c.how();
  assert.equal(flag, '--resume');
  assert.ok(![COPY, first.id, second.id].includes(id), id);
  assert.deepEqual([COPY, id].map((x) => fs.readFileSync(c.file(x, 'acc_2'), 'utf8').split('\n').length - 1), [2, 3]);
});

test('a session that goes over to a copy while a release is on trial, moves with it, or dies in it there, is gone on with in the copy when the release is taken back', async (t) => {
  const c = computer(t);
  let d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  d = await c.node({ onTrial: true } as never);
  s = d.session(s.id);
  c.starts(s, 'resume', s.id);
  c.starts(s, 'fork', COPY);
  c.said(COPY);
  c.last().end(1);
  d = await c.node();
  assert.deepEqual(c.how(), ['--resume', COPY], 'died there');
  d = await c.node({ onTrial: true } as never);
  s = d.session(s.id);
  c.starts(s, 'resume', COPY);
  await c.moves(s, 'acc_2');
  c.starts(s, 'resume', COPY, 'acc_2');
  c.last().end(1);
  await c.node();
  assert.deepEqual([c.how(), c.last().opts.env.CLAUDE_CONFIG_DIR], [['--resume', COPY], path.join(c.dir, 'acc_2')], 'moved, and died there');
});
