// The form of a commander of the owner's: what is written in it and not saved is there again however it was closed.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { PersonaChoice, PersonasInfo } from '@fleet/protocol';
import { answered, calls, draw, hub, newPage, type Drawn } from '../page.testkit.ts';
import { personas, ui } from '../data/index.ts';
import { PersonasDialog } from './index.ts';

const of = (id: string, name: string, own: PersonaChoice['own'] = {}): PersonaChoice => ({ id, builtIn: id !== 'nova', base: id === 'nova' ? 'lysica' : id, look: id === 'nova' ? 'lysica' : id, name, identity: `${name} leads.`, style: '- Short.', voice: 'Kore', own });
const all: PersonasInfo = { chosen: 'lysica', inForce: 'lysica', problem: null, personas: [of('lysica', 'Lysica'), of('aurora', 'Aurora'), of('nova', 'Nova', { name: 'Nova', identity: 'A keeper of a light.', style: 'In short lines.' })] };
const WHO = 'She is patient, exact and a little dry. '.repeat(5);

beforeEach(async () => { newPage(); ui.close(); for (const t of ui.get().toasts) ui.dismiss(t.id); hub.set('/api/lysica/personas', () => all); await personas.load(); });
const open = (edit: string) => draw(createElement(PersonasDialog, { edit }));
const type = (p: Drawn, what: string, value: string) => p.fire(`persona-${what}`, 'onChange', { target: { value } });
const reads = (p: Drawn) => ['name', 'identity', 'style', 'voice'].map((f) => p.props(`persona-${f}`).value);
const save = async (p: Drawn) => { await p.fire('persona-fields', 'onSubmit', { preventDefault: () => undefined }); await answered(); };

test('a new one: every field is there again, «Start over» empties them, and once saved the next form is empty', async () => {
  let p = await open('new');
  assert.deepEqual([reads(p), p.text('persona-kept')], [['', '', '', ''], null]);
  await type(p, 'name', 'Vega');
  await type(p, 'identity', WHO);
  await type(p, 'style', 'Calmly.');
  await type(p, 'voice', 'Puck');
  await p.tap('persona-base-aurora');
  assert.equal(p.text('persona-kept'), null, 'nothing to say about what is being written now');
  await p.close();
  p = await open('new');
  assert.deepEqual([reads(p), p.props('persona-base-aurora')['aria-checked']], [['Vega', WHO, 'Calmly.', 'Puck'], true]);
  assert.match(p.text('persona-kept')!, /last time/);
  await p.tap('persona-kept-over');
  assert.deepEqual([reads(p), p.text('persona-kept'), p.props('persona-base-lysica')['aria-checked']], [['', '', '', ''], null, true]);
  await type(p, 'name', 'Vega');
  await type(p, 'identity', WHO);
  await save(p);
  assert.equal((calls.at(-1)?.body.persona as { identity?: string } | undefined)?.identity, WHO.trim());
  await p.close();
  p = await open('new');
  assert.deepEqual([reads(p), p.text('persona-kept')], [['', '', '', ''], null]);
  await p.close();
});

test('«Start over» can be undone, in every field and before what was written since; that the words are from last time is said until the owner writes', async () => {
  let p = await open('new');
  for (const [what, value] of [['name', 'Vega'], ['identity', WHO], ['voice', 'Puck']]) await type(p, what, value);
  await p.tap('persona-base-aurora');
  await p.close();
  const undo = () => act(async () => { await ui.get().toasts.at(-1)!.undo!(); });
  p = await open('new');
  await p.tap('persona-kept-over');
  await undo();
  assert.deepEqual([reads(p), p.props('persona-base-aurora')['aria-checked']], [['Vega', WHO, '', 'Puck'], true]);
  await p.tap('persona-kept-over');
  await type(p, 'name', 'No');
  await type(p, 'identity', 'And this.');
  await type(p, 'style', 'Calmly.');
  await undo();
  assert.deepEqual(reads(p), ['Vega', `${WHO}\nAnd this.`, 'Calmly.', 'Puck']);
  await p.close();
  // Undone once the form is closed, and open again.
  p = await open('new');
  await p.tap('persona-kept-over');
  await p.close();
  p = await open('new');
  assert.equal(reads(p)[0], '');
  await undo();
  assert.deepEqual(reads(p), ['Vega', `${WHO}\nAnd this.`, 'Calmly.', 'Puck']);
  await p.close();
  p = await open('new');
  assert.match(p.text('persona-kept')!, /last time/);
  await type(p, 'name', '');
  assert.equal(p.text('persona-kept'), null);
  await p.close();
});

test('a save that ends after its form was left closes nothing; one that fails then is told, and nothing written is lost', async () => {
  let answer: (r?: Error) => Promise<void> = async () => undefined;
  hub.set('/api/lysica/personas', (body) => (!body.persona ? all : new Promise((yes, no) => { answer = (r) => { if (r) no(r); else yes({ ...all, id: 'vega' }); return answered(); }; })));
  const since = { kind: 'add-account' } as const;
  for (const [ends, says] of [[undefined, 'Saved Vega'], [new Error('No room for one more.'), 'Vega was not saved'], [new TypeError('Failed to fetch'), 'No answer about Vega']] as const) {
    let p = await open('new');
    await type(p, 'name', 'Vega');
    await type(p, 'identity', WHO);
    await p.fire('persona-now', 'onChange', { target: { checked: false } });
    await save(p);
    await p.close(); // Back
    await act(async () => ui.open(since));
    p = await open('new');
    await type(p, 'style', 'Calmly.');
    await answer(ends);
    assert.deepEqual([ui.get().dialog, ui.get().toasts.at(-1)?.title], [since, says]);
    assert.deepEqual(reads(p), [ends ? 'Vega' : '', ends ? WHO : '', 'Calmly.', ''], 'what was saved is written no more, what was written since is');
    await p.close();
    await act(async () => ui.close());
    localStorage.removeItem('fleet.draft.persona.new.style');
  }
});

test('a new one who gets the id of one that was removed does not get the words never saved about that one', async () => {
  let p = await open('nova');
  await type(p, 'identity', WHO);
  await p.close();
  hub.set('/api/lysica/personas', () => ({ ...all, id: 'nova' }));
  p = await open('new');
  await type(p, 'name', 'Nova');
  await save(p);
  await p.close();
  p = await open('nova');
  assert.deepEqual([reads(p)[1], p.text('persona-kept')], ['A keeper of a light.', null]);
  await p.close();
});

test('one that is changed: her unsaved words come back over the saved ones and not in another\'s form, and «Start over» shows what is saved', async () => {
  let p = await open('nova');
  assert.deepEqual([reads(p), p.text('persona-kept')], [['Nova', 'A keeper of a light.', 'In short lines.', ''], null]);
  await type(p, 'identity', WHO);
  await type(p, 'style', ''); // emptied to have the built-in one's: a field can be left empty
  assert.equal(p.props('persona-style').value, '');
  await p.close();
  p = await open('new');
  assert.deepEqual(reads(p), ['', '', '', '']);
  await p.close();
  p = await open('nova');
  assert.equal(p.props('persona-identity').value, WHO);
  await p.tap('persona-kept-over');
  assert.deepEqual(reads(p), ['Nova', 'A keeper of a light.', 'In short lines.', '']);
  // Written back to what is saved: nothing is left unsaved.
  await type(p, 'identity', 'x');
  await type(p, 'identity', 'A keeper of a light.');
  await p.close();
  p = await open('nova');
  assert.equal(p.text('persona-kept'), null);
  await p.close();
});
