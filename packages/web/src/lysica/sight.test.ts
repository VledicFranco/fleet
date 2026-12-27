// What stays in sight in her conversation as what she asks there comes, is answered and is followed by the next (H-21): the line that is written in or listens,
// else the question from its beginning. Where a page without a browser scrolls to is only which of them it was: how much of it is in sight then, her-question.spec.ts says.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRef } from 'react';
import { wsManager } from '../data/index.ts';
import { brought, broughtAs, calls, draw, hub, hubSocket, microphone, newPage, refusal, wait, type Drawn } from '../page.testkit.ts';
import { LysicaFace } from './Face.tsx';
import { LysicaView } from './LysicaView.tsx';
import { recorder } from './talk.ts';

microphone();
const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
const card = (id: string, what: string, day: number, state = 'open') => ({ id, what, why: 'It is ready.', options: [{ id: 'now', label: 'Yes', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }], recommend: 'now', undo: 'Roll back.', asker: { kind: 'session', name: 'Lysica', sessionId: 'l', nodeId: 'n' }, by: 'supervisor', createdAt: '2026-01-01T00:00:00Z', until: `2026-01-0${day}T00:00:00Z`, state });
const ONE = 'The first one?', TWO = 'The second one?';

/** What scrolls as one, under the canvas: her conversation itself. */
const around = createRef<HTMLDivElement>(), panel = { get current() { return around.current!.querySelector('.lys') as unknown as HTMLDivElement; } };
/** Her conversation, with her there or not, and what the hub says. */
async function page(sessions: object[], use: (p: Drawn, says: (m: object) => Promise<void>) => Promise<void>): Promise<void> {
  hub.set('/api/lysica', () => ({ session: sessions[0] ?? null, gemini: true, retired: [], keeper: { state: sessions.length ? 'awake' : 'asleep' }, lastReply: null }));
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  hub.set('/api/lysica/media', () => ({ items: [] }));
  const { opens, says } = hubSocket();
  wsManager.start();
  await opens({ nodes: [{ id: 'n', name: 'desk', online: true }], sessions });
  const p = await draw(createElement('div', { ref: around }, createElement(LysicaView)));
  try { await wait(50); await use(p, says); } finally { await p.close(); }
}
beforeEach(() => { wsManager.stop(); recorder.cancel(); newPage(); });

test('H-21 AC-4: her conversation shows what she asks with its answers while she sleeps, and an answer given there arrives', async () => {
  await page([], async (p, says) => {
    await says({ t: 'cards', cards: [card('c1', ONE, 5)] });
    assert.match(p.text('lys-waking') ?? '', /is asleep/);
    assert.match(p.text('asked-here') ?? '', /The first one\?.*Undo: Roll back\..*Yes.*Wait/s);
    await wait(500);
    await p.tap('card-option-later');
    assert.deepEqual(calls.filter((c) => c.path.startsWith('/api/cards/')).map((c) => [c.path, c.body]), [['/api/cards/c1/answer', { option: 'later' }]]);
  });
});

for (const [what, begin] of [['is written in', (p: Drawn) => p.focus('lys-input')], ['listens', () => act(async () => { await recorder.start(() => undefined); })]] as const) {
  test(`H-21: a line to her that ${what} stays in sight as her question comes, and as the next takes its place or the rule its answer offers comes under it`, async () => {
    await page([her], async (p, says) => {
      await says({ t: 'cards', cards: [card('c1', ONE, 4)] });
      assert.deepEqual(brought, [], 'nobody writes or speaks');
      await begin(p);
      // The line as a whole, with its buttons: they are icons, and say nothing in words.
      const lines = async (m: object, ms = 1000) => { brought.length = broughtAs.length = 0; await says(m); await wait(ms); assert.ok(broughtAs.every((x) => x.split(' ').includes('lys-composer')) && brought.every((x) => !x.includes('one?')), `${broughtAs} ${brought}`); return brought.length; };
      assert.equal(await lines({ t: 'card', card: card('c2', TWO, 5) }), 0, 'behind the one on show it moves nothing');
      assert.equal(await lines({ t: 'card', card: card('c1', ONE, 4, 'answered') }, 800), 0, 'an answered one is still there');
      assert.equal(await lines({ t: 'rules', rules: [], offers: [{ id: 'c1', words: 'End idle workers.', until: '2026-01-02T00:00:00Z' }] }, 50), 1, 'the rule');
      assert.equal(await lines({ t: 'hub', hub: null }), 1, 'the next question');
      assert.match(p.text('asked-here') ?? '', /The second one\?.*End idle workers/s);
      assert.equal(await lines({ t: 'card', card: card('c2', TWO, 5, 'answered') }), 1, 'the rule alone is another height');
      assert.equal(await lines({ t: 'rules', rules: [], offers: [] }), 1);
      assert.equal(p.text('asked-here'), null);
      assert.equal(await lines({ t: 'card', card: card('c3', TWO, 6) }), 1, 'one that comes where none stood');
    });
  });
}

test('H-21, ADR-038: how workers should be managed, as it is written behind her own tab, stays in sight as the line to her does; a switch there that was tapped keeps the keyboard, and is no writing', async () => {
  hub.set('/api/idle/page', () => ({ on: true, notes: { hour: 0, day: 0 }, preferences: [], offers: [] }));
  await page([her], async (p, says) => {
    await p.tap('lys-tab-her');
    await p.focus('preference-text');
    await says({ t: 'cards', cards: [card('c1', ONE, 4), card('c2', TWO, 5), card('c3', 'The third one?', 6)] });
    const next = async (id: string, what: string, day: number) => { brought.length = 0; await says({ t: 'card', card: card(id, what, day, 'answered') }); await wait(1000); return brought.map((x) => /one\?/.test(x)); };
    assert.deepEqual(brought.map((x) => /one\?/.test(x)), [false], 'the first to come moves it as well');
    assert.deepEqual(await next('c1', ONE, 4), [false]);
    await p.focus('lys-idle');
    assert.deepEqual(await next('c2', TWO, 5), [true]);
  });
});

test('H-21 AC-5: nobody writes: the next question is shown from its beginning as it takes the place of the one before it, also where a button of the line has the keyboard; the first to come moves nothing', async () => {
  await page([her], async (p, says) => {
    await p.focus('lys-send');
    await says({ t: 'cards', cards: [card('c1', ONE, 4), card('c2', TWO, 5)] });
    await says({ t: 'card', card: card('c1', ONE, 4, 'answered') });
    await wait(800);
    assert.deepEqual(brought, []);
    await wait(200);
    assert.equal(brought.length, 1);
    assert.match(brought[0], /^\s*Lysica.*The second one\?/);
  });
});

test('H-21 AC-5: who has scrolled past her question keeps the conversation where it is as the next takes its place, shorter or longer, however often, until they scroll back themselves', async () => {
  await page([her], async (p, says) => {
    const all = [['a', 4], ['b', 2], ['c', 2], ['d', 4], ['e', 2]].map(([id, n], i) => { const c = card(id as string, `Is it ${id}?`, i + 2); return { ...c, options: Array.from({ length: n as number }, (_, k) => ({ ...c.options[k % 2], id: `o${k}` })), recommend: 'o0' }; });
    await says({ t: 'cards', cards: all });
    const box = panel.current!, line = () => p.down('lys-input') - box.scrollTop, foot = () => box.querySelector('.asked-here')!.getBoundingClientRect().bottom - box.getBoundingClientRect().top;
    /** Answered on another device; the browser tells of the scroll later, if there was one. */
    const next = async (n: number) => { await says({ t: 'card', card: { ...all[n], state: 'answered' } }); await wait(1000); assert.match(p.text('asked-here') ?? '', new RegExp(`Is it ${all[n + 1].id}\\?`)); await p.lay('lysica-view', {}); };
    // At its end the card is ten above the top.
    const end = box.getBoundingClientRect().height - foot() - 10;
    await p.lay('lysica-view', { clientHeight: end });
    await p.lay('lysica-view', { scrollTop: 1e6 });
    assert.equal(foot(), -10);
    const was = line(), top = box.scrollTop;
    // What is under it got twenty shorter with it (her state in fewer lines): the page ends before that.
    await p.lay('lysica-view', { clientHeight: end + 20 }, false);
    await next(0);
    assert.deepEqual(brought, []);
    assert.ok(box.scrollTop < top - 20, 'it was cut');
    assert.equal(line(), was + 20, 'as far as there is a page');
    await next(1);
    assert.deepEqual(brought, []);
    assert.equal(line(), was + 20, 'the browser cut it: they did not scroll back');
    await next(2);
    assert.equal(line(), was + 20, 'a longer one');
    assert.deepEqual(brought, []);
    await p.lay('lysica-view', { scrollTop: 0 });
    await next(3);
    assert.equal(brought.length, 1);
    assert.match(brought[0], /Is it e\?/);
  });
});

/** Five of hers, one after another; how far down her page the last answer of the first begins, and what follows an answer to the one on show. */
const five = async (p: Drawn, says: (m: object) => Promise<void>) => {
  const all = ['a', 'b', 'c', 'd', 'e'].map((id, i) => card(id, `Is it ${id}?`, i + 2));
  await says({ t: 'cards', cards: all });
  await wait(500); // it takes no tap until it stood there a moment
  return { answer: p.down('card-option-later') - p.down('lysica-view'), next: async (n: number) => { await says({ t: 'card', card: { ...all[n], state: 'answered' } }); await wait(1000); assert.match(p.text('asked-here') ?? '', new RegExp(`${all[n + 1].what.slice(0, -1)}\\?`)); } };
};

test('H-21 AC-5: who reads on is who has no answer of hers whole in sight any more: while one is, the next question is shown from its beginning', async () => {
  for (const [beyond, times] of [[0, 1], [1, 0]]) {
    await page([her], async (p, says) => {
      const { answer, next } = await five(p, says);
      await p.lay('lysica-view', { clientHeight: 60, scrollTop: answer + beyond });
      await next(0);
      assert.equal(brought.length, times, `${beyond}`);
    });
    wsManager.stop();
    newPage();
  }
});

test('H-21 AC-5: her page gets shorter under who reads on, by her own state or the next question: that is not them scrolling back, and what comes still moves nothing; who answers one here sees the next from its beginning, once', async () => {
  await page([her], async (p, says) => {
    const { next } = await five(p, says), box = panel.current!, small = { clientHeight: 60, scrollTop: 1e6 };
    await p.lay('lysica-view', small);
    // The browser cuts it, and tells so, twice: all of the question is in sight.
    await p.lay('lysica-view', { clientHeight: box.scrollHeight });
    await p.lay('lysica-view', {});
    assert.equal(box.scrollTop, 0);
    await next(0);
    await next(1);
    assert.deepEqual(brought, []);
    await wait(500); // sooner it is no answer
    await p.tap('card-option-later');
    assert.equal(calls.filter((c) => c.path === '/api/cards/c/answer').length, 1);
    await p.lay('lysica-view', small); // as a browser that puts it back where it was before the cut
    await next(2);
    assert.equal(brought.length, 1);
    assert.match(brought[0], /Is it d\?/);
    await p.lay('lysica-view', { scrollTop: 0 });
    await p.lay('lysica-view', small);
    await next(3);
    assert.equal(brought.length, 1, 'they went on to the conversation');
  });
});

const RULE = { t: 'rules', rules: [], offers: [{ id: 'a', words: 'End idle workers.', until: '2026-01-02T00:00:00Z' }] };

/** What they tapped answered nothing of what is asked in front. */
const TAPS: Array<[string, (p: Drawn, says: (m: object) => Promise<void>, next: (n: number) => Promise<void>) => Promise<number>]> = [
  ['a tap that came while the answers were held', async (p, says) => { await says({ t: 'card', card: { ...card('a', 'Is it a, or not?', 2) } }); await p.tap('card-option-later'); assert.equal(calls.filter((c) => c.path.endsWith('/answer')).length, 0); return 0; }],
  ['an answer that was refused', async (p) => { hub.set('/api/cards/a/answer', () => { throw refusal('Not now', 503); }); await p.tap('card-option-later'); await wait(100); assert.equal(p.props('card-option-later').disabled, false, 'it can be answered again'); return 0; }],
  ['a no to the rule under it', async (p, says, next) => { await next(0); await says(RULE); await wait(500); await p.tap('rule-decline'); assert.equal(calls.filter((c) => c.path === '/api/cards/a/rule').length, 1); await says({ t: 'rules', rules: [], offers: [] }); await wait(1000); assert.doesNotMatch(p.text('asked-here') ?? '', /End idle/); return 1; }],
];
for (const [what, tap] of TAPS) {
  test(`H-21 AC-5: ${what} is no answer to what she asks: who then goes on to the conversation stays there as the next question comes, at once or a minute later`, async () => {
    for (const reads of [0, 60_000]) {
      await page([her], async (p, says) => {
        const { next } = await five(p, says), at = await tap(p, says, next);
        brought.length = 0;
        await p.lay('lysica-view', { clientHeight: 60, scrollTop: 1e6 });
        await wait(reads);
        await next(at);
        assert.deepEqual(brought, [], `${reads}`);
      });
      wsManager.stop();
      newPage();
    }
  });
}

test('H-21 AC-5: who answers one is shown the next from its beginning, also where the rule of that answer comes under it first and the browser puts the page back where it cut it, or no reply comes to it; not if they go on to the conversation themselves meanwhile', async () => {
  for (const [goes, reply, times] of [[false, true, 1], [false, false, 1], [true, true, 0]] as const) {
    await page([her], async (p, says) => {
      if (!reply) hub.set('/api/cards/a/answer', () => { throw new TypeError('Failed to fetch'); });
      const { next } = await five(p, says), box = panel.current!, small = { clientHeight: 60, scrollTop: 1e6 };
      await p.lay('lysica-view', small);
      await p.lay('lysica-view', { clientHeight: box.scrollHeight });
      await wait(500);
      await p.tap('card-option-later');
      assert.equal(calls.filter((c) => c.path === '/api/cards/a/answer').length, 1);
      await says({ t: 'card', card: { ...card('a', 'Is it a?', 2), state: 'answered' } });
      await p.lay('lysica-view', { clientHeight: 60 }, false);
      await says(RULE);
      assert.match(p.text('asked-here') ?? '', /Is it a\?.*End idle/s);
      await p.lay('lysica-view', { scrollTop: 1e6 });
      // They scroll: the page is as long as it was, and only where it stands is another.
      if (goes) await p.lay('lysica-view', { scrollTop: box.scrollTop - 5 });
      await next(0);
      assert.equal(brought.length, times, `${goes} ${reply}`);
      if (times) assert.match(brought[0], /Is it b\?/);
    });
    wsManager.stop();
    newPage();
  }
});

test('H-21 AC-5: an answer brings them to the next question alone: who wrote to her as that came and leaves the line stays there from then on', async () => {
  await page([her], async (p, says) => {
    const { next } = await five(p, says);
    await p.tap('card-option-later');
    await p.focus('lys-input');
    await p.lay('lysica-view', { clientHeight: 60, scrollTop: 1e6 }, false); // where the line is, before the browser tells of it
    await next(0);
    brought.length = 0;
    await p.focus(null);
    await next(1);
    assert.deepEqual(brought, []);
  });
});

test('H-21 AC-5: who reads on stays there also where one question follows another before the browser tells of a scroll; and once none is left, the next to come moves nothing', async () => {
  await page([her], async (p, says) => {
    const all = [4, 2, 4].map((n, i) => { const c = card(`c${i}`, `Is it ${i}?`, i + 2); return { ...c, options: Array.from({ length: n }, (_, k) => ({ ...c.options[k % 2], id: `o${k}` })), recommend: 'o0' }; });
    await says({ t: 'cards', cards: all });
    const box = panel.current!, line = () => p.down('lys-input') - box.scrollTop, over = async (n: number) => { await says({ t: 'card', card: { ...all[n], state: 'answered' } }); await wait(1000); };
    const end = box.getBoundingClientRect().height - (box.querySelector('.asked-here')!.getBoundingClientRect().bottom - box.getBoundingClientRect().top) - 10;
    await p.lay('lysica-view', { clientHeight: end });
    await p.lay('lysica-view', { scrollTop: 1e6 });
    const was = line();
    await p.lay('lysica-view', { clientHeight: end + 20 }, false);
    await over(0);
    assert.equal(line(), was + 20, 'as far as there is a page');
    await p.lay('lysica-view', { clientHeight: end }, false); // her state takes its lines again: there is room below
    await over(1);
    assert.equal(line(), was + 20, 'a longer one: where they are, not where they were');
    await over(2);
    assert.equal(p.text('asked-here'), null);
    const top = box.scrollTop;
    await says({ t: 'card', card: card('new', ONE, 6) });
    assert.equal(box.scrollTop, top);
    assert.deepEqual(brought, []);
  });
});

test('H-21 AC-5: where the page ends too soon to keep the conversation in its place, a longer question brings an answer of its own back into sight: they did not scroll there, so they still read on as the one after it comes', async () => {
  await page([her], async (p, says) => {
    const all = [2, 4, 2].map((n, i) => { const c = card(`c${i}`, `Is it ${i}?`, i + 2); return { ...c, options: Array.from({ length: n }, (_, k) => ({ ...c.options[k % 2], id: `o${k}` })), recommend: 'o0' }; });
    await says({ t: 'cards', cards: all });
    const box = panel.current!, over = async (n: number) => { await says({ t: 'card', card: { ...all[n], state: 'answered' } }); await wait(1000); };
    /** How far the last answer begins under the top. */
    const last = () => [...box.querySelector('.asked-here')!.querySelectorAll('.btn')].at(-1)!.getBoundingClientRect().top - box.getBoundingClientRect().top;
    await p.lay('lysica-view', { clientHeight: box.getBoundingClientRect().height - last() - 10 });
    await p.lay('lysica-view', { scrollTop: 1e6 });
    assert.equal(last(), -10);
    const was = box.scrollTop;
    // What is under it got thirty shorter with it.
    await p.lay('lysica-view', { clientHeight: box.clientHeight + 30 }, false);
    await over(0);
    assert.ok(box.scrollTop > was, 'it was moved down');
    assert.equal(last(), 20, 'not far enough');
    await p.lay('lysica-view', {}); // the browser tells of it
    await over(1);
    assert.match(p.text('asked-here') ?? '', /Is it 2\?/);
    assert.deepEqual(brought, []);
  });
});

test('H-21 AC-4: her state in her conversation names the question that stands there, and her face on the map the one that ends first; answered, it names the next', async () => {
  await page([her], async (panel, says) => {
    const face = await draw(createElement(LysicaFace));
    const lines = () => [panel.text('lys-status'), face.text('lys-face-status')];
    await says({ t: 'cards', cards: [card('c2', TWO, 5)] });
    await says({ t: 'card', card: card('c1', ONE, 4) });
    assert.match(panel.text('asked-here') ?? '', /The second one\?/);
    assert.deepEqual(lines(), [`Asks you: ${TWO}`, `Asks you: ${ONE}`]);
    await says({ t: 'card', card: card('c2', TWO, 5, 'answered') });
    assert.deepEqual(lines(), Array(2).fill(`Asks you: ${ONE}`));
    await face.close();
  });
});
