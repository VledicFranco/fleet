// The persona file across releases (V-10, ADR-023): a newer one's keys, personas and choice, an older one's file and stored
// state, a rollback and forward again. Nobody's persona is lost, nobody's commander changes, and nothing is recorded that
// nobody did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AURORA, PersonaRefused } from './index.ts';
import { brief, file, NOVA } from './persona.testkit.ts';

test('a key of a newer release is ignored and named, at the top or in a saved persona, never a reason to lose her persona (a rollback reads the same file)', () => {
  const f = file();
  try {
    f.put(JSON.stringify({ ...NOVA, look: 'lighthouse' }));
    assert.deepEqual(f.p.read().persona, NOVA);
    assert.match(f.p.read().problem ?? '', /sets "look", which this release does not know: ignored/);
    f.put(JSON.stringify({ chosen: 'nova', personas: [{ id: 'nova', base: 'aurora', name: 'Nova', pictures: 'mine' }] }));
    assert.deepEqual(f.p.read().persona, { ...AURORA, name: 'Nova' });
    assert.match(f.p.read().problem ?? '', /sets "personas\[0\]\.pictures", which this release does not know/);
  } finally { f.done(); }
});

test('the first V-10 file (one persona at its top) is the saved persona "custom", chosen; a change moves it into the list and keeps it', () => {
  const f = file();
  try {
    f.put(JSON.stringify(NOVA));
    assert.deepEqual([f.p.read().chosen, f.p.read().id, f.p.read().saved], ['custom', 'custom', [{ id: 'custom', base: 'lysica', ...NOVA }]]);
    f.p.choose('aurora', 'human');
    assert.deepEqual(f.json(), { chosen: 'aurora', personas: [{ id: 'custom', base: 'lysica', ...NOVA }] });
    f.put(JSON.stringify({ chosen: 'aurora', ...NOVA }));
    assert.equal(f.p.read().chosen, 'aurora', 'a file that chooses another keeps the top one as a saved persona only');
  } finally { f.done(); }
});

test('a change here keeps what a newer release wrote in the file, at its top and in a saved persona not changed; a layer that is not configurable is not kept', () => {
  const f = file();
  try {
    const look = { hair: 'silver' };
    f.put(JSON.stringify({ chosen: 'nova', personas: [{ id: 'nova', name: 'Nova', look }], look }));
    f.p.read();
    f.p.save({ name: 'Mira' }, 'human');
    assert.deepEqual(f.json(), { chosen: 'nova', personas: [{ id: 'nova', name: 'Nova', look }, { id: 'mira', base: 'lysica', name: 'Mira' }], look });
    // Refused as a whole by this release, for a longer name or a safety layer: the rest of it is still not this change's to
    // drop, and neither are the personas last read, as written (a newer release's keys in them too).
    f.put(JSON.stringify({ name: 'N'.repeat(41), never: 'x', look }));
    f.p.choose('aurora', 'human');
    assert.deepEqual(f.json(), { chosen: 'aurora', personas: [{ id: 'nova', name: 'Nova', look }, { id: 'mira', base: 'lysica', name: 'Mira' }], look });
    // Saved again, one of theirs keeps what a newer release wrote in it.
    f.put(JSON.stringify({ chosen: 'aurora', personas: [{ id: 'nova', name: 'Nova', look }] }));
    f.p.save({ name: 'Nova', voice: 'Kore' }, 'human', { id: 'nova' });
    assert.deepEqual(f.json(), { chosen: 'aurora', personas: [{ id: 'nova', base: 'lysica', name: 'Nova', voice: 'Kore', look }] });
    const big = JSON.stringify({ look: 'x'.repeat(262_100) });
    f.put(big);
    assert.throws(() => f.p.save(NOVA, 'human'), (e: unknown) => e instanceof PersonaRefused && /larger than 262144 bytes/.test(e.message));
    assert.equal(fs.readFileSync(f.at, 'utf8'), big, 'a file this release could not read back is never written');
  } finally { f.done(); }
});

test('going back to a release that accepts less keeps what it accepts of her, and leaves the rest for the newer one', () => {
  const f = file();
  try {
    // As a newer release left them: a longer name than this one takes, and a field it does not know.
    const wide = { name: 'N'.repeat(60), identity: NOVA.identity, look: 'lighthouse' };
    const stored = () => f.hub.db.state('lysica.persona', (v) => v);
    stored().set('last', { persona: wide, unusable: false });
    f.put(JSON.stringify(wide));
    for (let i = 0; i < 2; i++) {
      for (let k = 0; k < 2; k++) {
        const r = f.p.read();
        assert.deepEqual([r.persona, r.chosen, r.id], [{ identity: NOVA.identity }, 'custom', 'custom'], 'a release before saved personas kept a persona of the owner\'s');
        assert.match(r.problem ?? '', /"name" is longer than 40 characters\. Left in the file as it is\. What this release accepts of the last one that could be read stays$/);
      }
      f.restart();
    }
    assert.deepEqual(f.said.map(([, kind]) => kind), ['lysica.persona.failed'], 'told once; nobody changed the file, so no change is recorded');
    const entry = { id: 'custom', base: 'lysica', name: wide.name, identity: wide.identity };
    assert.deepEqual(stored().get('last'), { persona: wide, unusable: true, chosen: 'custom', saved: [entry] }, 'what the newer release comes back to');
    f.put('{"name":"Nova"}');
    assert.deepEqual(brief(f.p.read()), { persona: { name: 'Nova' }, problem: null });
    assert.deepEqual(f.said.at(-1), ['system', 'lysica.persona', { chosen: 'custom', persona: { name: 'Nova' }, was: wide, name: 'Nova', reason: 'the persona file changed', personas: { custom: { was: entry, now: { id: 'custom', base: 'lysica', name: 'Nova' } } } }]);
  } finally { f.done(); }
});

test('a state kept by a release before saved personas is not a change when the same file reads as the saved persona "custom"', () => {
  const f = file();
  try {
    f.put('{"name":"Nova"}');
    f.hub.db.state('lysica.persona', (v) => v).set('last', { persona: { name: 'Nova' }, unusable: false }); // as d622ceee kept it
    f.restart();
    assert.equal(f.p.read().chosen, 'custom');
    assert.deepEqual(f.said, [], 'nobody changed her: nothing recorded');
  } finally { f.done(); }
});

test('a file from a newer release: its personas over a built-in one this release lacks, and its choice of one, stay as they are; she stays who she was', () => {
  const f = file();
  try {
    const look = { hair: 'gold' };
    f.p.choose('aurora', 'human');
    const star = { id: 'star', base: 'nebula', name: 'Star', look };
    f.put(JSON.stringify({ chosen: 'nebula', personas: [star, { id: 'nova', name: 'Nova' }] }));
    const r = f.p.read();
    assert.deepEqual([r.chosen, r.id, r.base, r.persona.name, r.saved.map((p) => p.id)], ['nebula', 'aurora', 'aurora', 'Aurora', ['nova']]);
    assert.match(r.problem!, /^holds what this release cannot use \(.*\): personas\[0\] \("star"\): "base" is .*; "chosen" is "nebula".*\. Left in the file as it is\. The last one that could be read stays$/);
    assert.throws(() => f.p.remove('aurora', 'human'), PersonaRefused);
    assert.equal(fs.existsSync(`${f.at}.unusable`), false);
    // Saved, removed or chosen here: the rest of the file as it was, never a persona made up for it.
    f.p.save({ name: 'Mira' }, 'human');
    assert.deepEqual(f.json(), { chosen: 'nebula', personas: [star, { id: 'nova', name: 'Nova' }, { id: 'mira', base: 'lysica', name: 'Mira' }] });
    assert.equal(f.p.read().id, 'aurora');
    f.p.choose('nova', 'human');
    assert.deepEqual(f.json(), { chosen: 'nova', personas: [star, { id: 'nova', name: 'Nova' }, { id: 'mira', base: 'lysica', name: 'Mira' }] });
    assert.throws(() => f.p.choose('star', 'human'), (e: unknown) => e instanceof PersonaRefused && e.status === 404);
    assert.equal(fs.existsSync(`${f.at}.unusable`), false);
  } finally { f.done(); }
});

test('a saved persona with a longer text than this release takes stops no change: it stays as written, and the persona in command is never removed', () => {
  const f = file();
  try {
    f.p.save(NOVA, 'human', { choose: true });
    const selene = { id: 'selene', name: 'S'.repeat(50) }, nova = { id: 'nova', base: 'lysica', ...NOVA };
    f.put(JSON.stringify({ chosen: 'selene', personas: [nova, selene] }));
    assert.deepEqual([f.p.read().id, f.p.read().saved.map((p) => p.id)], ['nova', ['nova']]);
    assert.throws(() => f.p.remove('nova', 'human'), (e: unknown) => e instanceof PersonaRefused && e.status === 409, 'she commands, though the file chooses another');
    f.p.save({ name: 'Mira' }, 'human');
    f.p.choose('aurora', 'human');
    assert.deepEqual(f.json(), { chosen: 'aurora', personas: [nova, selene, { id: 'mira', base: 'lysica', name: 'Mira' }] });
    assert.equal(fs.existsSync(`${f.at}.unusable`), false);
  } finally { f.done(); }
});

test('gone back to the release before saved personas, an edit of the file there, and forward again: every persona is kept', () => {
  const f = file();
  try {
    f.p.save(NOVA, 'human');
    // That release writes hers at the top, leaves the keys it does not know, and stores no list.
    const nova = { id: 'nova', base: 'lysica', ...NOVA };
    f.put(JSON.stringify({ name: 'Vega', chosen: 'custom', personas: [{ id: 'custom', base: 'lysica', name: 'Old' }, nova] }));
    f.hub.db.state('lysica.persona', (v) => v).set('last', { persona: { name: 'Vega' }, unusable: false });
    f.restart();
    f.said.length = 0;
    assert.deepEqual([f.p.read().persona, f.p.read().problem], [{ name: 'Vega' }, null]);
    // Whoever edited Nova while that release ran, which kept no list: she is in the record from here.
    assert.deepEqual(f.said, [['system', 'lysica.persona', { chosen: 'custom', persona: { name: 'Vega' }, was: { name: 'Vega' }, name: 'Vega', reason: 'the persona file as this release first read it', personas: { nova: { now: nova } } }]]);
    f.p.choose('nova', 'human');
    assert.deepEqual(f.json(), { chosen: 'nova', personas: [{ id: 'custom', base: 'lysica', name: 'Vega' }, nova] });
  } finally { f.done(); }
});

test('her own persona edited while an older release ran, with another in command: recorded from here, and only when it is not as last read', () => {
  for (const [identity, recorded] of [['EDITED', true], [undefined, false]] as const) {
    const f = file();
    try {
      f.hub.db.state('lysica.persona', (v) => v).set('last', { persona: { name: 'Vega' }, unusable: false });
      f.put(JSON.stringify({ chosen: 'aurora', name: 'Vega', identity }));
      f.p.read();
      const custom = { id: 'custom', base: 'lysica', name: 'Vega', identity };
      assert.deepEqual([f.said.length, f.said[0][2].personas], [1, recorded ? { custom: { now: custom } } : undefined]);
    } finally { f.done(); }
  }
});

test('a state stored in a shape this release does not know is read as far as it can be', () => {
  const f = file();
  try {
    f.hub.db.state('lysica.persona', (v) => v).set('last', { persona: { name: 'Nova' }, unusable: false, chosen: 3, id: 'nova', base: {}, own: 'x', saved: { nova: {} } });
    f.put('{');
    assert.deepEqual([f.p.read().id, f.p.read().persona, f.p.read().saved], ['nova', { name: 'Nova' }, []]);
  } finally { f.done(); }
});

test('a release that rewords a built-in persona changed nobody\'s file: nothing is recorded', () => {
  const f = file();
  try {
    f.p.choose('aurora', 'human');
    f.hub.db.state('lysica.persona', (v) => v).set('last', { persona: { ...AURORA, identity: 'An older wording.' }, unusable: false, chosen: 'aurora', id: 'aurora', base: 'aurora', own: {}, saved: [] });
    f.restart();
    f.said.length = 0;
    assert.equal(f.p.read().persona.identity, AURORA.identity);
    assert.deepEqual(f.said, []);
  } finally { f.done(); }
});
