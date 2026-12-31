// The threat model's acceptance tests (task O-1): each check of tools/docs/threat-model-checks.mjs runs on the real files
// (it must find nothing), on a fixture made to break it, and on the real document broken the same way (it must name the
// fault), so that none can pass by finding nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT, DOC, ac1Faults, ac2Faults, ac3Faults, ac4Faults, ac5Faults, codeCitations, escape, filesOf, gapDefinitions, real, testTitles, threatCases, threats } from './threat-model-checks.mjs';

const doc = real.read(DOC);
const code = () => ({ model: real.read('packages/protocol/src/model.ts'), router: real.read('packages/hub/src/api/router.ts'), server: real.read('packages/hub/src/api/server.ts'), skill: real.read('.claude/skills/auto-boundary/SKILL.md') });
const has = (faults, ...res) => { for (const re of res) assert.ok(faults.some((f) => re.test(f)), `no fault matches ${re} in:\n${faults.join('\n')}`); };
/** The first match of `re` in the real document; a fixture built on it says so when the document no longer has one. */
const first = (re) => { const m = re.exec(doc); assert.ok(m, `the threat model has no line like ${re}: this fixture must learn another`); return m; };
/** The document with one threat's evidence taken away: no Test or Accepted-by line, and its mitigations in prose only. */
const proseOnly = (text, id) => text.replace(new RegExp(`^### ${id} [\\s\\S]*?(?=^##)`, 'm'), (s) => s.split('\n')
  .filter((l) => !/^\s*- (?:Test|Accepted by):/.test(l)).map((l) => (/^\s*- Mitigation:/.test(l) ? l.replace(/`[^`]*`/g, 'the code') : l)).join('\n'));

test('O-1 AC-1: every actor, credential kind and socket the hub knows, and every boundary /auto-boundary names, has its row', () => {
  assert.deepEqual(ac1Faults(doc, code()), []);
  const c = code();
  const fixture = doc.replace(/`vault-session`/g, 'vault session').replace(/^\|\s*`claude`.*$/m, '').replace(/^\|\s*`keeper`(.*)$/m, '| `keeper` | builds | an allowlist | spec |').replace(/the owner['’]s decisions/gi, 'rules');
  has(ac1Faults(fixture, c), /credential vault-session/, /boundary claude/, /`keeper`.*cites no code/, /owner's decisions/);
  has(ac1Faults(doc, { ...c, model: c.model.replace('export const Actor = z.enum', 'export const Who = z.enum') }), /cannot read any actor/);
  has(ac1Faults(doc, { ...c, server: c.server.replace("p === '/ws/node'", "p === '/ws/computer'") }), /socket \/ws\/computer has no row/);
  has(ac1Faults(doc.replace(/^(\|\s*`api`\s*\|(?:[^|]*\|){2})[^|]*\|/m, '$1 the page |'), c), /`api`.*names no spec section or decision/);
  has(ac1Faults(doc.replace(/^(\|\s*`api`\s*\|(?:[^|]*\|){3})[^|]*\|/m, '$1 T-5, T-99 |'), c), /`api`.*names T-99, which is no threat/);
  has(ac1Faults(doc.replace(/^(\|\s*`protocol`\s*\|(?:[^|]*\|){3})[^|]*\|/m, '$1 — |'), c), /`protocol`.*names no threat/);
});

test('O-1 AC-2: every threat states a mitigation whose code or test exists, or a risk accepted by an ADR that says who accepted it, and every citation in it resolves', () => {
  const files = filesOf({
    'docs/decisions/ADR-099-a-draft.md': '# ADR-099\n\n- **Status:** Proposed (2026-12-20)\n',
    'tools/docs/fixture.test.mjs': "test('the owner\\'s \"page\"', () => {});\ntest(`by ${'name'}`, () => {});\n",
    'docs/decisions/ADR-098-no-consequences.md': '# ADR-098\n\n- **Status:** Accepted (2026-12-21, by the owner)\n\n## Decision\n1. **One.**\n',
    'docs/decisions/ADR-097-nobody.md': '# ADR-097\n\n- **Status:** Accepted (2026-12-21)\n\n## Decision\n1. **One.**\n',
    'docs/decisions/ADR-096-leaves-it.md': [
      '# ADR-096', '', '- **Status:** Accepted (2026-12-21, by the owner)', '',
      '## Context', '- A fact of the context, written down.', '',
      '## Decision', '1. **One.** A part that decides,', '   over two lines.', '', 'A note between them,', '   RFC O-1 is open on the next one.', '',
      '2. **Later.**', '   RFC O-1 should cover it.', '',
      '## Alternatives rejected', '- **A wall:** too costly for now.', '',
      '## Consequences', "- Not covered: the disk is anyone's (RFC O-1, the threat model, is open).", '- Not covered: another thing, which the owner takes while its door is open.', '- The rest is in the threat model, where it is weighed.', '',
      '## From an older plan', '### Alternatives it rejected', '- **A moat:** never built.', '',
    ].join('\n'),
    'docs/decisions/ADR-095-tasks.md': [
      '# ADR-095', '', '- **Status:** Accepted (2026-12-21, by the owner). Its tasks A-90 to A-92 are not accepted with it.', '',
      '## Decision', '1. **One.**', '2. **Two.**', '',
      '## Consequences', '- **A-91** A wall, built later.', '- The rest it takes as it is.', '',
    ].join('\n'),
    'docs/decisions/ADR-094-by-an-agent.md': '# ADR-094\n\n- **Status:** Accepted (2026-12-21, by the agent the owner let drive; the owner has not read it)\n\n## Decision\n1. **One.**\n',
    'tools/docs/idle.test.mjs': [
      "// test('a commented test', () => {});",
      '/*', "  test('a test in a block', () => {});", '*/',
      "test.skip('a skipped test', () => {});",
      "const glob = 'src/*.ts';", "test('after a glob', () => {});",
      "const quoted = \"test('a test in a string', () => {})\";",
      "test('skipped by its options', { skip: true }, () => {});",
      "test('a todo by its options', { todo: 'later' }, () => {});",
      "test('skipped on one platform', { skip: process.platform === 'win32' }, () => {});",
      "describe.skip('a skipped group', () => { test('in a skipped group', () => {}); });",
      "test.describe.skip('a skipped describe', () => { test('in a skipped describe', () => {}); });",
      "test.describe.fixme('a fixme describe', () => { test('in a fixme describe', () => {}); });",
      "describe('a group its options skip', { skip: 'not now' }, () => { it('in a group its options skip', () => {}); });",
      "test('fixme in its body', () => { test.fixme(); });",
      "test.fixme('a fixme test', () => {});",
      "test.todo('a todo test', () => {});",
      "test.fail('a failing test', () => {});",
      "describe.todo('a todo group', () => { test('in a todo group', () => {}); });",
      "test('expected to fail in its body', () => { test.fail(); });",
    ].join('\n'),
  });
  const idle = ['a test in a string', 'skipped by its options', 'a todo by its options', 'in a skipped group', 'in a skipped describe',
    'in a fixme describe', 'in a group its options skip', 'fixme in its body', 'a fixme test', 'a todo test', 'a failing test',
    'in a todo group', 'expected to fail in its body'];
  const broken = [
    '## Threats',
    '### T-1 renamed', '- Test: `packages/hub/src/auth/auth.test.ts` — the token decides who you are',
    '### T-2 anchor', '- Mitigation: checked (`packages/hub/src/api/server.ts#noSuchAnchorInServer`).',
    '### T-3 prose', '- Mitigation: the hub checks it with care.',
    '### T-4 draft', '- Accepted by: [ADR-099 §1](../decisions/ADR-099-a-draft.md) (the owner)',
    '### T-5 who', '- Accepted by: [ADR-094 §1](../decisions/ADR-094-by-an-agent.md) (the owner)',
    '### T-6 gap', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"', '- Gap: T-5, GAP-7, O-7',
    '### T-7 lines', '- Mitigation: see `launch.ts` and packages/claude/src/launch.ts:12 (`packages/claude/src/launch.ts#STRIPPED_ENV`).',
    '### T-8 near', '- Mitigations: checked (`packages/hub/src/api/server.ts#issueCookie`).', '- Gap: O-92',
    '### T-9 quote', '- Accepted by: [ADR-013 «no such words in it»](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)',
    '### T-2 again', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"',
    '### T10 no dash', 'Its lines would count for T-2. As said in spec «No such part», ADR-012:35, deploy/docker/.env.example:51 and launch.ts.',
    '### T-11 cases', '**(a) One.**', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"', '**(b) Two.**', '- Mitigation: the hub checks it with care.',
    '### T-12 section', '- Accepted by: [ADR-006 §42](../decisions/ADR-006-canary-releases-through-fleet-keeper.md) (the owner)',
    '### T-13 open', '- Accepted by: [ADR-007 «The gate\'s known gaps (RFC 002»](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)',
    '- Accepted by: [ADR-007 «Out of scope:»](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)',
    '### T-14 bare', '- Accepted by: [ADR-013](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)',
    '### T-15 heading', '- Accepted by: [ADR-098 Consequences](../decisions/ADR-098-no-consequences.md) (the owner)',
    '### T-16 weak', '- Mitigation: none (`packages/hub/src/fleet/nodes.ts#4409`, `packages/hub/src/auth/auth.ts#0o600`, `packages/hub/src/api/server.ts#!issueCookie`).',
    '### T-17 idle', '- Test: `tools/docs/idle.test.mjs` — a commented test', '- Test: `tools/docs/idle.test.mjs` — a test in a block', '- Test: `tools/docs/idle.test.mjs` — a skipped test',
    ...idle.map((title) => `- Test: \`tools/docs/idle.test.mjs\` — ${title}`),
    '### T-18 spaced', '- Mitigation: none (`packages/hub/src/api/server.ts#!issue Cookie`, `packages/hub/src/api/server.ts#no such thing`).',
    '### T-19 doc', '- Mitigation: written down (`docs/standards/roadmap.md#roadmap`, `.claude/skills/auto-boundary/SKILL.md#boundaries`).',
    '### T-20 glob', '- Test: `tools/docs/idle.test.mjs` — after a glob', '- Test: `tools/docs/idle.test.mjs` — skipped on one platform',
    '### T-21 climbs', '- Mitigation: none (`packages/../../README.md#Fleet`).', '- Test: `tools/../../x.test.mjs` — a title',
    '- Accepted by: [ADR-013 Consequences](../decisions/ADR-013-x/../../../../README.md) (the owner)',
    '### T-22 nobody', '- Accepted by: [ADR-097 §1](../decisions/ADR-097-nobody.md) (the owner)',
    '### T-23 twice', '- Accepted by: [ADR-096 «Not covered»](../decisions/ADR-096-leaves-it.md) (the owner)',
    "### T-24 left here", "- Accepted by: [ADR-096 «the disk is anyone's»](../decisions/ADR-096-leaves-it.md) (the owner)",
    '### T-25 whole', '- Accepted by: [ADR-096 Consequences](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-26 context', '- Accepted by: [ADR-096 «A fact of the context»](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-27 rejected', '- Accepted by: [ADR-096 «too costly for now»](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-28 headings', '- Accepted by: [ADR-096 Context](../decisions/ADR-096-leaves-it.md) (the owner)', '- Accepted by: [ADR-096 Alternatives rejected](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-29 decision', '- Accepted by: [ADR-096 §2](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-30 accepted', '- Accepted by: [ADR-096 «another thing, which the owner takes»](../decisions/ADR-096-leaves-it.md) (the owner)', '- Accepted by: [ADR-096 «where it is weighed»](../decisions/ADR-096-leaves-it.md) (the owner)', '- Accepted by: [ADR-096 §1](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-31 prose', 'As T-98 says, and T-30 too.', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"',
    '### T-32 older', '- Accepted by: [ADR-096 «never built»](../decisions/ADR-096-leaves-it.md) (the owner)',
    '### T-33 missing only', '- Mitigation: none (`packages/hub/src/api/server.ts#!noSuchTextAnywhere`).',
    '### T-34 range', '- Accepted by: [ADR-095 §1-3](../decisions/ADR-095-tasks.md) (the owner)',
    '### T-35 its tasks', "- Accepted by: [ADR-007 «Enforce the gate: a held supervisor write becomes a suggestion»](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)",
    "- Accepted by: [ADR-007 «Consolidation while idle, by a worker session»](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)",
    '### T-36 by status', '- Accepted by: [ADR-095 «A wall, built later»](../decisions/ADR-095-tasks.md) (the owner)',
    '### T-37 whole', '- Accepted by: [ADR-095 Consequences](../decisions/ADR-095-tasks.md) (the owner)',
    '### T-38 the rest', '- Accepted by: [ADR-095 «The rest it takes as it is»](../decisions/ADR-095-tasks.md) (the owner)', '- Accepted by: [ADR-095 §1-2](../decisions/ADR-095-tasks.md) (the owner)',
    '### T-39 beside', 'A risk here no decision accepts.', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"',
    '### T-40 above', 'Nobody has accepted the first.', '**(a) One.**', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"',
    '### T-41 open', '**(a) Held.**', '- Test: `tools/docs/fixture.test.mjs` — the owner\'s "page"', '**(b) Open.** No decision accepts it.', '- Gap: O-92',
    '## Open risks', '- **T-6** listed, though it holds a test.', '- T-3 without its mark.', '- **T-41 (b)** open, and listed.',
    '## Gaps', '- **O-91** given, cited nowhere.', '- **O-92** cited by T-8. Threats: T-9.',
  ].join('\n');
  const faults = ac2Faults(broken, files);
  has(faults, /T-1: no mitigation/, /auth\.test\.ts has no test «the token decides who you are»/, /T-2: no mitigation/, /has no «noSuchAnchorInServer»/,
    /T-3: no mitigation/, /T-4: no mitigation/, /ADR-099 is not accepted/, /T-5: no mitigation/, /ADR-094 was accepted by an agent/,
    /Gap «T-5» is no task ID/, /Gap «GAP-7» is no task ID/, /names GAP-7, a label no task has/, /Gap «O-7» has no line under «## Gaps»/, /O-91 is cited by no «Gap:» line/, /names launch\.ts without its path/, /launch\.ts:12 by its line/);
  has(faults, /T-8: «- Mitigations:.*is no label/, /T-8: no mitigation/, /ADR-013 has no «no such words in it»/, /T-9: no mitigation/,
    /T-2 is given twice/, /«### T10 no dash» is not «### T-n <title>»/, /spec «No such part», which is no heading/, /ADR-012:35 by its line/,
    /\.env\.example:51 by its line/, /names deploy\/docker\/\.env\.example:51 outside backticks/, /O-91 names no threat/,
    /O-92 names T-9, whose «Gap:» lines do not cite it/, /T-8 cites O-92, whose line under «## Gaps» does not name it/);
  has(faults, /^T-11 \(b\): no mitigation/, /ADR-006 has no decision 42/, /T-12: no mitigation/, /ADR-007 leaves «The gate's known gaps \(RFC 002» open/,
    /ADR-007 leaves «Out of scope:» open, under «The gate's known gaps/, /T-13: no mitigation/, /names no part of ADR-013/, /T-14: no mitigation/,
    /ADR-098 has no «## Consequences»/, /T-15: no mitigation/, /«4409» is too weak an anchor/, /«0o600» is too weak an anchor/,
    /server\.ts holds «issueCookie», which the line says it lacks/, /T-16: no mitigation/);
  // A test that does not run is no evidence; a citation with a space escapes no check; a doc or a skill stops nothing.
  has(faults, /idle\.test\.mjs has no test «a commented test»/, /idle\.test\.mjs has no test «a test in a block»/, /idle\.test\.mjs has no test «a skipped test»/,
    /T-17: no mitigation/, /cites `packages\/hub\/src\/api\/server\.ts#!issue Cookie` with a space/, /cites `packages\/hub\/src\/api\/server\.ts#no such thing` with a space/,
    /T-18: no mitigation/, /T-19: no mitigation/, ...idle.map((title) => new RegExp(`idle\\.test\\.mjs has no test «${escape(title)}»`)));
  // A citation that climbs out of the repository is refused unread: `files` throws on any read outside it.
  has(faults, /cites packages\/\.\.\/\.\.\/README\.md#Fleet, which climbs out of the repository/, /cites tests in tools\/\.\.\/\.\.\/x\.test\.mjs, which climbs out/,
    /«- Accepted by: \[ADR-013 Consequences\]\(\.\.\/decisions\/ADR-013-x\/.*is not «- Accepted by:/, /^T-21: no mitigation/);
  assert.throws(() => files.read('packages/../../README.md'), /outside the repository/);
  // An ADR that does not say who accepted it; a quote it holds twice; a part that leaves the risk to this document,
  // quoted, cited as a decision or as a heading that holds it; a part under Context or an alternative rejected.
  has(faults, /ADR-097 does not say who accepted it/, /^T-22: no mitigation/, /ADR-096 holds «Not covered» 2 times/, /^T-23: no mitigation/,
    /ADR-096 «the disk is anyone's» leaves the risk to this document/, /^T-24: no mitigation/,
    /ADR-096 «Consequences» leaves the risk to this document in «- Not covered: the disk is anyone's/, /^T-25: no mitigation/,
    /ADR-096 has «A fact of the context» under «Context»/, /^T-26: no mitigation/, /ADR-096 has «too costly for now» under «Alternatives rejected»/, /^T-27: no mitigation/,
    /ADR-096 «Context» says what was so/, /ADR-096 «Alternatives rejected» says what was so/, /^T-28: no mitigation/,
    /ADR-096 decision 2 leaves the risk to this document/, /^T-29: no mitigation/, /names T-98, which is no threat here/,
    /ADR-096 has «never built» under «Alternatives it rejected»/, /^T-32: no mitigation/);
  // A claim that something is missing is no mitigation; a range ends where it says; a task an ADR leaves open, by its
  // heading or by its Status, accepts nothing, quoted or inside a heading cited whole; what the ADR does take still counts.
  has(faults, /^T-33: no mitigation/, /ADR-095 has no decision 3/, /^T-34: no mitigation/,
    /ADR-007 leaves «Enforce the gate: a held supervisor write becomes a suggestion» open, under «Its tasks»/,
    /ADR-007 leaves «Consolidation while idle, by a worker session» open, under «Its tasks»/, /^T-35: no mitigation/,
    /ADR-095 «A wall, built later» is in A-91, which its Status says is not accepted with it/, /^T-36: no mitigation/,
    /ADR-095 «Consequences» holds A-91, which its Status says is not accepted with it/, /^T-37: no mitigation/);
  assert.ok(!faults.some((f) => /^T-38: no mitigation|The rest it takes|ADR-095 has no decision [12]\b/.test(f)), faults.join('\n'));
  // A risk the text calls open is its own case without evidence, said in that case, and «Open risks» lists exactly those.
  has(faults, /^T-39 says no decision accepts a risk, yet holds evidence/, /^T-40 says above its cases that no decision accepts a risk/,
    /«## Open risks» lists T-6, which is no case without evidence/, /«## Open risks»: «- T-3 without its mark\.…» is not «- \*\*T-n \(x\)\*\* …»/,
    /«## Open risks» does not list T-3, which holds no evidence/, /«## Open risks» does not list T-11 \(b\), which holds no evidence/, /^T-41 \(b\): no mitigation/);
  assert.ok(!faults.some((f) => /^T-41 \(b\) says|does not list T-41|lists T-41|^T-41 \(a\)/.test(f)), faults.join('\n'));
  // What the same ADR does accept still counts: a quote it holds once, in an item that says «open» without pointing
  // here or points here without leaving it open, and a decision over two lines, the note after it not its own.
  assert.ok(!faults.some((f) => /^T-30: no mitigation|another thing|where it is weighed|ADR-096 decision 1|names T-30|^T-31: no mitigation/.test(f)), faults.join('\n'));
  assert.ok(!faults.some((f) => /T-6: no mitigation|T-7: no mitigation|fixture\.test\.mjs has no test|T-11 \(a\)/.test(f)), faults.join('\n'));
  assert.ok(!faults.some((f) => /T-20: no mitigation|has no test «after a glob»|has no test «skipped on one platform»/.test(f)), faults.join('\n'));
  assert.deepEqual([...testTitles(files.read('tools/docs/fixture.test.mjs'), 'tools/docs/fixture.test.mjs')], ['the owner\'s "page"']);
  assert.deepEqual([...testTitles(files.read('tools/docs/idle.test.mjs'), 'tools/docs/idle.test.mjs')], ['after a glob', 'skipped on one platform']);

  // The same faults made in the real document, so each check is proved on the lines it guards.
  const t = first(/^- Test: `([^`]+)` — (.+)$/m);
  has(ac2Faults(doc.replace(t[0], () => `${t[0]}, renamed`), real), new RegExp(`${escape(t[1])} has no test «${escape(t[2])}, renamed»`));
  const a = codeCitations(doc).find((c) => c.anchor && !c.negative);
  has(ac2Faults(doc.replace(`\`${a.token}\``, () => `\`${a.token}NoSuchAnchor\``), real), new RegExp(`has no «${escape(a.anchor)}NoSuchAnchor»`));
  has(ac2Faults(proseOnly(doc, 'T-1'), real), /^T-1: no mitigation/);
  const acc = first(/^- Accepted by: \[(ADR-\d{3})[^\]]*\]\(\.\.\/decisions\/([^)]+)\)/m);
  const draft = filesOf({ [`docs/decisions/${acc[2]}`]: real.read(`docs/decisions/${acc[2]}`).replace(/^- \*\*Status:\*\* .*$/m, '- **Status:** Proposed (a draft binds nothing)') });
  has(ac2Faults(doc, draft), new RegExp(`${acc[1]} is not accepted`));
  // The same decision accepted by an agent alone, as ADR-020 to ADR-022 were until the owner's yes: «(the owner)» is then wrong.
  const agents = filesOf({ [`docs/decisions/${acc[2]}`]: real.read(`docs/decisions/${acc[2]}`).replace(/^- \*\*Status:\*\* .*$/m, '- **Status:** Accepted (2026-12-20, by the agent the owner let drive)') });
  has(ac2Faults(doc, agents), new RegExp(`${acc[1]} was accepted by an agent, not as written`));
  const byOwner = first(/^- Accepted by: .*\(the owner\)$/m)[0];
  has(ac2Faults(doc.replace(byOwner, () => byOwner.replace(/\(the owner\)$/, `(${AGENT})`)), real), /was accepted by the owner, not as written/);
  const gap = first(/^- Gap: ([A-Z]-\d+).*$/m);
  has(ac2Faults(doc.replace(gap[0], () => gap[0].replace(gap[1], 'GAP-99')), real), /Gap «GAP-99» is no task ID/, /names GAP-99, a label no task has/, new RegExp(`${gap[1]} names T-\\d+, whose «Gap:» lines do not cite it`));
  has(ac2Faults(doc.replace(gap[0], () => gap[0].replace(gap[1], 'O-999')), real), /Gap «O-999» has no line under «## Gaps»/);
  const sect = first(/^- Accepted by: \[(ADR-\d{3}) §(\d+)/m);
  has(ac2Faults(doc.replace(sect[0], () => sect[0].replace(/§\d+/, '§42')), real), new RegExp(`${sect[1]} has no decision 42`));
  const shadow = first(/^- Accepted by: \[ADR-007 §4\]/m)[0];
  has(ac2Faults(doc.replace(shadow, () => "- Accepted by: [ADR-007 §4 and «The gate's known gaps (RFC 002»]"), real), /ADR-007 leaves «The gate's known gaps \(RFC 002» open/);
  const neg = codeCitations(doc).find((c) => c.negative);
  assert.ok(neg, 'the threat model has no #! citation: this fixture must learn another');
  has(ac2Faults(doc, filesOf({ [neg.path]: `${real.read(neg.path)}\n// ${neg.anchor}\n` })), new RegExp(`holds «${escape(neg.anchor)}», which the line says it lacks`));
  has(ac2Faults(doc.replace(`\`${neg.token}\``, () => `\`${neg.token} not here\``), real), new RegExp(`cites \`${escape(neg.token)} not here\` with a space`));
  has(ac2Faults(doc.replace(`\`${a.token}\``, () => `\`${a.path}#no such thing\``), real), new RegExp(`cites \`${escape(a.path)}#no such thing\` with a space`));
  // The cited test commented out, skipped, or skipped by its options, in its own file: the citation no longer resolves.
  const src = real.read(t[1]);
  const call = src.lastIndexOf('test(', src.indexOf(t[2]));
  assert.ok(call >= 0 && /['"`]/.test(src[call + 5]), `${t[1]} has no test('… before «${t[2]}»: this fixture must learn another`);
  const line = src.lastIndexOf('\n', call) + 1;
  const gone = new RegExp(`${escape(t[1])} has no test «${escape(t[2])}»`);
  has(ac2Faults(doc, filesOf({ [t[1]]: `${src.slice(0, line)}// ${src.slice(line)}` })), gone);
  has(ac2Faults(doc, filesOf({ [t[1]]: `${src.slice(0, call)}test.skip(${src.slice(call + 5)}` })), gone);
  let shut = call + 6; // the title's closing quote
  while (shut < src.length && src[shut] !== src[call + 5]) shut += src[shut] === '\\' ? 2 : 1;
  assert.ok(shut < src.length, `${t[1]}: the title «${t[2]}» never closes: this fixture must learn another`);
  has(ac2Faults(doc, filesOf({ [t[1]]: `${src.slice(0, shut + 1)}, { skip: true }${src.slice(shut + 1)}` })), gone);
  // A threat whose one mitigation is a doc: no evidence in code.
  const docOnly = proseOnly(doc, 'T-1').replace(/^(### T-1 [\s\S]*?^- Mitigation: ).*$/m, '$1written down (`docs/standards/threat-model.md#Threats`).');
  assert.ok(docOnly.includes('`docs/standards/threat-model.md#Threats`'), 'T-1 has no Mitigation line: this fixture must learn another');
  has(ac2Faults(docOnly, real), /^T-1: no mitigation/);
  // A threat in cases holds evidence for each: (d) of T-4 alone stripped of its own is named, though (a) and (f) have theirs.
  const caseD = first(/^\*\*\(d\)[\s\S]*?(?=^\*\*\(e\))/m)[0];
  const bare = doc.replace(caseD, () => caseD.split('\n').filter((l) => !/^\s*- (?:Mitigation|Test|Accepted by):/.test(l)).join('\n'));
  const namesD = /^T-4 (?:\([a-z]\), T-4 )*\(d\)[,:]/;
  assert.ok(!ac2Faults(doc, real).some((f) => namesD.test(f)), 'T-4 (d) is already bare in the real document: this fixture must learn another');
  has(ac2Faults(bare, real), namesD);
  has(ac3Faults(bare, real), namesD);
  // An open risk merged into the case beside it passes on that case's evidence: refused, and no longer listed as open.
  // The owner decided every such case (ADR-026), so (c) is made open again first: its acceptance gone, its words back.
  const caseC = first(/^\*\*\(c\) As another local user[\s\S]*?(?=^\*\*\(d\))/m)[0];
  const opened = doc.replace(caseC, () => caseC.replace(/^- Accepted by: .*$/m, 'No decision accepts it.'));
  has(ac2Faults(opened, real), /^T-4 \(c\): no mitigation/, /«## Open risks» does not list T-4 \(c\), which holds no evidence/);
  const listed = opened.replace(/^## Open risks$/m, '## Open risks\n- **T-4 (c)** another local user, through the port.');
  assert.ok(!ac2Faults(listed, real).some((f) => /Open risks/.test(f)), 'an open case listed under «## Open risks» is in step');
  const markD = first(/^\*\*\(d\)[^*]*\*\*/m)[0];
  const merged = listed.replace(markD, () => 'Through the files Fleet keeps private:');
  has(ac2Faults(merged, real), /^T-4 \(c\) says no decision accepts a risk, yet holds evidence that covers another/, /«## Open risks» lists T-4 \(c\), which is no case without evidence/);
  // What ADR-026 still accepts, each case by the number it has there, which never moves: a task that closes one takes its line out here, and the
  // ADR then says «n. Closed by X (date): …» in its place. The lines of this document that cite the ADR, and the ADR, are both held to it.
  const accepted = { 1: 'T-2 (b)', 2: 'T-4 (b)', 3: 'T-4 (c)', 4: 'T-4 (e)', 5: 'T-19 (b)', 6: 'T-20 (b)', 7: 'T-26 (b)', 8: 'T-27 (b)', 9: 'T-29 (b)', 10: 'T-32 (b)', 11: 'T-33 (b)' };
  const numbered = Object.entries(accepted).map(([n, id]) => `${id} §${n}`);
  assert.deepEqual(threats(doc).flatMap(threatCases).flatMap((c) => c.lines.flatMap((l) => (/^- Accepted by: \[ADR-026/.test(l) ? [`${c.id} ${/§\d+/.exec(l)?.[0]}`] : []))), numbered);
  const given = real.read(`docs/decisions/${real.list('docs/decisions').find((x) => x.startsWith('ADR-026-'))}`);
  assert.deepEqual([...given.matchAll(/^(\d+)\. \*\*(T-\d+ \([a-z]\))/gm)].map((m) => `${m[2]} §${m[1]}`), numbered);
  // The real ADRs: ADR-006 holds «Not covered» twice, and its second leaves the disk to this document; ADR-005's
  // Consequences leave a prompt-injected supervisor to it. None of them accepts what it leaves here.
  const adr = (n) => real.list('docs/decisions').find((x) => x.startsWith(`${n}-`));
  const accepts = (says, n) => `- Accepted by: [${says}](../decisions/${adr(n)}) (the owner)`;
  const more = doc.replace(byOwner, () => [byOwner, accepts('ADR-006 «Not covered»', 'ADR-006'), accepts("ADR-006 «Fleet has no sandbox between the owner's»", 'ADR-006'), accepts('ADR-005 Consequences', 'ADR-005')].join('\n'));
  has(ac2Faults(more, real), /ADR-006 holds «Not covered» 2 times/, /ADR-006 «Fleet has no sandbox between the owner's» leaves the risk to this document/,
    /ADR-005 «Consequences» leaves the risk to this document/);
  // «## Accepted risks» out of step with the Accepted-by lines: a threat left out, one added, a decision with no bullet.
  const risk = first(/^- \[(ADR-\d{3})\]\([^)]*\)[^\n]*?\((T-\d+)(?:, T-\d+)*\)[^\n]*$/m);
  const fewer = risk[0].replace(/\((T-\d+(?:, T-\d+)*)\)/, (_, list) => `(${list.split(', ').slice(1).join(', ')})`);
  has(ac2Faults(doc.replace(risk[0], () => fewer), real), new RegExp(`«## Accepted risks» for ${risk[1]} does not name ${risk[2]}, whose «Accepted by:» lines cite it`));
  const stray = threats(doc).find((x) => !x.lines.some((l) => /^\s*- Accepted by:/.test(l)));
  assert.ok(stray, 'every threat has an Accepted-by line: this fixture must learn another');
  has(ac2Faults(doc.replace(risk[0], () => risk[0].replace(`(${risk[2]}`, `(${stray.id}, ${risk[2]}`)), real), new RegExp(`«## Accepted risks» for ${risk[1]} names ${stray.id}, whose «Accepted by:» lines do not cite it`));
  has(ac2Faults(doc.replace(`${risk[0]}\n`, ''), real), new RegExp(`${risk[1]} is cited by an «Accepted by:» line, but «## Accepted risks» has no bullet for it`));
  // Last, so that every fixture above runs even while the real document is red.
  assert.deepEqual(ac2Faults(doc, real), []);
});

test('O-1 AC-2: a risk the text calls open is refused beside evidence for another in any of the usual words, wherever its lines wrap; one the owner accepted is not', () => {
  const held = first(/^- Test: `[^`]+` — .+$/m)[0];
  const refused = (words) => ac2Faults(`## Threats\n### T-1 words\n${words}\n${held}`, real).some((f) => /^T-1 says no decision accepts a risk, yet holds evidence/.test(f));
  const open = ['No decision accepts it.', 'Nobody has accepted the first.', 'It is accepted nowhere.', 'Nothing decides it.',
    'Until they say so, nobody accepted it here.', 'Nobody accepts it.', 'Nobody has yet accepted it.', 'No one accepted it.', 'No ADR accepts it.', "No decision of the owner's accepts it.",
    'So far no\ndecision accepts it.', 'It was accepted by nobody.', 'It is not accepted yet.', 'It is not yet accepted.', 'An unaccepted risk.', 'The owner has not accepted it.',
    'The owner has not yet decided it.', 'It stays until the owner answers.', 'It is put to the owner with the push.', 'The risk is still open.'];
  const accepted = ['The owner accepts it until O-2 ships.', 'ADR-006 leaves it to this document («the risk is left open here»); the owner accepts it.', 'They accept none of it.',
    'Loopback is open to every user.', 'Nothing mitigates it; the owner accepts it.', 'Nothing stops it today, and ADR-012 accepts that.', 'It does not accept another name.'];
  assert.deepEqual(open.filter((words) => !refused(words)), [], 'these pass beside evidence');
  assert.deepEqual(accepted.filter(refused), [], 'these are taken for a risk nobody accepted');
});

test('O-1 AC-3: the hub running commands on every node, a compromised node, a repository or page steering the supervisor through screen text, and a hostile process on the same computer each have their threat', () => {
  const without = doc.replace(/^### T-3 .*$/m, '### T-99 Another threat');
  has(ac3Faults(without, real), /T-3 is missing/);
  has(ac3Faults(doc.replace(/^### T-2 .*$/m, '### T-2 A node'), real), /T-2 is «A node»/);
  has(ac3Faults(proseOnly(doc, 'T-1'), real), /^T-1: no mitigation/);
  // Last, so that every fixture above runs even while the real document is red.
  assert.deepEqual(ac3Faults(doc, real), []);
});

test('O-1 AC-4: each condition before an outside login or money has a unique TM number in order, its proof, and the task that delivers it, and every TM cited exists', () => {
  assert.deepEqual(ac4Faults(doc), []);
  const twice = doc.replace(/^\| TM-4 \|/m, '| TM-3 |');
  has(ac4Faults(twice), /row 4 is TM-3/);
  const orphan = doc.replace(/^(\| TM-8 \|[^|]*\|[^|]*\|)[^|]*\|/m, '$1 — |');
  has(ac4Faults(orphan), /TM-8 names no task/);
  // The first number the table does not give: a condition that does not exist, however many the table holds.
  const none = `TM-${(doc.match(/^\| TM-\d+ \|/gm) ?? []).length + 1}`;
  assert.ok(!new RegExp(`^\\| ${none} \\|`, 'm').test(doc), `${none} is in the table: this fixture must learn another`);
  has(ac4Faults(doc.replace(/^(\| TM-6 \|(?:[^|]*\|){3}).*$/m, `$1 ${none} |`)), new RegExp(`TM-6 needs ${none}\\b`), new RegExp(`names ${none}\\b`));
  has(ac4Faults(doc.replace(/^(\| TM-5 \|[^|]*\|)[^|]*\|/m, '$1 — |')), /TM-5 says nothing of what proves it/);
  has(ac4Faults(doc.replace(/^(\| TM-3 \|(?:[^|]*\|){2})[^|]*\|/m, '$1 GAP-99 |')), /TM-3 is delivered by GAP-99, which is no task/, /TM-3 names no task/);
  // A task under «## Gaps» delivers a condition only where its own line names it, and every condition it names says so.
  const other = gapDefinitions(doc).find((g) => !g.conditions.includes('TM-4'));
  assert.ok(other, 'every task under «## Gaps» names TM-4: this fixture must learn another');
  has(ac4Faults(doc.replace(/^(\| TM-4 \|(?:[^|]*\|){2})[^|]*\|/m, `$1 ${other.task} |`)), new RegExp(`TM-4 is delivered by ${other.task}, whose line under «## Gaps» names no TM-4`),
    /N-10 names TM-4, whose «Delivered by» does not name it/);
});

test('O-1 AC-5: ADR-005, ADR-006, ADR-007 and ADR-010 each link to the threat model', () => {
  assert.deepEqual(ac5Faults(real), []);
  const adr = real.list('docs/decisions').find((f) => f.startsWith('ADR-010-'));
  const unlinked = filesOf({ [`docs/decisions/${adr}`]: real.read(`docs/decisions/${adr}`).replaceAll('](../standards/threat-model.md)', '](../spec.md)') });
  has(ac5Faults(unlinked), /ADR-010 does not link/);
});
