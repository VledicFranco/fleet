// The same call asked again (A-23, AC-6): Claude Code draws the second one's dialog, which looks just like the first one's, before its hook has
// come. An answer that names the question as it was asked first is none to the second, however the first one ended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import type { Asked, SessionInfo } from '@fleet/protocol';
import { ANSWER_MS, DIALOG_GONE_MS, HOOK_GIVEN_MS, HOOK_MS, Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { bash, BOX, CONNECTS, creates, plans, runs, tall, uses } from './typed.testkit.ts';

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

const write = (file_path: string, content: string) => ({ tool_name: 'Write', tool_input: { file_path, content } });
const pay = (amount: number) => ({ tool_name: 'mcp__bank__pay', tool_input: { to: 'the landlord of the house', amount } });
const DEPLOY = 'cd /w/shop\n\nnpm run deploy -- --prod\nnpm publish';
/** A call that was asked, one that waits beside it, and the first one's dialog, which does not tell the two apart. */
const PAIRS: Array<[string, Record<string, unknown>, Record<string, unknown>, string]> = [
  ['a command drawn cut', bash(DEPLOY, ''), bash('cd /w/shop && npm test', ''), runs('cd /w/shop\n\n… +3 lines', 'Run shell command')],
  ['a payment drawn cut', pay(900), pay(5), uses('bank - Pay (MCP)(to: "the landlord…)')],
  ['two files of one name', write('/w/a/index.ts', 'x'), write('/w/b/index.ts', 'x'), creates('index.ts', 'x')],
  ['one file, other content', write('/w/a.md', 'x'), write('/w/a.md', 'y'), creates('a.md', 'x')],
  ['two plans', { tool_name: 'ExitPlanMode', tool_input: { plan: 'Empty the table' } }, { tool_name: 'ExitPlanMode', tool_input: { plan: 'Fill the table' } }, plans('Empty the table')],
  ['one command, another timeout', bash('npm test'), { tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Runs it', timeout: 600_000 } }, runs('npm test')],
];
/** How the first one ends with its call's end not told, or told; and when its dialog is drawn again. Its key typed by Fleet, or in the terminal. */
const OVER: Array<[string, (a: A, call: Record<string, unknown>) => number]> = [
  ...ENDS.slice(0, 2),
  ['a yes typed by Fleet, the prompt box back', (a) => { a.q.answer(true, T + 1000); a.see(1100, BOX); a.see(1100 + DIALOG_GONE_MS, BOX); return 3000; }],
  ['a no typed by Fleet, the prompt box back', (a) => { a.q.answer(false, T + 1000); a.see(1100, BOX); a.see(1100 + DIALOG_GONE_MS, BOX); return 3000; }],
  ['a yes typed by Fleet, its call done', (a, call) => { a.q.answer(true, T + 1000); a.see(1100, BOX); a.event(1200, { hook_event_name: 'PostToolUse', ...call }); a.see(1300, BOX); return 3000; }],
  ['a yes in the terminal, its call done, no box seen', (a, call) => { a.event(1090, { hook_event_name: 'PostToolUse', ...call }); return 1100; }],
];
/** The first of a pair asked and over, as `end` says, the other one waiting: that one as it was asked, and when the first one's dialog comes again. */
function besideOne([, x, y]: typeof PAIRS[number], screen: string, end: typeof OVER[number][1], early: boolean) {
  const a = asked(), ask = (ms: number, call: Record<string, unknown>): Asked => { const o = { hook_event_name: 'PermissionRequest', ...call }; a.event(ms, o); return { ...hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, o)!.asked!, at: new Date(T + ms).toISOString() }; };
  a.see(0, BOX);
  ask(100, x);
  for (const ms of [200, 600]) a.see(ms, screen);
  let other = early ? ask(700, y) : null;
  const again = end(a, x);
  other ??= ask(again - 5, y);
  return { a, ask, other, again };
}

test('A-23 AC-6: while the same call asks again and its hook has not come, its dialog takes no answer given to another call that waits, where it could be that one\'s too, however the first one ended', () => {
  for (const pair of PAIRS) for (const [how, end] of OVER) for (const early of [true, false]) {
    const [what, x, , screen] = pair, { a, ask, other, again } = besideOne(pair, screen, end, early), says = `${what}; ${how}; asked ${early ? 'before' : 'after'} that`;
    for (const ms of [again, again + 130, again + 400, again + HOOK_GIVEN_MS - 100]) {
      a.see(ms, screen);
      assert.notEqual(a.why(other, ms), null, `${says}: ${ms} ms`);
    }
    // Its hook comes as late as Claude Code lets it: now two wait that this dialog can be, and it is still not the other one's.
    ask(again + HOOK_GIVEN_MS - 50, x);
    for (const ms of [again + HOOK_GIVEN_MS, again + HOOK_GIVEN_MS + 400, again + 60_000]) {
      a.see(ms, screen);
      assert.notEqual(a.why(other, ms), null, `${says}: ${ms} ms, its hook came`);
    }
  }
});

test('A-23 AC-6: a call that looks like one that is over is answered once no hook can come any more: its answer waits those seconds, and is not refused for ten minutes', () => {
  for (const pair of PAIRS) for (const [how, end] of OVER.slice(4)) {
    const [what, , , screen] = pair, { a, other, again } = besideOne(pair, screen, end, false), at = Date.parse(other.at!);
    a.see(again, screen);
    assert.ok(a.q.settlesIn(T + again) > HOOK_MS, `${what}; ${how}: the answer waits`);
    const then = again + a.q.settlesIn(T + again);
    a.see(then, screen);
    assert.deepEqual([a.q.settlesIn(T + then), a.why(other, then), Date.parse(a.q.card?.at ?? '')], [0, null, at], `${what}; ${how}`);
  }
});

test('A-23 AC-6: so it is where the dialog drawn again is taller than the screen, its top not drawn: a yes to another call that waits is not typed into it before its hook, nor after; where no hook comes a yes waits those seconds; a no waits for none, as it allows nothing', () => {
  for (const pair of PAIRS) for (const [how, end] of OVER) for (const early of [true, false]) for (const lines of [6, 7, 8]) {
    const [what, x, , screen] = pair, cut = tall(screen, lines), { a, ask, other, again } = besideOne(pair, screen, end, early), says = `${what}; ${how}; asked ${early ? 'before' : 'after'} that; ${lines} lines`;
    const yes = (ms: number) => a.q.refusesTyping(other, T + ms);
    a.see(again, cut);
    // Fleet knows that the first one is over, so it can be asked again: a yes waits. (Where it does not, the two that wait are not told apart.)
    if (a.why(other, again) === null) assert.ok(a.q.settlesIn(T + again) > HOOK_MS && a.q.settlesIn(T + again, true) <= HOOK_MS, `${says}: it waits`);
    const at = [again, again + 130, again + 400, again + HOOK_GIVEN_MS - 100];
    for (const ms of at) { a.see(ms, cut); assert.notEqual(yes(ms), null, `${says}: ${ms} ms`); assert.equal(a.q.refusesTyping(other, T + ms, true), a.why(other, ms), `${says}: a no`); }
    ask(again + HOOK_GIVEN_MS - 50, x);
    for (const ms of [again + HOOK_GIVEN_MS, again + HOOK_GIVEN_MS + 400, again + 60_000]) { a.see(ms, cut); assert.notEqual(yes(ms), null, `${says}: ${ms} ms, its hook came`); }
    if (OVER.findIndex(([h]) => h === how) < 4) continue;
    // Its hook never comes: it was the other one's.
    const b = besideOne(pair, screen, end, early), then = b.again + HOOK_GIVEN_MS;
    for (const ms of [b.again, then]) b.a.see(ms, cut);
    assert.deepEqual([b.a.q.settlesIn(T + then), b.a.q.refusesTyping(b.other, T + then)], [0, null], `${says}: it can be answered`);
  }
});

test('A-23 AC-6: so it is of a call answered in the terminal whose dialog was never on the screen with its top: also where all of it is drawn when it is asked again', () => {
  const [empty, fill] = ['Empty the table', 'Fill the table'].map((plan) => ({ hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode', tool_input: { plan } }));
  for (const again of [plans('Fill the table'), tall(plans('Fill the table'), 7), tall(plans('Fill the table'), 6)]) {
    const a = asked();
    a.see(0, BOX);
    a.event(100, fill);
    for (const ms of [200, 600]) a.see(ms, tall(plans('Fill the table'), 6));
    for (const ms of [1000, 2000]) a.see(ms, BOX);
    a.event(2900, empty);
    const other = { ...a.q.card! };
    for (const ms of [3000, 3130, 3000 + HOOK_GIVEN_MS - 100]) { a.see(ms, again); assert.notEqual(a.q.refusesTyping(other, T + ms), null, `${ms} ms\n${again}`); }
    a.event(3000 + HOOK_GIVEN_MS - 50, fill);
    for (const ms of [9000, 60_000]) { a.see(ms, again); assert.notEqual(a.q.refusesTyping(other, T + ms), null, 'its hook came'); }
  }
});

test('A-23 AC-6: a dialog without its top that was taken for the waiting call\'s until the repeated call\'s hook came was not surely that one\'s: its own, drawn next, takes no yes to the repeated one', () => {
  const a = asked(), ask = (ms: number, command: string) => a.event(ms, { hook_event_name: 'PermissionRequest', ...bash(command) }), cut = tall(runs('ls'), 7);
  a.see(0, BOX);
  ask(100, 'ls');
  a.see(200, cut);
  a.q.answer(true, T + 1000);
  a.see(1100, BOX);
  a.event(1200, { hook_event_name: 'PostToolUse', ...bash('ls') });
  ask(2000, 'npm test');
  a.see(2100, cut); // of ls, asked again
  ask(2400, 'ls');
  a.see(2530, cut);
  a.q.typed('1', T + 2600);
  for (const ms of [2700, 2700 + DIALOG_GONE_MS + 100]) a.see(ms, BOX);
  for (const ms of [3600, 3600 + HOOK_GIVEN_MS]) { a.see(ms, cut); assert.match(a.q.refusesTyping(a.q.card!, T + ms) ?? 'typed', /^It asks for more than one thing at once/, `${ms} ms, of npm test`); }
});

test('A-23 AC-6: where nothing tells whose a dialog without its top is, and a call ends beside it, the same few lines can be that call\'s next dialog: a yes to the one that waits waits anew', () => {
  const a = asked(), ask = (ms: number, command: string) => a.event(ms, { hook_event_name: 'PermissionRequest', ...bash(command) }), cut = tall(runs('ls'), 6);
  a.see(0, BOX);
  ask(100, 'npm test');
  ask(110, 'ls');
  for (const ms of [200, 7000]) a.see(ms, cut);
  assert.match(a.why(a.q.card, 7000) ?? 'typed', /^It asks for more than one thing at once/);
  a.event(7010, { hook_event_name: 'PostToolUse', ...bash('ls') }); // answered in the terminal, and asked again at once: no prompt box was seen
  for (const ms of [7100, 7010 + HOOK_GIVEN_MS - 100]) { a.see(ms, cut); assert.deepEqual([a.q.card?.summary, a.q.refusesTyping(a.q.card!, T + ms) === null, a.q.settlesIn(T + ms) > 0], ['npm test', false, true], `${ms} ms`); }
  a.see(7010 + HOOK_GIVEN_MS, cut);
  assert.equal(a.q.refusesTyping(a.q.card!, T + 7010 + HOOK_GIVEN_MS), null, 'no hook came: it is its own');
});

test('A-23 AC-6: alone, a call answered in the terminal and asked again shows its words before its hook comes, as asked now: it waited for nobody until then', () => {
  const { a, was } = first();
  a.see(1000, BOX);
  a.see(1000 + DIALOG_GONE_MS, BOX);
  assert.deepEqual([a.q.card], [null]);
  for (const ms of [60_000, 60_130]) a.see(ms, runs('ls'));
  assert.deepEqual([a.q.card?.summary, a.q.card?.at, a.q.card?.seenAt], ['ls', new Date(T + 60_000).toISOString(), undefined]);
  assert.match(a.why(was, 60_130) ?? 'typed', OLD);
});

/** The same numbers for the same seed, so that a failure can be run again (random.test.ts). */
const numbers = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
/**
 * Calls of PAIRS asked over and over, up to three at once, each time but its first perhaps drawn before its hook, answered on the card or in the terminal: what went wrong, and how many answers were typed.
 * `cut`: some dialogs are taller than the screen, so that more or less of their end is all that is drawn, and a no is not waited for: it allows nothing, whichever call it goes to.
 */
function rounds(seed: number, cut = false): { wrong: string[]; typed: number } {
  const rnd = numbers(seed), pick = <V>(of: readonly V[]): V => of[Math.floor(rnd() * of.length)];
  const { q } = asked(), log: string[] = [], out = { wrong: [] as string[], typed: 0 }, before = new Set<object>(), open: Array<{ call: Record<string, unknown>; screen: string; hookAt: number | null }> = [];
  const some = [pick(PAIRS), pick(PAIRS)].flatMap(([, x, y, screen]) => [{ call: x, screen }, { call: y, screen }]);
  let now = T;
  const says = (call: object) => JSON.stringify((call as { tool_input: object }).tool_input), hook = (name: string, call: object) => { q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: name, ...call })!, now); log.push(`${now - T} ${name} ${says(call)}`); };
  const pass = (ms: number, screen: string) => {
    for (const until = now + ms; now < until;) {
      now = Math.min(now + 130, until);
      for (const x of open) if (x.hookAt !== null && x.hookAt <= now) { x.hookAt = null; hook('PermissionRequest', x.call); }
      q.see(classifyScreen(screen.replaceAll('\r', '')), now);
    }
  };
  pass(1, BOX);
  for (let step = 0; step < 14; step++) {
    if (open.length < 3 && rnd() < 0.6) {
      const a = pick(some), late = before.has(a.call) && !open.length && rnd() < 0.7;
      now += 20;
      open.push({ ...a, screen: cut && rnd() < 0.7 ? tall(a.screen, pick([6, 7, 8, 9, 10])) : a.screen, hookAt: late ? now + pick([60, 200, 900, 3000, 4900]) : null });
      if (!late) hook('PermissionRequest', a.call);
    }
    if (!open.length) { pass(400, BOX); continue; }
    const [x] = open;
    pass(pick([130, 260, 700, 3000]), x.screen);
    const here = rnd() > 0.3, card = q.card;
    let no = false;
    if (here) {
      if (!card) continue;
      no = cut && rnd() < 0.3;
      pass(q.settlesIn(now, no), x.screen); // as an answer waits
      if (q.refusesTyping(card, now, no) !== null) continue;
      const its = hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: 'PermissionRequest', ...x.call })!.asked!;
      out.typed++;
      // (One read from the screen, its hook still to come, says only what the dialog asks.)
      if (!no && !/^(?:Do|Would) you /.test(card.summary) && (card.tool !== its.tool || card.summary !== its.summary)) out.wrong.push([...log, `${now - T} the answer to ${card.summary} went into the dialog of ${says(x.call)}`].join('\n'));
    }
    if (here) q.answer(cut ? !no : rnd() < 0.7, now); else q.typed('1', now);
    log.push(`${now - T} answered ${here ? 'on the card' : 'in the terminal'}`);
    open.shift();
    before.add(x.call);
    if (x.hookAt !== null) { now += 10; hook('PermissionRequest', x.call); }
    if (rnd() < 0.5) hook('PostToolUse', x.call);
    if (rnd() < 0.7 || !open.length) pass(pick([130, 900]), BOX);
  }
  return out;
}

test('A-23 AC-6: whatever the order, however late a repeated call\'s hook comes, and wherever it was answered: no answer goes into the dialog of another call', () => {
  let typed = 0;
  for (let seed = 1; seed <= 1200; seed++) {
    const r = rounds(seed);
    typed += r.typed;
    assert.deepEqual(r.wrong, [], `seed ${seed}:\n${r.wrong[0]}`);
  }
  assert.ok(typed > 2500, `it answers enough to say something: ${typed}`);
});

test('A-23 AC-6: nor where the tops of some dialogs are off the screen: no yes goes into the dialog of another call', () => {
  let typed = 0;
  for (let seed = 1; seed <= 1200; seed++) {
    const r = rounds(seed, true);
    typed += r.typed;
    assert.deepEqual(r.wrong, [], `seed ${seed}:\n${r.wrong[0]}`);
  }
  assert.ok(typed > 1500, `it answers enough to say something: ${typed}`);
});
