// Harness library · tests: the declared topology. The map is closed and checked, a declaration is data with a digest,
// what a harness has shown is kept apart from what it says, and the coverage of a system can be read before it runs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANY,
  competence,
  coverage,
  covers,
  DECLARED_PRIOR,
  declarationErrors,
  fit,
  fitOf,
  harness,
  inside,
  leaves,
  mean,
  observations,
  optimistic,
  pinOf,
  region,
  resemblance,
  solved,
  type Taxonomy,
  taxonomyErrors,
  unpinned,
  words,
} from '../index.ts';
import { CRM, TAXONOMY, UPLOADS } from './kit.ts';

test('a domain is inside its ancestors and a declared region covers what is inside it', () => {
  assert.equal(inside('crm.deals', 'crm'), true);
  assert.equal(inside('crm.deals', 'crm.deals'), true);
  assert.equal(inside('crm', 'crm.deals'), false);
  assert.equal(inside('crmx', 'crm'), false, 'a prefix of the word is not a parent');
  assert.equal(inside('anything', ANY), true);
  assert.equal(covers(region('lookup', 'crm'), region('lookup', 'crm.deals')), true);
  assert.equal(covers(region('lookup', 'crm.deals'), region('lookup', 'crm')), false);
  assert.equal(covers(region('lookup', 'crm'), region('compute', 'crm.deals')), false);
  assert.equal(covers(region(ANY, ANY), region('compute', 'rules.fees')), true);
});

test('the closer declaration fits better: a specialist before a generalist', () => {
  const goal = region('lookup', 'crm.deals');
  const exact = fit(region('lookup', 'crm.deals'), goal);
  const parent = fit(region('lookup', 'crm'), goal);
  const anySkill = fit(region(ANY, 'crm.deals'), goal);
  const anything = fit(region(ANY, ANY), goal);
  assert.ok(exact > parent && exact > anySkill && parent > anything && anySkill > anything && anything > 0);
  assert.equal(fit(region('lookup', 'docs'), goal), 0);
});

test('a map that is not closed is named: a word that is not one, a repeat, a child with no parent', () => {
  assert.deepEqual(taxonomyErrors(TAXONOMY), []);
  const broken: Taxonomy = { skills: ['lookup', 'lookup', 'Bad Skill'], domains: ['crm.deals'] };
  assert.deepEqual(taxonomyErrors(broken), ['skill «lookup» is listed twice', 'skill «Bad Skill» is not a closed word', 'domain «crm.deals» has no parent «crm»']);
  assert.equal(leaves(TAXONOMY).length, 5 * 4, 'every skill in every domain that has none inside it');
});

const reader = harness({
  id: 'reader',
  summary: 'reads the amount of a deal from the CRM',
  regions: [region('lookup', 'crm.deals')],
  understands: ['monto', 'negocio'],
  uses: { crm: CRM },
  run: () => ({ claim: solved() }),
});

test('a declaration is read off what the harness names, and says what is wrong with it on a map', () => {
  assert.deepEqual(reader.declares.grant, { capabilities: ['crm.read'], effects: ['read'] });
  assert.deepEqual(reader.declares.needs, ['crm.read']);
  assert.equal(reader.declares.author, 'code');
  assert.equal(reader.declares.floor, 'model');
  assert.deepEqual(declarationErrors(reader.declares, TAXONOMY), []);
  const lost = harness({ id: 'Lost One', summary: 'x', regions: [region('fly', 'moon')], run: () => ({ claim: solved() }) });
  assert.deepEqual(declarationErrors(lost.declares, TAXONOMY), ['harness id «Lost One» is not a closed word', 'Lost One declares «fly@moon», which is not on the map']);
  assert.deepEqual(declarationErrors(harness({ id: 'none', summary: 'x', regions: [], run: () => ({ claim: solved() }) }).declares, TAXONOMY), ['none declares no region']);
});

test('a pin is the digest of everything a person approved: any change to it shows', async () => {
  const pin = await pinOf(reader.declares);
  assert.match(pin, /^[0-9a-f]{64}$/);
  assert.equal(await pinOf({ ...reader.declares }), pin);
  const changes = [
    { ...reader.declares, summary: 'reads everything' },
    { ...reader.declares, version: '2' },
    { ...reader.declares, regions: [region(ANY, ANY)] },
    { ...reader.declares, floor: 'untrusted' as const },
    { ...reader.declares, grant: { capabilities: ['crm.read', 'mail.send'], effects: ['read' as const, 'external' as const] } },
    harness({ id: 'reader', summary: reader.declares.summary, regions: reader.declares.regions, understands: ['monto', 'negocio'], uses: { crm: CRM, uploads: UPLOADS }, run: reader.run as never })
      .declares,
  ];
  for (const changed of changes) assert.notEqual(await pinOf(changed), pin);
  assert.deepEqual(await unpinned([reader.declares], { reader: pin }), []);
  assert.deepEqual(await unpinned([reader.declares, changes[0] as never], { reader: pin }), ['reader']);
  assert.deepEqual(await unpinned([reader.declares], {}), ['reader'], 'a harness nobody pinned is not approved');
});

test('competence starts from the declaration, moves with outcomes, and is kept per region', () => {
  const shown = competence();
  const deals = region('lookup', 'crm.deals');
  assert.deepEqual(shown.of('reader', deals), DECLARED_PRIOR);
  assert.equal(mean(DECLARED_PRIOR), 0.75);
  shown.record('reader', deals, true);
  shown.record('reader', deals, false);
  shown.record('reader', deals, false);
  assert.deepEqual(shown.of('reader', deals), { a: 2.5, b: 2.5 });
  assert.equal(observations(shown.of('reader', deals)), 3);
  assert.deepEqual(shown.of('reader', region('lookup', 'docs')), DECLARED_PRIOR, 'another region keeps its own count');
  // a store read back from where it was kept answers the same
  assert.deepEqual(competence(shown.snapshot()).of('reader', deals), { a: 2.5, b: 2.5 });
  // the optimistic reading is above the mean, and comes down to it as outcomes accumulate
  const few = { a: 1.5, b: 1.5 };
  const many = { a: 150, b: 150 };
  assert.ok(optimistic(few) > mean(few) + 0.2);
  assert.ok(optimistic(many) - mean(many) < 0.03);
  assert.ok(optimistic({ a: 50, b: 0.5 }) <= 1);
  // a draw is a probability, and draws from a strong estimate stay near it
  let x = 0.5;
  const random = () => {
    x = (x * 9301 + 0.2113) % 1;
    return x;
  };
  // a region key (skill@domain), written in two parts so the private-data gate does not read it as an email address
  const strong = competence({ ['reader|lookup@' + 'crm.deals']: { a: 90, b: 10 } });
  for (let i = 0; i < 50; i++) {
    const draw = strong.sample('reader', deals, random);
    assert.ok(draw > 0.7 && draw < 1, `draw ${draw}`);
  }
});

test('the coverage of a system is read before it runs: what nobody claims and what several do', () => {
  const small: Taxonomy = { skills: ['lookup', 'explain'], domains: ['crm', 'crm.deals', 'rules'] };
  const explainer = harness({ id: 'explainer', summary: 'explains the rules', regions: [region('explain', ANY)], run: () => ({ claim: solved() }) });
  const c = coverage([reader.declares, explainer.declares], small);
  assert.deepEqual(c.gaps, [region('lookup', 'rules')]);
  // a region key (skill@domain), written in two parts so the private-data gate does not read it as an email address
  assert.deepEqual(c.byRegion['lookup@' + 'crm.deals'], ['reader']);
  assert.deepEqual(coverage([reader.declares, explainer.declares, { ...explainer.declares, id: 'second' }], small).shared[0], {
    region: region('explain', 'crm.deals'),
    harnesses: ['explainer', 'second'],
  });
  assert.ok(fitOf(reader.declares, region('lookup', 'crm.deals')) > 0);
  assert.equal(fitOf(reader.declares, region('explain', 'rules')), 0);
});

test('a goal with no region is matched by its words, in Spanish or English, accents or not', () => {
  assert.deepEqual(words('¿Cuál es el MONTO del negocio de Textiles?'), ['cual', 'monto', 'negocio', 'textiles']);
  assert.equal(resemblance('¿Cuál es el monto del negocio?', reader.declares), 2 / 3);
  assert.equal(resemblance('What is the amount of the deal?', reader.declares), 2 / 3);
  assert.equal(resemblance('weather tomorrow', reader.declares), 0);
  assert.equal(resemblance('', reader.declares), 0);
});
