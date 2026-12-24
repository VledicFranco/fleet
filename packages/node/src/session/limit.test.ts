// A limit is told once, however the terminal is sized while its notice stands on the screen: through the real mirror and classifier, off a
// screen drawn as Claude Code draws it (packages/claude/src/limit.test.ts reads one at every width). A second limit is told all the same.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { BOX, typed } from './typed.testkit.ts';

/** `text` as Claude Code breaks it in a room of so many columns: at its words, the blank between two left at a line's end or, where that is full, at the next one's start. */
const lines = (text: string, room: number) => text.split(' ').reduce((rows, word, i) => {
  if (i) rows.at(-1)!.length < room ? rows.push(`${rows.pop()} `) : rows.push(' ');
  rows.at(-1)!.length + word.length > room ? rows.push(word) : rows.push(rows.pop() + word);
  return rows;
}, ['']);
/** The notice on a terminal of so many columns, with what Claude Code offers under it. */
const notice = (said: string, cols: number) => `❯ do some work\r\n  ⎿ \u00a0${[said, '/upgrade to increase your usage limit.'].flatMap((text) => lines(text, cols - 5)).join('\r\n     ')}`;
const words = (hour: string) => `You've hit your session limit · resets ${hour} (UTC)`;
const TRUST = ' Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n enter to confirm · esc to cancel';
const WIDTHS = [120, 60, 47, 45, 30, 100, 47, 120];

function session(t: TestContext, saved?: Partial<SessionInfo>, past?: readonly string[]) {
  const w = typed(t, false, saved, past), told: string[] = [];
  (w.s as unknown as { host: { limit(_: unknown, message: string): void } }).host.limit = (_, message) => { told.push(message); };
  /** Its screen is read now, not when its timer says so. */
  const look = () => (w.s as unknown as { classify(): Promise<void> }).classify();
  /** Its terminal takes that size, and is looked at before Claude Code has drawn anything for it, then after. */
  const shows = async (cols: number, ...said: string[]) => {
    w.s.resize(cols, 30);
    await look();
    w.draw(`${said.map((n) => notice(n, cols)).join('\r\n\r\n⏺ Done.\r\n\r\n')}\r\n\r\n${BOX}`);
    await look();
  };
  const at = (cols: number, ...hours: string[]) => shows(cols, ...hours.map(words));
  const is = () => [w.s.info.state, w.s.info.limitHit?.message ?? null, told];
  const goOn = () => w.hook('UserPromptSubmit', { prompt: 'go on' });
  /** The hook of a turn that a limit ended; without words, or in others than the screen's, Fleet knows no more than that. */
  const broke = (last_assistant_message?: string) => w.hook('StopFailure', { error: 'rate_limit', last_assistant_message });
  const draws = async (screen: string) => { w.draw(screen); await look(); };
  /** The states it was told to be in, one after another. */
  const states = () => w.events.filter((e) => e.kind === 'session.state').map((e) => e.data.to);
  return { ...w, told, look, shows, at, is, goOn, broke, draws, states };
}

test('a session that went on after a limit works on, and its account is not told to be used up again, whatever size its terminal takes while the old notice stands there', async (t) => {
  for (const from of [120, 47, 30]) {
    const w = session(t);
    await w.at(from, '3am');
    assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am')]], `all of the notice is read at ${from}`);
    w.goOn();
    for (const cols of WIDTHS) {
      await w.at(cols, '3am');
      assert.deepEqual(w.is(), ['busy', null, [words('3am')]], `from ${from} to ${cols}`);
    }
  }
});

test('a session that is still limited keeps the time of its limit at every width', async (t) => {
  const w = session(t);
  await w.at(120, '3am');
  const { at } = w.s.info.limitHit!;
  for (const cols of WIDTHS) {
    await w.at(cols, '3am');
    assert.deepEqual([w.is(), w.s.info.limitHit!.at], [['limited', words('3am'), [words('3am')]], at], String(cols));
  }
});

test('nor does a cut inside a word make another limit of it, at any width, for a name of one word or of more', async (t) => {
  // The screen is read before Claude Code draws for the new width: there the terminal alone has broken the notice, wherever its line ends.
  // (Claude Code draws on the alternate screen, where xterm breaks nothing and keeps a line that is too long.)
  await Promise.all(["You've hit your session limit · resets 3am (UTC)", "You've hit your Opus weekly limit · resets Dec 16 at 10pm (Etc/UTC)", "You've hit your Opus 5.5 weekly limit · resets 3am (UTC)"].flatMap((said) => ['', '\x1b[?1049h'].flatMap((alternate) => [true, false].map(async (wentOn) => {
    const w = session(t), wrong: number[] = [];
    w.draw(alternate);
    await w.shows(120, said);
    if (wentOn) w.goOn();
    const was = [...w.is(), w.s.info.limitHit?.at];
    for (let cols = 20; cols < 120; cols++) {
      const before = w.told.length;
      await w.shows(cols, said);
      await w.shows(120, said);
      if (w.told.length > before) wrong.push(cols);
    }
    assert.deepEqual(wrong, [], `${said}: told again at these widths`);
    assert.deepEqual([...w.is(), w.s.info.limitHit?.at], was);
    assert.deepEqual(was.slice(0, 3), wentOn ? ['busy', null, [said]] : ['limited', said, [said]]);
  }))));
});

test('a limit that comes as the terminal takes a new size is told once, and has all its words as soon as they are read', async (t) => {
  for (const [cols, first] of [[24, "You've hit your ses sion limit"], [38, "You've hit your session limit"]] as const) {
    const w = session(t);
    w.draw(notice(words('3am'), 120));
    w.s.resize(cols, 30);
    await w.look();
    const { at } = w.s.info.limitHit!;
    assert.ok(w.s.info.limitHit!.message.startsWith(first) && w.s.info.limitHit!.message !== words('3am'), `read cut at ${cols}: ${w.s.info.limitHit!.message}`);
    await w.at(cols, '3am');
    assert.deepEqual([w.s.info.limitHit, w.told.length], [{ at, message: words('3am') }, 1], String(cols));
    w.goOn();
    await w.at(120, '3am');
    assert.equal(w.s.info.state, 'busy');
  }
});

test('one limit is told once where its hook brings no words that Fleet knows, whichever comes first, and a notice that another one followed is an old one', async (t) => {
  const broke = (w: ReturnType<typeof session>) => w.hook('StopFailure', { error: 'rate_limit' });
  const after = session(t);
  await after.at(120, '3am');
  const { at } = after.s.info.limitHit!;
  broke(after);
  await after.at(47, '3am');
  assert.deepEqual([after.is(), after.s.info.limitHit!.at], [['limited', words('3am'), [words('3am')]], at], 'the notice was read first');
  const before = session(t);
  broke(before);
  await before.at(47, '3am');
  assert.deepEqual(before.is(), ['limited', words('3am'), ['Usage limit reached']], 'the hook came first: the notice brings its words');
  // No prompt was seen between the two (its hook can be lost).
  await before.at(120, '3am', '8am');
  await before.at(120, '3am');
  assert.deepEqual(before.is(), ['limited', words('8am'), ['Usage limit reached', words('8am')]]);
});

test('a limit whose hook brings no words has those of the notice that stands under the last prompt, also where a limit it went on after had the very same; one above that prompt is the old one, and says nothing of this', async (t) => {
  const w = session(t);
  await w.at(120, '3am');
  w.goOn();
  w.broke('API Error: Rate limit reached');
  await w.at(120, '3am', '3am');
  assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am'), 'Usage limit reached']], 'the same hour, a day later');
  // The hook comes before its notice is drawn, as the old one still stands there.
  const v = session(t);
  await v.at(120, '3am');
  v.goOn();
  v.broke();
  await v.draws(`${notice(words('3am'), 120)}\r\n\r\n❯ go on\r\n\r\n${BOX}`);
  assert.deepEqual(v.is(), ['limited', 'Usage limit reached', [words('3am'), 'Usage limit reached']], 'no hour rather than a wrong one');
  await v.at(120, '3am', '8am');
  assert.deepEqual(v.is(), ['limited', words('8am'), [words('3am'), 'Usage limit reached']], 'and told once');
  // At a limit as the node started again.
  const was = saved('3am'), r = session(t, was);
  await r.at(120, '3am');
  r.broke();
  await r.at(120, '3am', '3am');
  assert.deepEqual(r.is(), ['limited', words('3am'), ['Usage limit reached']]);
  assert.ok(r.s.info.limitHit!.at > was.limitHit.at);
});

test('a second limit is told from the screen alone, at every width, with the old notice above it or not; an older one that the owner scrolls to is not', async (t) => {
  for (const cols of [120, 47, 30]) for (const above of [['3am'], []]) {
    const w = session(t);
    await w.at(120, '3am');
    w.goOn();
    await w.at(cols, '3am');
    await w.at(cols, ...above, '8am');
    assert.deepEqual(w.is(), ['limited', words('8am'), [words('3am'), words('8am')]], String(cols));
    await w.at(cols, '3am');
    assert.deepEqual(w.is(), ['limited', words('8am'), [words('3am'), words('8am')]], 'scrolled up while it is limited');
    w.goOn();
    for (const hours of [['3am'], ['3am', '8am'], ['8am']]) await w.at(cols, ...hours);
    assert.deepEqual(w.is(), ['busy', null, [words('3am'), words('8am')]], 'scrolled up while it works');
  }
});

test('the hook tells a limit in the words that the screen shows, so one limit is told once; one whose words Fleet does not know is still told', async (t) => {
  const w = session(t), broke = (last_assistant_message?: string) => w.hook('StopFailure', { error: 'rate_limit', error_details: '429', last_assistant_message });
  await w.at(47, '3am');
  broke(words('3am'));
  await w.at(47, '3am');
  assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am')]]);
  w.goOn();
  broke(words('3am'));
  assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am'), words('3am')]], 'the same hour, a day later: only the hook can tell');
  w.goOn();
  broke('API Error: Rate limit reached');
  assert.deepEqual(w.is(), ['limited', 'Usage limit reached', [words('3am'), words('3am'), 'Usage limit reached']]);
});

test('a limit with the very words of the one it stands at is another where the hook tells of it more than a minute later, though no prompt of that turn was seen: it has a time of its own, and its account is told', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const w = session(t);
  await w.at(120, '3am');
  const { at } = w.s.info.limitHit!, later = (ms: number) => { t.mock.timers.tick(ms); w.hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } }); w.broke(words('3am')); };
  later(50_000);
  assert.deepEqual([w.is(), w.s.info.limitHit!.at], [['limited', words('3am'), [words('3am')]], at], 'the hook of the notice that was read first, late');
  later(5 * 3_600_000);
  assert.deepEqual([w.is(), Date.parse(w.s.info.limitHit!.at) - Date.parse(at)], [['limited', words('3am'), [words('3am'), words('3am')]], 5 * 3_600_000 + 50_000]);
});

test('a session that a late hook called at work is limited again by the notice that still stands there, no prompt having gone past it: by the same limit, with its time, which its account is not told again', async (t) => {
  const w = session(t);
  await w.at(120, '3am');
  const { limitHit } = w.s.info;
  w.hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(w.s.info.state, 'busy');
  await w.at(45, '3am');
  assert.deepEqual([w.is(), w.s.info.limitHit], [['limited', words('3am'), [words('3am')]], limitHit]);
  // The hook of the limit itself comes behind that one, in words Fleet does not know.
  w.hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  w.hook('StopFailure', { error: 'rate_limit' });
  assert.deepEqual([w.is(), w.s.info.limitHit], [['limited', words('3am'), [words('3am')]], limitHit]);
});

/** A session that ran out an hour ago, as a node that starts again reads it. */
const saved = (hour: string) => ({ state: 'limited', limitHit: { at: new Date(Date.now() - 3_600_000).toISOString(), message: words(hour) } }) satisfies Partial<SessionInfo>;

test('a limit that a session had before a restart of the node keeps its time as the resumed conversation draws its notice, at any width, and its account is not told it again', async (t) => {
  for (const cols of [120, 47]) {
    const was = saved('3am'), w = session(t, was);
    await w.at(cols, '3am');
    await w.at(120, '3am');
    assert.deepEqual([w.is(), w.s.info.limitHit], [['limited', words('3am'), []], was.limitHit], String(cols));
    w.goOn();
    await w.at(47, '3am');
    assert.deepEqual(w.is(), ['busy', null, []], 'and once it went on, that notice is an old one');
  }
});

/** What the node writes down of the limits this session went on after, read again. */
const written = (w: ReturnType<typeof session>): string[] => JSON.parse(JSON.stringify(w.s.pastLimits));

test('a limit that a session had gone on after before a restart of the node is an old one after it too, at any width and scrolled to alone: the session is at rest, and its account is not told; the next one is told', async (t) => {
  for (const cols of [120, 47, 30]) {
    const before = session(t);
    await before.at(120, '3am');
    before.goOn();
    await before.at(120, '3am', '8am');
    before.goOn();
    const w = session(t, { state: 'busy' }, written(before));
    for (const hours of [['3am', '8am'], ['8am'], ['3am']]) {
      await w.at(cols, ...hours);
      assert.deepEqual(w.is(), ['idle', null, []], `${hours} at ${cols}`);
    }
    await w.at(cols, '8am', '11am');
    assert.deepEqual(w.is(), ['limited', words('11am'), [words('11am')]], String(cols));
    w.goOn();
    assert.deepEqual(written(w), ['3am', '8am', '11am'].map(words), 'and so on over the next restart');
    w.hook('StopFailure', { error: 'rate_limit', last_assistant_message: words('3am') });
    assert.deepEqual(w.is(), ['limited', words('3am'), [words('11am'), words('3am')]], 'one with the words of an old one is told by its hook');
  }
});

test('of the limits a session went on after the last 50 are kept, one that came again among the last', (t) => {
  const w = session(t), said = (n: number) => `You've hit your weekly limit · resets Jan ${n % 28 + 1}, ${2027 + Math.floor(n / 28)}, 3am (UTC)`;
  for (const n of [...Array(60).keys(), 12]) {
    w.hook('StopFailure', { error: 'rate_limit', last_assistant_message: said(n) });
    assert.equal(w.s.info.limitHit?.message, said(n));
    w.goOn();
  }
  assert.deepEqual(written(w), [...Array(60).keys()].filter((n) => n >= 10 && n !== 12).concat(12).map(said));
});

test('one that it runs into after that restart is told, with a time of its own: from the screen where its words are others, and by the hook of the turn that ended, whatever its words', async (t) => {
  const other = session(t, saved('3am'));
  await other.at(120, '3am');
  await other.at(120, '3am', '8am');
  assert.deepEqual(other.is(), ['limited', words('8am'), [words('8am')]]);
  for (const said of [words('3am'), undefined]) {
    const was = saved('3am'), w = session(t, was);
    await w.at(120, '3am');
    w.hook('StopFailure', { error: 'rate_limit', last_assistant_message: said }); // (its prompt's hook was lost)
    await w.at(47, '3am');
    assert.equal(w.told.length, 1, 'told, once');
    assert.ok(w.s.info.limitHit!.at > was.limitHit.at);
  }
});

test('a session that starts again at its limit is never told to be at rest between the two: a prompt of Fleet\'s would go in', async (t) => {
  const w = session(t);
  await w.at(120, '3am');
  await w.s.stop({ replacing: true });
  w.events.length = 0;
  w.s.start(true); // no hook of its start came yet
  await w.at(120, '3am');
  await w.look();
  assert.deepEqual(w.states(), ['spawning', 'limited']);
});

test('nor where its start hook comes before its screen is read, as after most restarts of the node: it starts until its screen says where it is, at its limit or at its prompt', async (t) => {
  const [w, rest] = [session(t, saved('3am')), session(t, saved('3am'))]; // (their start hook came)
  await w.at(120, '3am');
  assert.deepEqual([w.states(), w.told], [['spawning', 'limited'], []]);
  assert.equal(rest.s.info.state, 'spawning');
  await rest.draws(BOX);
  assert.deepEqual([rest.states(), rest.told], [['spawning', 'idle'], []], 'its conversation shows no notice');
});

test('a session that is past the question of its start, its notice drawn and its prompt box not yet, is told to be limited once: each time is one more that a rotation would act on', async (t) => {
  const w = session(t, saved('3am'));
  await w.draws(TRUST);
  assert.equal(w.s.info.state, 'gate');
  await w.draws(notice(words('3am'), 120));
  await w.at(120, '3am');
  assert.deepEqual([w.states(), w.s.info.gate], [['spawning', 'gate', 'limited'], null]);
});

test('the limit that a session was at as it was handed to another account is an old one there, however it was told and whenever its notice is seen: the new account is not told to be used up, until it is', async (t) => {
  /** Its next claude starts, on the other account, and its start hook came. */
  const moved = async (w: ReturnType<typeof session>) => {
    await w.s.stop({ replacing: true });
    w.s.clearLimit();
    w.s.start(true);
    w.hook('SessionStart');
    await w.draws(BOX);
  };
  const [hook, scrolled, wordless] = [session(t), session(t), session(t)];
  hook.broke(words('3am'));
  await moved(hook);
  await hook.at(120, '3am');
  assert.deepEqual(hook.is(), ['idle', null, [words('3am')]]);
  // Its conversation is long: the notice is first seen as the owner scrolls back to it, a prompt having been taken.
  scrolled.broke(words('3am'));
  await moved(scrolled);
  scrolled.goOn();
  await scrolled.at(47, '3am');
  assert.deepEqual(scrolled.is(), ['busy', null, [words('3am')]]);
  // Only its hook had told of it, without words, and it was moved before its notice was read: nothing ran there yet that could have hit a limit.
  wordless.broke();
  await moved(wordless);
  await wordless.at(120, '3am');
  assert.deepEqual(wordless.is(), ['idle', null, ['Usage limit reached']]);
  wordless.goOn();
  await wordless.at(47, '3am');
  assert.equal(wordless.s.info.state, 'busy');
  await wordless.at(47, '3am', '8am');
  assert.deepEqual(wordless.is(), ['limited', words('8am'), ['Usage limit reached', words('8am')]], 'one of the new account is told');
});
