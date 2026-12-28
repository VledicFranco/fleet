// The form that connects an account and the squares of a QR code (pure), and an opened card whose list moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { ConfigField, PluginCard, PluginInstance, PluginState } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { calls, draw, hub, newPage, put, wait } from '../page.testkit.ts';
import { mend, press } from './act.ts';
import { ActButton } from './ActButton.tsx';
import { Blocks, qrPath } from './Blocks.tsx';
import { firstSentence } from './Connections.tsx';
import { missing, shownFields, startValues, valuesToSend } from './form.ts';

const FIELDS: ConfigField[] = [
  { name: 'how', label: 'How', kind: 'choice', required: true, options: [{ value: 'login', label: 'Log in' }, { value: 'address', label: 'Address' }] },
  { name: 'token', label: 'Token', kind: 'secret', required: true, when: { field: 'how', is: 'login' } },
  { name: 'address', label: 'Address', kind: 'text', required: true, when: { field: 'how', is: 'address' } },
  { name: 'days', label: 'Days', kind: 'number', initial: 14 },
  { name: 'risk', label: 'I accept', kind: 'accept', required: true },
];
const kept = { config: { how: 'login', days: 7, risk: true }, secrets: ['token'] } as unknown as PluginInstance;

test('a new account: the first choice is taken, only its fields show, and the first thing missing is named', () => {
  const v = startValues(FIELDS, null);
  assert.deepEqual(v, { how: 'login', token: '', address: '', days: 14, risk: false });
  assert.deepEqual(shownFields(FIELDS, v).map((f) => f.name), ['how', 'token', 'days', 'risk']);
  assert.deepEqual([missing(FIELDS, v, null), missing(FIELDS, { ...v, token: ' x ' }, null), missing(FIELDS, { ...v, token: 'x', risk: true }, null)], ['Token', 'I accept', null]);
  assert.equal(missing(FIELDS, { ...v, token: 'x', risk: true, days: 'ten' }, null), 'Days, as a number');
  assert.deepEqual(valuesToSend(FIELDS, { ...v, token: ' x ', risk: true, days: '9', address: 'left over' }, null), { how: 'login', token: 'x', days: 9, risk: true });
});

test('on a phone, which cannot scan its own screen, a new account starts at the code to type; a kept one, and any other choice, as it is', () => {
  const link: ConfigField[] = [{ name: 'how', label: 'How', kind: 'choice', required: true, initial: 'qr', options: [{ value: 'qr', label: 'Scan' }, { value: 'code', label: 'Type' }] }];
  const how = (fields: ConfigField[], instance: PluginInstance | null, onPhone: boolean) => startValues(fields, instance, onPhone).how;
  assert.deepEqual([how(link, null, true), how(link, null, false), how(link, { config: { how: 'qr' }, secrets: [] } as unknown as PluginInstance, true), how(FIELDS, null, true)], ['code', 'qr', 'qr', 'login']);
});

test('a tool says what it does in its first sentence', () => {
  assert.equal(firstSentence('Puts a card on the canvas, e.g. a plan or v1.2 of it. It stays until you take it off.'), 'Puts a card on the canvas, e.g. a plan or v1.2 of it.');
  assert.equal(firstSentence('The cards on the board now'), 'The cards on the board now');
});

test('a kept account: its secret is never shown, stays when left empty, and an emptied field is taken away', () => {
  const v = startValues(FIELDS, kept);
  assert.equal(v.token, '');
  assert.equal(missing(FIELDS, v, kept), null);
  assert.deepEqual(valuesToSend(FIELDS, v, kept), { how: 'login', days: 7, risk: true });
  assert.deepEqual(valuesToSend(FIELDS, { ...v, days: '' }, kept), { how: 'login', days: null, risk: true });
});

test('what a plugin asks about before it does it cannot be undone: its question is one that starts on «Cancel», and only its yes does it', async () => {
  newPage();
  await press({ plugin: 'slack', instance: 'i', card: 'c', item: 'm', action: 'leave' } as never, 'Leave', 'You leave this channel for good.');
  const asked = ui.get().dialog;
  assert.ok(asked?.kind === 'confirm');
  assert.deepEqual([asked.danger, asked.confirmLabel, calls.length], [true, 'Leave', 0]);
  await asked.onConfirm();
  assert.equal(calls.length, 1);
  ui.close();
});

test('each press of a plugin\'s button, and each «Undo» of one, has a mark of its own: what the browser sends twice counts once', async () => {
  newPage();
  hub.set('/api/plugins/act/mail', () => ({ message: 'Archived', undo: 'n1' }));
  const archive = () => press({ plugin: 'mail', instance: 'i', card: 'c', item: 'm', action: 'archive' } as never, 'Archive');
  await archive();
  await archive();
  await ui.get().toasts.at(-1)!.undo!();
  assert.deepEqual(calls.map((c) => c.path), ['/api/plugins/act/mail', '/api/plugins/act/mail', '/api/plugins/undo/n1']);
  assert.ok(calls.every((c) => /^[0-9a-f]{32}$/.test(c.body.mark as string)));
  assert.equal(new Set(calls.map((c) => c.body.mark)).size, 3);
});

test('an answer to a plugin\'s card that was refused, or that nothing came back for, says so in the words of every answer; so does trying its connection again', async () => {
  const was = globalThis.fetch, says = () => { const t = ui.get().toasts.at(-1); return [t?.title, t?.body]; };
  try {
    for (const [path, ask] of [
      ['/api/plugins/act/calendar', () => press({ plugin: 'calendar', instance: 'i', card: 'c', item: null, action: 'fine' } as never, 'It\'s fine')],
      ['/api/plugins/connections/i/again', () => mend('i', 'again')],
    ] as const) {
      newPage();
      put('fetch', was);
      hub.set(path, () => { throw new Error('somebody else answered it'); });
      await ask();
      assert.deepEqual([calls.map((c) => c.path), says()], [[path], ['Your answer did not go through', 'somebody else answered it']]);
      put('fetch', async () => { throw new TypeError('Failed to fetch'); });
      await ask();
      assert.deepEqual(says(), ['Your answer may not have arrived', 'Fleet is out of reach: nothing came back.'], path);
    }
  } finally { put('fetch', was); }
});

test('a QR code is drawn as runs of squares', () => {
  assert.equal(qrPath(['1101', '0000', '0011']), 'M0 0h2v1h-2zM3 0h1v1h-1zM2 2h2v1h-2z');
});

test('an opened card: the first of its things goes, and a tap that was on its way does nothing to the one that moved up', async () => {
  newPage();
  const plugin = { id: 'mail', instances: [] } as unknown as PluginState;
  const card = (...ids: string[]) => ({ id: 'in', title: 'Mail', at: '1', blocks: [{ type: 'list', items: ids.map((id) => ({ id, title: id, actions: [{ id: 'done', label: 'Done' }] })) }] }) as unknown as PluginCard;
  const view = (c: PluginCard) => createElement(Blocks, { seen: { plugin, card: c, where: 'panel', now: new Date(0), lost: false } });
  const p = await draw(view(card('a', 'b')));
  await wait(500);
  await p.show(view(card('b')));
  await p.tap('item-done');
  assert.equal(calls.length, 0);
  await wait(500);
  await p.tap('item-done');
  assert.deepEqual(calls.map((c) => c.body.item), ['b']);
  await p.close();
});

test('a button of the card itself answers all that the card says, and one of an item what the item says: anything else there is another question', async () => {
  const at = { id: 'waiting', title: 'WhatsApp', headline: '2 conversations wait for you' };
  const card = (over: object, ...items: string[][]) => ({ ...at, at: JSON.stringify([over, items]), blocks: [{ type: 'text', text: 'Read just now' }, { type: 'list', items: items.map(([id, detail]) => ({ id, title: id, detail })) }], ...over }) as unknown as PluginCard;
  const ana = ['ana', 'Lunch?'], carol = ['carol', 'The boiler is leaking'], worse = ['carol', 'The boiler is leaking\nCall me'];
  for (const [item, steps] of [
    [null, [card({}, ana, carol), card({}, ana, worse), card({ title: 'Rent' }, ana, worse), card({ title: 'Rent', headline: '9 wait' }, ana, worse), ...['Pay by Friday', 'Pay today'].map((text) => card({ title: 'Rent', headline: '9 wait', blocks: [{ type: 'text', text }] }))]],
    ['carol', [card({}, ana, worse)]],
  ] as const) {
    newPage();
    const view = (c: PluginCard) => createElement(ActButton, { plugin: 'whatsapp', card: c, item, action: { id: 'seen', label: 'Seen' }, lost: false, testId: 'all' });
    const p = await draw(view(card({}, ana, item === null ? ['bob', 'Ok'] : carol)));
    await wait(500);
    for (const next of steps) {
      await p.show(view(next));
      await p.tap('all');
      await wait(440);
      await p.tap('all');
      assert.deepEqual([calls.length, p.props('all')['aria-disabled']], [0, true], next.at ?? '');
      await wait(20);
    }
    await p.show(view({ ...steps.at(-1)!, at: 'read again' }));
    await p.tap('all');
    assert.deepEqual(calls.map((c) => c.body.at), ['read again'], 'drawn again with the same words, it stands');
    await p.close();
  }
});
