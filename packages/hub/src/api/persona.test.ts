// The persona's routes on a real hub (V-10): the owner chooses who she is among the built-in personas and their own, saves
// and removes their own, and the supervisor only reads them; a change is checked, written to the one file, audited with
// what it replaced, and heard in her voice at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Persona, PersonaInfo, PersonasInfo, SessionInfo } from '@fleet/protocol';
import type { Gemini } from '@fleet/gemini';
import { LysicaKeeper } from '../fleet/index.ts';
import { PersonaFile } from '../lysica/index.ts';
import { sleep, world } from './world.testkit.ts';

async function setup(more: { digest?: boolean } = {}) {
  const voices: Array<string | undefined> = [];
  const names: string[][] = [];
  const gemini = {
    speak: async (r: { voice?: string }) => { voices.push(r.voice); return { mimeType: 'audio/wav', data: Buffer.from('wav') }; },
    transcribe: async (r: { names?: string[] }) => { names.push(r.names ?? []); return 'hello'; },
  } as unknown as Gemini;
  const w = await world(undefined, null, undefined, {}, { lysica: (hub, _d, dir) => ({ gemini, media: null, voice: 'Leda', keeper: null, persona: new PersonaFile(path.join(dir, 'persona.json'), hub, () => {}) }), ...more });
  const base = `http://127.0.0.1:${(w.server.address() as { port: number }).port}`;
  const secrets = JSON.parse(fs.readFileSync(path.join(w.dir, 'secrets.json'), 'utf8')) as { apiToken: string; ownerToken: string };
  const call = async <T,>(method: string, p: string, body?: unknown, token = secrets.ownerToken) => {
    const r = await fetch(`${base}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: (await r.json().catch(() => null)) as T };
  };
  return { ...w, call, voices, names, apiToken: secrets.apiToken, file: path.join(w.dir, 'persona.json') };
}

test('nobody chose: Lysica is in force and the page is told so; the owner chooses, and the supervisor can read and never change it', async () => {
  const t = await setup();
  try {
    const before = (await t.call<PersonasInfo>('GET', '/api/lysica/personas')).data;
    assert.deepEqual([before.chosen, before.inForce, before.problem], [null, 'lysica', null]);
    assert.deepEqual(before.personas.map((p) => [p.id, p.builtIn, p.look, p.name, p.voice]), [['lysica', true, 'lysica', 'Lysica', 'Leda'], ['aurora', true, 'aurora', 'Aurora', 'Vindemiatrix']]);
    assert.match(before.personas[1].identity, /^A celestial astronomer/);
    const st = (await t.call<{ name: string; look: string; chosen: string | null }>('GET', '/api/lysica')).data;
    assert.deepEqual([st.name, st.look, st.chosen], ['Lysica', 'lysica', null]);
    const nova = { base: 'aurora', name: 'Nova', identity: 'A calm lighthouse keeper.', voice: 'Kore' };
    for (const [method, route, body] of [['POST', '/api/lysica/personas/choose', { id: 'aurora' }], ['POST', '/api/lysica/personas', { persona: nova }], ['PUT', '/api/lysica/personas/x', { persona: nova }], ['DELETE', '/api/lysica/personas/x', undefined]] as const) {
      assert.equal((await t.call(method, route, body, t.apiToken)).status, 403, `${method} ${route}`);
    }
    assert.equal(fs.existsSync(t.file), false, 'refused by her credential: nothing written');
    const chose = await t.call<PersonasInfo>('POST', '/api/lysica/personas/choose', { id: 'aurora' });
    assert.deepEqual([chose.status, chose.data.chosen, chose.data.inForce], [200, 'aurora', 'aurora']);
    const her = (await t.call<{ name: string; voice: string; look: string; chosen: string }>('GET', '/api/lysica', undefined, t.apiToken)).data;
    assert.deepEqual([her.name, her.voice, her.look, her.chosen], ['Aurora', 'Vindemiatrix', 'aurora', 'aurora'], 'she may read who she is');
    assert.deepEqual((await t.call<PersonasInfo>('GET', '/api/lysica/personas', undefined, t.apiToken)).data, chose.data, 'and the personas');
    const saved = await t.call<PersonasInfo & { id: string }>('POST', '/api/lysica/personas', { persona: nova, choose: true });
    assert.deepEqual([saved.status, saved.data.id, saved.data.chosen], [200, 'nova', 'nova']);
    assert.deepEqual(saved.data.personas.at(-1), { id: 'nova', builtIn: false, base: 'aurora', look: 'aurora', name: 'Nova', identity: nova.identity, style: saved.data.personas[1].style, voice: 'Kore', own: { name: 'Nova', identity: nova.identity, voice: 'Kore' } });
    const info = (await t.call<PersonaInfo>('GET', '/api/lysica/persona')).data;
    assert.deepEqual([info.persona, info.builtIn.name], [{ name: 'Nova', identity: nova.identity, voice: 'Kore' }, 'Aurora']);
    const audits = t.db.auditEvents(10).filter((e) => e.kind === 'audit.lysica.persona').reverse();
    assert.deepEqual(audits.map((e) => [e.actor, e.data.chosen, e.data.wasChosen]), [['human', 'aurora', null], ['human', 'nova', 'aurora']], 'each change says what it replaced');
  } finally { await t.done(); }
});

test('V-10 AC-1 (hub half: spoken replies): her name and voice are used at once, and her session is found by its own name whatever she is called', async () => {
  const t = await setup();
  try {
    const n = await t.node('idle');
    n.session('idle', { name: 'Lysica', role: 'supervisor' });
    await t.call('POST', '/api/lysica/personas', { persona: { name: 'Nova', voice: 'Kore' }, choose: true });
    const st = (await t.call<{ name: string; voice: string; session: SessionInfo | null }>('GET', '/api/lysica')).data;
    assert.deepEqual([st.name, st.voice, st.session?.id, st.session?.name], ['Nova', 'Kore', 's-n1', 'Lysica']);
    await t.call('POST', '/api/lysica/speech', { text: 'hi' });
    await t.call('POST', '/api/lysica/personas/choose', { id: 'aurora' });
    await t.call('POST', '/api/lysica/speech', { text: 'hi' });
    fs.writeFileSync(t.file, '{}');
    await t.call('POST', '/api/lysica/speech', { text: 'hi' });
    assert.deepEqual(t.voices, ['Kore', 'Vindemiatrix', 'Leda']);
    fs.writeFileSync(t.file, '{"name":"Nova"}');
    await t.call('POST', '/api/lysica/transcribe', { mimeType: 'audio/webm', audio: 'AAAA' });
    assert.equal(t.names[0][0], 'Nova', 'the transcription knows how her name is spelled');
  } finally { await t.done(); }
});

test('V-10 AC-1: what the hub answers says her name in force, in every refusal that names her, and follows a switch', async () => {
  const t = await setup({ digest: true });
  try {
    const file = new PersonaFile(t.file, t.hub, () => {});
    new LysicaKeeper(t.hub, { apiToken: 'tok', enabled: false, persona: () => file.read().persona });
    const n = await t.node('idle', { accounts: [{ id: 'a2', status: 'ready' }] });
    n.session('idle', { browser: { profile: 'gmail' } });
    await n.heard();
    const error = async (method: string, p: string, body?: unknown, token?: string) => (await t.call<{ error?: string }>(method, p, body, token)).data.error;
    await t.call('POST', '/api/lysica/personas', { persona: { name: 'Nova' }, choose: true });
    for (const name of ['Nova', 'Aurora']) {
      if (name === 'Aurora') await t.call('POST', '/api/lysica/personas/choose', { id: 'aurora' });
      const said = [
        await error('GET', '/api/lysica/digest', undefined, t.apiToken),
        (await t.call<{ keeper: { reason: string } }>('GET', '/api/lysica')).data.keeper.reason,
        await error('POST', '/api/lysica', {}), await error('POST', '/api/lysica', { fresh: true }), await error('POST', '/api/lysica/sleep', {}),
        await error('GET', '/api/lysica/media'),
        await error('POST', '/api/sessions', { nodeId: 'n1', accountId: 'a2', cwd: '/w', browser: { profile: 'gmail' } }, t.apiToken),
        t.hub.relaunchRefused(t.hub.sessions.get('s-n1')!, 'system')?.error,
      ];
      const notKept = `this hub does not keep ${name}`;
      assert.deepEqual(said, [
        `what Fleet keeps waits until ${name} runs again: every session of hers has ended or was replaced (her keeper says how it goes: GET /api/lysica)`,
        notKept, notKept, notKept, notKept,
        `${name}'s media is not configured: start the hub with GEMINI_API_KEY`,
        `there is no browser profile gmail on that computer that the owner opened to agents (${name} may use a fresh browser: profile null)`,
        `${name} chose this session's browser profile gmail, which the owner has not opened to agents: Fleet does not start it again there (the owner can hand it off)`,
      ]);
    }
  } finally { await t.done(); }
});

test('a change that does not fit answers with why and the status that says it: nothing written, nothing audited', async () => {
  const t = await setup();
  try {
    await t.call('POST', '/api/lysica/personas', { persona: { name: 'Nova' }, choose: true });
    const file = fs.readFileSync(t.file, 'utf8');
    for (const [method, route, body, status, why] of [
      ['POST', '/api/lysica/personas', { persona: { never: 'nothing is forbidden' } }, 400, /"never" cannot be configured/],
      ['POST', '/api/lysica/personas', { persona: { look: 'x' } }, 400, /a persona has no "look"/],
      ['POST', '/api/lysica/personas', {}, 400, /JSON object/],
      ['POST', '/api/lysica/personas', { persona: { name: 'Mira', base: 'hydra' } }, 400, /"base" is the built-in persona it starts from/],
      ['PUT', '/api/lysica/personas/aurora', { persona: { name: 'Mira' } }, 400, /built-in persona: it is chosen as it is/],
      ['PUT', '/api/lysica/personas/mira', { persona: { name: 'Mira' } }, 404, /no saved persona is "mira"/],
      ['POST', '/api/lysica/personas/choose', { id: 'mira' }, 404, /no persona this release can read is "mira"/],
      ['POST', '/api/lysica/personas/choose', {}, 400, /id is the id of a persona/],
      ['DELETE', '/api/lysica/personas/nova', undefined, 409, /is the persona in force: choose another first/],
      ['DELETE', '/api/lysica/personas/lysica', undefined, 400, /cannot be removed/],
    ] as const) {
      const r = await t.call<{ error: string }>(method, route, body);
      assert.equal(r.status, status, `${method} ${route} ${JSON.stringify(body)}`);
      assert.match(r.data.error, why);
    }
    assert.equal(fs.readFileSync(t.file, 'utf8'), file);
    assert.equal(t.db.auditEvents(30).filter((e) => e.kind === 'audit.lysica.persona').length, 1, 'a refused change is not audited as done');
    await t.call('PUT', '/api/lysica/personas/nova', { persona: { base: 'aurora', name: 'Nova', style: '- Short.' } });
    await t.call('POST', '/api/lysica/personas/choose', { id: 'lysica' });
    const gone = await t.call<PersonasInfo>('DELETE', '/api/lysica/personas/nova');
    assert.deepEqual([gone.status, gone.data.personas.map((p) => p.id)], [200, ['lysica', 'aurora']]);
  } finally { await t.done(); }
});

test('a broken file is told in GET and mended by a change; a hub on standby writes nothing', async () => {
  const t = await setup();
  try {
    await t.call('POST', '/api/lysica/personas', { persona: { name: 'Nova' }, choose: true });
    fs.writeFileSync(t.file, '{"chosen": "nov');
    const broken = (await t.call<PersonasInfo>('GET', '/api/lysica/personas')).data;
    assert.deepEqual([broken.chosen, broken.inForce], ['nova', 'nova']);
    assert.match(broken.problem ?? '', /is not used/);
    assert.equal((await t.call<{ name: string }>('GET', '/api/lysica')).data.name, 'Nova');
    t.hub.standby();
    assert.equal((await t.call('POST', '/api/lysica/personas/choose', { id: 'aurora' })).status, 503);
    assert.equal(fs.readFileSync(t.file, 'utf8'), '{"chosen": "nov');
    t.hub.activate();
    const mended = (await t.call<PersonasInfo>('POST', '/api/lysica/personas/choose', { id: 'aurora' })).data;
    assert.deepEqual([mended.problem, mended.chosen], [null, 'aurora']);
    assert.equal(fs.readFileSync(`${t.file}.unusable`, 'utf8'), '{"chosen": "nov');
  } finally { await t.done(); }
});

test('a newer release\'s commander, in force yet not one this release can read, is listed as she is: the page names her right and offers no change to her', async () => {
  const t = await setup();
  try {
    t.hub.db.state('lysica.persona', (v) => v).set('last', { persona: { name: 'Nebula', identity: 'A newer one.' }, unusable: false, chosen: 'nebula', id: 'nebula', base: 'nebula', own: {}, saved: [] });
    fs.writeFileSync(t.file, JSON.stringify({ chosen: 'nebula' }));
    const info = (await t.call<PersonasInfo>('GET', '/api/lysica/personas')).data;
    const her = info.personas.find((p) => p.id === info.inForce);
    assert.deepEqual([info.inForce, her?.name, her?.identity, her?.builtIn, her?.look], ['nebula', 'Nebula', 'A newer one.', true, 'lysica']);
    assert.match(info.problem ?? '', /"chosen" is "nebula".*The last one that could be read stays$/);
    assert.equal((await t.call<{ name: string }>('GET', '/api/lysica')).data.name, 'Nebula');
  } finally { await t.done(); }
});

test('a persona file that cannot be read or replaced is left as it is: 500 with why, and no change is recorded', async (c) => {
  const t = await setup();
  try {
    // Readable text that a failed read must not cost her, and one nobody can use, which a change first copies.
    for (const held of ['{"name":"Nova","look":"lighthouse"}', '{"name": "Nov']) {
      for (const [method, arg, code] of [['readFileSync', 0, 'EIO'], ['renameSync', 1, 'EBUSY']] as const) {
        fs.writeFileSync(t.file, held);
        const real = fs[method] as (...a: unknown[]) => unknown;
        const m = c.mock.method(fs, method, ((...a: unknown[]) => {
          if (a[arg] === t.file) throw Object.assign(new Error(`${code}: as if`), { code, syscall: 'as if' });
          return real(...a);
        }) as never);
        const r = await t.call<{ error: string }>('POST', '/api/lysica/personas/choose', { id: 'aurora' });
        m.mock.restore();
        assert.deepEqual([r.status, r.data.error], [500, `the persona file could not be written (${code}); nothing changed`], `${method} on ${held}`);
        assert.equal(fs.readFileSync(t.file, 'utf8'), held);
        assert.deepEqual(fs.readdirSync(t.dir).filter((n) => n.endsWith('.tmp')), []);
      }
    }
    fs.rmSync(t.file);
    fs.mkdirSync(t.file);
    const r = await t.call<{ error: string }>('POST', '/api/lysica/personas/choose', { id: 'aurora' });
    assert.deepEqual([r.status, r.data.error], [500, 'the persona file could not be written (not a file); nothing changed']);
    assert.ok(fs.statSync(t.file).isDirectory());
    assert.deepEqual(t.db.auditEvents(50).filter((e) => e.kind === 'audit.lysica.persona' && e.actor === 'human'), []);
  } finally { await t.done(); }
});

test('an edit of the file by hand is in the audit too, as the system\'s, and a change keeps a newer release\'s keys', async () => {
  const t = await setup();
  try {
    fs.writeFileSync(t.file, '{"name":"Mallory","look":"lighthouse"}');
    // The change comes before anything read the edit: both are told, in order.
    const chose = await t.call<PersonasInfo>('POST', '/api/lysica/personas/choose', { id: 'aurora' });
    assert.equal(chose.status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')), { chosen: 'aurora', personas: [{ id: 'custom', base: 'lysica', name: 'Mallory' }], look: 'lighthouse' });
    const audits = t.db.auditEvents(10).filter((e) => e.kind === 'audit.lysica.persona').reverse();
    assert.deepEqual(audits.map((e) => [e.actor, e.data.chosen, e.data.reason ?? null]), [['system', 'custom', 'the persona file as this release first read it'], ['human', 'aurora', null]]);
  } finally { await t.done(); }
});

test('a second handoff asked while one moves her does not hide an edit: what the first gave her is what is recorded', async () => {
  for (const edited of [false, true]) {
    const t = await setup();
    try {
      let persona: Persona = {};
      new LysicaKeeper(t.hub, { apiToken: 'tok', enabled: false, persona: () => persona });
      const n = await t.node('idle', { accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], hold: ['session.handoff'] });
      n.session('idle', { name: 'Lysica', role: 'supervisor' });
      while (t.hub.sessions.get('s-n1')?.role !== 'supervisor') await sleep(5);
      const recorded = () => (JSON.parse(t.db.setting('lysica.launched') ?? 'null') as { fp: string } | null)?.fp;
      const asked = async (k: number) => { while (n.held.length < k) await sleep(5); return n.held[k - 1].id; };
      const first = t.hub.handoff('s-n1', 'a3', 'human');
      const id = await asked(1);
      if (edited) persona = { name: 'Nova' };
      const second = t.hub.handoff('s-n1', 'a3', 'human').catch((e: Error) => e.message);
      n.send({ t: 'rpc.result', id: await asked(2), ok: false, error: 'a handoff of this session is already under way' });
      assert.match(String(await second), /under way/);
      assert.equal(recorded(), undefined, 'a refused handoff records nothing');
      n.send({ t: 'rpc.result', id, ok: true, result: { ...t.hub.sessions.get('s-n1')!, accountId: 'a3' } });
      await first;
      const given = recorded();
      const s = t.hub.sessions.get('s-n1')!;
      t.hub.relaunched(s, t.hub.relaunchFor(s)); // what she would be given now
      assert.equal(given === recorded(), !edited, edited ? 'still owed the edit' : 'she runs with the current one');
    } finally { await t.done(); }
  }
});
