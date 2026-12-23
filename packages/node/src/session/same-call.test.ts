// The same call asked again (A-23, AC-6): Claude Code draws the second one's dialog, which looks just like the first one's, before its hook has
// come. An answer that names the question as it was asked first is none to the second, however the first one ended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { Asked, SessionInfo } from '@fleet/protocol';
import { ANSWER_MS, DIALOG_GONE_MS, Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, CONNECTS, runs } from './typed.testkit.ts';

const T = Date.parse('2026-12-20T10:00:00.000Z');
function asked() {
  const q = new Questions();
  const event = (ms: number, more: Record<string, unknown>) => q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, more)!, T + ms);
  return {
    q, event, hook: (ms: number) => event(ms, { hook_event_name: 'PermissionRequest', ...bash('ls') }), see: (ms: number, screen: string) => q.see(classifyScreen(screen.replaceAll('\r', '')), T + ms),
    why: (as: Asked | null, ms: number) => q.refusesAnswer(as ?? undefined, T + ms),
  };
}
type A = ReturnType<typeof asked>;
/** `ls` asked, its dialog drawn, and its card as somebody read it. */
function first(): { a: A; was: Asked } {
  const a = asked();
  a.see(0, BOX);
  a.hook(100);
  for (const ms of [200, 600]) a.see(ms, runs('ls'));
  assert.equal(a.why(a.q.card, 600), null);
  return { a, was: { ...a.q.card! } };
}
const OLD = /^It no longer asks that|^It asks for nothing now|^It was given keys/;

/** How the first one ends with nothing here told so, and when its dialog, drawn anew, is the second one's. */
const ENDS: Array<[string, (a: A) => number]> = [
  ['a no in the terminal, the prompt box back for a moment', (a) => { a.see(1000, BOX); return 1100; }],
  ['a no in the terminal, the prompt box back for longer', (a) => { a.see(1000, BOX); a.see(1000 + DIALOG_GONE_MS, BOX); return 3000; }],
  ['the owner\'s yes in the terminal, its call done at once, no box seen', (a) => { a.q.typed('1', T + 1000); return 1100; }],
  ['an Esc of whoever stopped the turn', (a) => { a.q.typed('\x1b', T + 1000); return 1200; }],
  ['a yes typed by Fleet', (a) => { a.q.answer(true, T + 1000); return 1100; }],
];

test('A-23 AC-6: while the same call asks again and its hook has not come, its dialog takes no answer given to the first, however that one ended', () => {
  for (const [how, end] of ENDS) {
    const { a, was } = first();
    const again = end(a);
    for (const ms of [again, again + 130, again + 400]) {
      a.see(ms, runs('ls'));
      assert.match(a.why(was, ms) ?? 'typed', OLD, `${how}: ${ms} ms`);
    }
    // Its dialog stands on past the time an answer is given to show, its hook still on its way.
    for (const ms of [again + ANSWER_MS, again + ANSWER_MS + 130]) {
      a.see(ms, runs('ls'));
      assert.match(a.why(was, ms) ?? 'typed', OLD, `${how}: ${ms} ms, late`);
    }
    // Then the hook comes. The answer to the first is still none to it, and its own is taken.
    a.hook(again + ANSWER_MS + 200);
    for (const ms of [again + ANSWER_MS + 300, again + ANSWER_MS + 700]) a.see(ms, runs('ls'));
    const now = again + ANSWER_MS + 700;
    assert.match(a.why(was, now) ?? 'typed', OLD, `${how}: its hook came`);
    assert.deepEqual([a.q.card?.summary, a.why(a.q.card, now)], ['ls', null], `${how}: its own answer`);
  }
});

test('A-23 AC-6: so it is where the hook comes at once after its dialog, and where the first one\'s end is told only then', () => {
  for (const [how, end] of ENDS) {
    const { a, was } = first();
    const again = end(a);
    a.see(again, runs('ls'));
    a.hook(again + 60);
    a.event(again + 90, { hook_event_name: 'PostToolUse', ...bash('ls') });
    for (const ms of [again + 120, again + 400, again + ANSWER_MS + 130]) {
      a.see(ms, runs('ls'));
      assert.match(a.why(was, ms) ?? 'typed', OLD, `${how}: ${ms} ms`);
    }
  }
});

test('A-23 AC-6: a question that only stands on, drawn again or behind another dialog, stays the one that was read, and takes its answer', () => {
  const { a, was } = first();
  for (const ms of [700, 5000, 60_000]) a.see(ms, runs('ls'));
  a.q.typed('\x1b[B', T + 60_100); // an arrow answers nothing
  a.see(60_200, runs('ls'));
  assert.equal(a.why(was, 60_200), null);
  a.see(61_000, CONNECTS);
  a.see(62_000, runs('ls'));
  assert.equal(a.why(was, 62_000), null);
  assert.equal(a.q.card?.at, was.at);
});
