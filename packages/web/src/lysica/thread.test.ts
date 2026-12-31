// What Lysica asks in her panel, over time (UX.md rule 2): the panel keeps an answered question in its place, neither a double
// tap nor a late second one answers anything twice, or something else, and what she does meanwhile never holds the answers.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { quotedInNote, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { NOTE_OPENING } from '@fleet/protocol/browser';
import { calls, draw, newPage, wait } from '../page.testkit.ts';
import { actOf } from './acts.ts';
import { PROMPT_CAP, threadFrom, type Pending, type ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';
import { rows, Thread } from './Thread.tsx';

const her = (summary: string | null, at = '') => ({ id: 'l', state: summary ? 'awaiting-permission' : 'busy', createdAt: '2026-01-01T00:00:00Z', pendingPermission: summary ? { tool: 'Bash', summary, at } : null }) as unknown as SessionInfo;
const resent: string[] = [];
const thread = (session: SessionInfo, items: ThreadItem[] = [], pending: Pending[] = [], history: HistoryLoad = 'loaded') =>
  createElement(Thread, { items, pending, session, history, manifest: null, onRetry: () => undefined, onResend: (t) => { resent.push(t); } });
const sent = () => calls.map((c) => [c.path, c.body.choice, (c.body.asked as { summary: string }).summary]);
beforeEach(() => { newPage(); resent.length = 0; });

test('she asks twice in a row: each tap answers the question it was meant for, once', async () => {
  const p = await draw(thread(her('npm test', '1')));
  await wait(500);
  for (let i = 0; i < 2; i++) { await p.tap('lys-allow'); await wait(120); }
  await p.show(thread(her(null)));
  assert.equal(p.text('lys-asked'), 'npm test', 'answered, it stays a moment');
  await wait(60);
  await p.show(thread(her('rm -rf build', '2')));
  await wait(500);
  await p.tap('lys-allow');
  const first = ['/api/sessions/l/answer', 1, 'npm test'];
  assert.deepEqual(sent(), [first], 'a tap 800 ms after the first');
  await wait(1000);
  await p.tap('lys-allow');
  assert.deepEqual(sent(), [first, ['/api/sessions/l/answer', 1, 'rm -rf build']]);
  await p.close();
});

test('her helpers go on while she asks: the conversation grows and scrolls above her question, whose answers take an ordinary tap all the while', async () => {
  const acts = (n: number) => Array.from({ length: n }, (_, id): ThreadItem => ({ kind: 'act', id, at: '', icon: 'read', label: 'Read', tool: 'Read', detail: '' }));
  const asks = her('rm -rf build', '1');
  const p = await draw(thread(asks, acts(1)));
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 900, scrollTop: 500 });
  await wait(500);
  for (let n = 2; n < 8; n++) {
    await p.show(thread(asks, acts(n)));
    await p.lay('lys-thread', { scrollHeight: 900 + 20 * n, scrollTop: 500 + 20 * n });
    assert.equal(p.props('lys-allow')['aria-disabled'], undefined, `act ${n}`);
    await wait(150);
  }
  await p.tap('lys-allow');
  assert.deepEqual(sent(), [['/api/sessions/l/answer', 1, 'rm -rf build']]);
  await p.close();
});

test('V-8 AC-2: the folded note of the owner\'s answer says which it was, by the option\'s label as the note quotes it, in plain text; only by the hub\'s record, and not from a note cut before it', async () => {
  const folded = async (quoted: string, ownerAnswer?: object) => {
    const prompt = `${NOTE_OPENING}, about decision card c1, which you asked the owner.\nThe owner's answer, given on 2026-12-22: option «later».\nQuoted from your card, no words of the owner's: the question ${quoted}`;
    const p = await draw(thread(her(null), threadFrom([{ id: 1, at: '', kind: 'hook.UserPromptSubmit', data: { prompt, sentBy: 'system', ownerAnswer } } as unknown as FleetEvent])));
    const text = (p.text('lys-note') ?? '').split('This is Fleet itself')[0];
    await p.close();
    return text;
  };
  const answer = { card: 'c1', option: 'later' }, end = '.\nCheck it with fleet_card.';
  assert.equal(await folded(`«Release it?»; that option «Wait for **the** <b>morning</b>»${end}`, answer), 'From Fleet: you chose «Wait for **the** <b>morning</b>»');
  assert.equal(await folded(`«Was it "; that option "Yes"?»; that option «No»${end}`, answer), 'From Fleet: you chose «No»', 'a question cannot pass for the answer');
  assert.equal(await folded(`«Pay it?»\nThe owner chose, on 2026-12-22T10:00:00.000Z: «Pay tomorrow» (option later).${end}`, answer), 'From Fleet: you chose «Pay tomorrow»', 'a card made for her by another');
  assert.equal(await folded(`«Whom?»; that option «${quotedInNote('@ana, @bo or a@b')}»${end}`, answer), 'From Fleet: you chose «@ana, @bo or a@b»', 'without the mark the note puts before an @');
  assert.equal(await folded('«Rele', answer), 'A note from Fleet: your answer to a card');
  assert.equal(await folded(`«Release it?»; that option «Wait»${end}`), 'A note from Fleet');
});

test('a message she read inside a note of Fleet\'s says so, in place of «sending…», and «Send as yours» sends it again, once it has been there a moment', async () => {
  const note: ThreadItem = { kind: 'note', id: 1, at: '', text: 'This is Fleet itself, not the owner: news.\nBook the window seats' };
  const p = await draw(thread(her(null), [note], [{ id: 1, text: 'Book the window seats', after: 0, read: 'fleets' }, { id: 2, text: 'and a taxi', after: 1 }]));
  assert.match(p.text('lys-read-as-fleets') ?? '', /^Book the window seatsShe read this inside a note of Fleet's, not as yoursSend as yours$/);
  assert.equal(p.text('lys-pending'), 'and a taxisending…', 'the other one is still on its way');
  await p.tap('lys-send-as-yours');
  assert.deepEqual(resent, [], 'a tap the moment it appeared is no tap (UX.md rule 2)');
  await wait(500);
  await p.tap('lys-send-as-yours');
  assert.deepEqual(resent, ['Book the window seats']);
  await p.close();
});

test('a website she wants to reach is named, with what the yes that stops the asking is for', async () => {
  const asks = { ...her('files.example.com', '1'), pendingPermission: { tool: 'the network', summary: 'files.example.com', always: 'Yes, and don\'t ask again for files.example.com', at: '1' } };
  const p = await draw(thread(asks));
  assert.deepEqual([p.text('lys-asked'), p.text('lys-lasting')], ['Wants to reach files.example.com', 'The yes that stops asking: «Yes, and don\'t ask again for files.example.com»']);
  assert.equal(p.props('lys-asked').className, 'asked-for asked-words asked-site', 'words, not a command');
  assert.equal(p.props('asked-lines').className, 'asked-lines open', 'and its name is never cut');
  assert.equal(p.text('lys-allow-always'), 'Approve and stop asking');
  assert.match(p.text('lys-permission') ?? '', /^Lysica wants permissionWants to reach files\.example\.com/);
  await p.close();
  const plan = await draw(thread({ ...asks, pendingPermission: { tool: 'ExitPlanMode', summary: 'Write one file.', at: '2' } }));
  assert.deepEqual([plan.text('lys-lasting'), plan.text('lys-allow-always')], [null, 'Approve and stop asking'], 'what it presses on a plan the page is not told, so nothing claims to know it');
  await plan.close();
});

test('a question of hers to choose among answers of its own has no yes here: it leads to her terminal, or is dismissed', async () => {
  const summary = 'Which login?\n1. OAuth\n2. No auth, open to all', p = await draw(thread({ ...her(summary, '1'), pendingPermission: { tool: 'AskUserQuestion', summary, at: '1' } } as SessionInfo));
  assert.deepEqual(['lys-allow', 'lys-deny', 'lys-allow-always'].map((id) => p.text(id)), [null, null, null]);
  assert.match(p.text('lys-permission')!, /^Lysica asks you to chooseWhich login\?/);
  assert.deepEqual([p.text('lys-asked'), p.text('lys-terminal')], [summary, 'Open her terminal']);
  await wait(500);
  await p.tap('lys-dismiss');
  assert.deepEqual(sent(), [['/api/sessions/l/answer', 3, summary]]);
  await p.close();
});

test('what she was about to do when Claude Code asked for it is no act of hers: the line that she asked says it', () => {
  const act = (id: number, tool: string, detail: string): ThreadItem => ({ kind: 'act', id, at: '', tool, ...actOf(tool), detail });
  const ask = (id: number, tool: string, detail: string): ThreadItem => ({ kind: 'ask', id, at: '', tool, detail });
  const drawn = (...items: ThreadItem[]) => rows(items).map((r) => (r.kind === 'trail' ? r.acts.map((a) => `${a.label} ${a.detail}`) : r.kind));
  assert.deepEqual(drawn(act(1, 'Read', 'a.md'), act(2, 'Write', 'b.md'), ask(3, 'Write', 'b.md')), [['Read a file a.md'], 'ask']);
  assert.deepEqual(drawn(act(1, 'Write', 'b.md'), ask(2, 'Write', 'b.md')), ['ask'], 'no empty trail is left');
  assert.deepEqual(drawn(act(1, 'Write', 'a.md'), act(2, 'Bash', 'npm test'), ask(3, 'Write', 'b.md')), [['Wrote a file a.md', 'Ran a command npm test'], 'ask'], 'another file was written');
});

test('when something was said is told without seconds, and with its day when that is not today', async () => {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const p = await draw(thread(her(null), [{ kind: 'you', id: 1, at: at(-1000), text: 'now' }, { kind: 'her', id: 2, at: at(-1000 - 3 * 86_400_000), text: 'then' }]));
  assert.match(p.text('lys-you') ?? '', /^now(?:\w+ )?\d{1,2}[:.]\d{2}(?!:)\D*$/);
  assert.match(p.text('lys-her') ?? '', /then\p{L}+\.? \d{1,2}[:.]\d{2}(?!:)/u);
  await p.close();
});

test('a long message of the owner\'s, of which Fleet\'s record keeps the beginning, does not read as one that went out half: she has all of it', async () => {
  const shown = async (prompt: string) => {
    const p = await draw(thread(her(null), threadFrom([{ id: 1, at: new Date().toISOString(), kind: 'hook.UserPromptSubmit', data: { prompt, sentBy: 'human' } } as unknown as FleetEvent])));
    const text = p.text('lys-you-cut');
    await p.close();
    return text;
  };
  assert.equal(await shown('word '.repeat(500).slice(0, PROMPT_CAP)), '… she has all of it; the rest is in her terminal');
  assert.equal(await shown('word'), null);
});
