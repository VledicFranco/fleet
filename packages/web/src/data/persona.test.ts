// The commander as the page shows her (V-10): who is in force from the hub's answer, and her name in Fleet's texts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PersonaChoice, PersonasInfo } from '@fleet/protocol';
import { errorText } from './api.ts';
import { named, setCommanderName } from './name.ts';
import { canChoose, commanderOf, undoTo } from './persona.ts';

const choice = (id: string, name: string, look: string, builtIn = true): PersonaChoice =>
  ({ id, builtIn, base: look, look, name, identity: `${name} leads.`, style: '- Short.', voice: 'Kore', own: {} });
const info = (over: Partial<PersonasInfo>): PersonasInfo => ({
  chosen: null, inForce: 'lysica', problem: null,
  personas: [choice('lysica', 'Lysica', 'lysica'), choice('aurora', 'Aurora', 'aurora'), choice('nova', 'Nova', 'aurora', false)],
  ...over,
});

test('V-10 AC-1 (the page): the persona in force gives her name and the look whose pictures she wears; nobody chose is told as such', () => {
  assert.deepEqual(commanderOf(info({})), { loaded: true, name: 'Lysica', look: 'lysica', chosen: null, inForce: 'lysica', personas: info({}).personas, problem: null });
  const nova = commanderOf(info({ chosen: 'nova', inForce: 'nova' }));
  assert.deepEqual([nova.name, nova.look, nova.chosen], ['Nova', 'aurora', 'nova'], 'one of the owner\'s wears its base\'s pictures');
  const odd = commanderOf(info({ chosen: 'gone', inForce: 'gone' }));
  assert.deepEqual([odd.name, odd.look], ['Lysica', 'lysica'], 'a persona the answer does not list: the built-in one\'s name and pictures');
});

test('V-10 AC-4 (the page): it offers to choose, and to go back to, only a persona the hub can choose', () => {
  const offered = (c: ReturnType<typeof commanderOf>) => c.personas.filter((p) => canChoose(c, p)).map((p) => p.id);
  const nobody = commanderOf(info({}));
  assert.deepEqual([offered(nobody), undoTo(nobody, 'aurora')], [['lysica', 'aurora', 'nova'], null], 'nobody chose: Lysica too, and nobody to go back to');
  const nova = commanderOf(info({ chosen: 'nova', inForce: 'nova' }));
  assert.deepEqual([offered(nova), undoTo(nova, 'aurora'), undoTo(nova, 'nova')], [['lysica', 'aurora'], 'nova', null]);
  // Nova commands as last read: the file chooses one nobody can find, or a text of hers is one this release cannot read.
  const listed = [choice('lysica', 'Lysica', 'lysica'), choice('aurora', 'Aurora', 'aurora'), { ...choice('nova', 'Nova', 'aurora'), base: 'aurora' }];
  for (const chosen of ['ghost', 'nova']) {
    const c = commanderOf(info({ chosen, inForce: 'nova', personas: listed }));
    assert.deepEqual([offered(c), undoTo(c, 'aurora')], [['lysica', 'aurora'], null], chosen);
  }
});

test('V-10 AC-1 (the page): a name with Lysica in it is said once, whether the hub said it already or an older text still says Lysica', () => {
  try {
    for (const name of ['Lysica II', 'Lady Lysica', 'Lysica']) {
      setCommanderName(name);
      assert.equal(errorText(new Error(`this hub does not keep ${name}`)), `this hub does not keep ${name}`);
      assert.equal(named('Lysica is not running'), `${name} is not running`);
      assert.equal(named(`${name} is asleep: wake Lysica`), `${name} is asleep: wake ${name}`);
    }
  } finally { setCommanderName('Lysica'); }
});

test('V-10 AC-1 (the page): Fleet\'s texts and the hub\'s messages say her name in force, a whole word at a time, and never read it as a pattern', () => {
  try {
    assert.equal(named('Ask Lysica…'), 'Ask Lysica…');
    setCommanderName('Aurora');
    assert.equal(named('Ask Lysica…'), 'Ask Aurora…');
    assert.equal(named('Lysica drives every worker; GET /api/lysica; Lysicas'), 'Aurora drives every worker; GET /api/lysica; Lysicas');
    assert.equal(errorText(new Error('this hub does not keep Lysica')), 'this hub does not keep Aurora');
    setCommanderName('$& and $1');
    assert.equal(named('Woke Lysica'), 'Woke $& and $1');
  } finally { setCommanderName('Lysica'); }
});
