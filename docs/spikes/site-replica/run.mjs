// Runs the spike (S-16): `node docs/spikes/site-replica/run.mjs <folder for recordings> [1..7]`. No network is used.
// Part 5 reads a trace with `unzip`. A recording made here is never committed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { startSite, USER, PASSWORD, OWNER } from './site.mjs';
import { pagePass, apiPass } from './passes.mjs';
import { startReplica, scrub, spellings } from './replica.mjs';
import { pageStructure, networkStructure, compare } from './structure.mjs';

const dir = path.resolve(process.argv[2] ?? 'tmp/site-replica'), only = process.argv[3];
fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch();
const say = (s = '') => console.log(s);
const show = (steps) => { for (const s of steps) say(`  ${s.ok ? 'ok  ' : 'FAIL'} ${s.name.padEnd(15)} ${String(s.ms).padStart(5)} ms  ${s.error ?? s.note ?? ''}`); };
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const task = { user: USER, password: PASSWORD, client: 'Client Three', amount: 120 };

/** A pass in a fresh browser context; `before` prepares it (a recording to replay, a clock). */
async function pass(url, i, { before, onStep, ...options } = {}) {
  const context = await browser.newContext(options), page = await context.newPage();
  await before?.(context, page);
  const steps = await pagePass(page, url, i, onStep);
  return { steps, context, page, close: () => context.close() };
}
/** The guided pass: recorded as a HAR (`mode`) and a trace, on a site that is then switched off. */
async function record(name, { mode = 'full', variant, readOnly } = {}) {
  const site = await startSite({ variant }), pages = new Map(); let code;
  const p = await pass(site.url, { ...task, readOnly, code: () => (code = site.sms()) }, {
    before: async (c) => { await c.routeFromHAR(path.join(dir, `${name}.har`), { update: true, updateMode: mode, updateContent: 'embed' }); await c.tracing.start({ screenshots: true, snapshots: true }); },
    onStep: async (step, page) => { for (const [k, v] of await pageStructure(page)) pages.set(k, v); },
  });
  await p.context.tracing.stop({ path: path.join(dir, `${name}.trace.zip`) });
  await p.close(); const sid = site.sid(); await site.stop();
  return { origin: site.url, steps: p.steps, code, sid, hits: site.hits, pages, har: read(`${name}.har`) };
}
/** Three things a real site refuses, asked from a page that never logged in. */
async function probes(url, before) {
  const context = await browser.newContext(), page = await context.newPage(); await before?.(context); await page.goto(url + '/login');
  const ask = (path, o) => page.evaluate(([p, x]) => fetch(p, x).then((r) => r.status, () => 'no answer'), [path, o]);
  const post = (body, type, token) => ({ method: 'POST', headers: { 'content-type': type, ...(token ? { 'x-csrf-token': token } : {}) }, body });
  const csrf = await page.locator('[name=_csrf]').inputValue();
  say(`  asked with no login: the list ${await ask('/api/invoices')}; filing with a made-up CSRF token ${await ask('/api/filings', post('{"period":"2026-11"}', 'application/json', 'made-up'))}; a login with a wrong password ${await ask('/login', post(`_csrf=${csrf}&user=${USER}&password=wrong`, 'application/x-www-form-urlencoded'))}`);
  await context.close();
}
const section = (n, title) => { const go = !only || only === String(n); if (go) say(`\n== ${n}. ${title}`); return go; };

const base = await record('base');
const recorded = { user: USER, password: PASSWORD, code: base.code, client: task.client, amount: 120 };
const inputs = { ...task, code: () => base.code };
const layer = (o = {}) => startReplica(base.har, { origin: base.origin, recorded, ...o });
let generated = [];

if (section(1, 'the guided pass on the real site, and how it was recorded')) {
  show(base.steps);
  say(`  ${base.har.log.entries.length} requests recorded, ${base.har.log.entries.filter((e) => e.request.url.includes('/api/ping')).length} of them the page's own heartbeat; HAR ${fs.statSync(path.join(dir, 'base.har')).size} bytes, trace ${fs.statSync(path.join(dir, 'base.trace.zip')).size} bytes`);
  const site = await startSite(); await probes(site.url);
  const other = await apiPass(site.url, { ...task, amount: 999, code: site.sms }), again = await apiPass(site.url, { ...task, code: site.sms }); await site.stop();
  say(`  another amount: ${other.rows} rows, total ${other.total}; the task a second time: ${again.rows} rows`);
}
if (section(2, 'the recording replayed by Playwright alone (routeFromHAR), the site off')) {
  const naive = (c) => c.routeFromHAR(path.join(dir, 'base.har'), { notFound: 'abort' });
  const p = await pass(base.origin, inputs, { before: naive }); show(p.steps); await p.close(); await probes(base.origin, naive);
  const nonce = JSON.parse(base.har.log.entries.find((e) => e.request.method === 'POST' && e.request.url.endsWith('/api/invoices')).request.postData.text).nonce;
  const pinned = async (c) => { await naive(c); await c.addInitScript((n) => { crypto.randomUUID = () => n; }, nonce); };
  const q = await pass(base.origin, inputs, { before: pinned });
  say('  the same with the page\'s nonce pinned to the recorded one, to see what lies behind that failure:'); show(q.steps.slice(5)); await q.close();
  const o = await pass(base.origin, { ...inputs, amount: 999 }, { before: pinned }); say(`  another amount, nonce pinned: "add" ${o.steps[5].ok ? 'passes' : `fails, ${o.steps[5].error}`}`); await o.close();
}
if (section(3, 'the same recording behind the thin stateful layer, the site off')) {
  let r = await layer({ learn: true }); let p = await pass(r.url, inputs); show(p.steps); await p.close();
  generated = r.generated(); say(`  learned in this first replay: ${generated}; refused ${r.refused.length}; answered from an earlier state: ${r.guessed.length}`); await r.stop();
  let good = 0, refused = 0; const guessed = [];
  for (let n = 0; n < 10; n++) { r = await layer({ generated }); p = await pass(r.url, inputs); good += p.steps.every((s) => s.ok); refused += r.refused.length; guessed.push(...r.guessed); await p.close(); await r.stop(); }
  say(`  ten more replays, strict: ${good}/10 whole passes ok, refused ${refused}, answered from an earlier state ${guessed.length} (${[...new Set(guessed.map((g) => g.split(' ')[0]))].join(', ') || 'nothing'})`);
  r = await layer({ generated }); say(`  over the network API: ${JSON.stringify(await apiPass(r.url, inputs).catch((e) => e.message))}`); await r.stop();
  r = await layer({ generated }); await probes(r.url); await r.stop();
  r = await layer({ generated }); await apiPass(r.url, inputs); say(`  the same task a second time on one replica: ${await apiPass(r.url, inputs).catch((e) => e.message)}`); await r.stop();
  r = await layer({ generated }); p = await pass(r.url, { ...inputs, password: 'wrong' }); say(`  wrong password: stops at "${p.steps.find((s) => !s.ok)?.name}"; ${r.refused[0]}`); await p.close(); await r.stop();
  r = await layer({ generated }); p = await pass(r.url, { ...inputs, amount: 999 }); say(`  another amount: stops at "${p.steps.find((s) => !s.ok)?.name}"; ${r.refused.find((x) => x.startsWith('POST'))}`); await p.close(); await r.stop();
  r = await layer({ generated, echo: true, inputs: { ...recorded, amount: 999 } }); p = await pass(r.url, { ...inputs, amount: 999 });
  say(`  another amount, echoed: ${p.steps.filter((s) => s.ok).length}/${p.steps.length} ok, ${p.steps.find((s) => s.name === 'list after').note} (the real site: total 1349)`); await p.close(); await r.stop();
}
if (section(4, 'time: the same replays a day later, and with the recorded waits')) {
  if (!generated.length) generated = ['/api/invoices nonce'];
  for (const [name, at] of [['a day later', (r) => r.startedAt + 86_400_000], ['the clock set to the recording', (r) => r.startedAt]]) {
    const r = await layer({ generated }), p = await pass(r.url, inputs, { before: (_c, page) => page.clock.install({ time: at(r) }) });
    say(`  ${name}: ${p.steps.filter((s) => s.ok).length}/${p.steps.length} ok; fails: ${p.steps.filter((s) => !s.ok).map((s) => s.name).join(', ') || 'none'}`); await p.close(); await r.stop();
  }
  const total = (steps) => steps.reduce((a, s) => a + s.ms, 0);
  for (const delays of [false, true]) { const r = await layer({ generated, delays }), p = await pass(r.url, inputs); say(`  recorded waits ${delays ? 'kept' : 'dropped'}: ${total(p.steps)} ms (the real site: ${total(base.steps)} ms)`); await p.close(); await r.stop(); }
  const site = await startSite(), t = performance.now(), a = await apiPass(site.url, { ...task, code: site.sms }); say(`  the real site over the network API: ${Math.round(performance.now() - t)} ms, ${a.requests} requests (by the page: ${base.hits.length})`); await site.stop();
}
if (section(5, 'what a recording holds, and after the scrub')) {
  const secrets = { password: PASSWORD, code: base.code, cookie: base.sid, name: OWNER.name, taxId: OWNER.taxId, client: 'Client One' };
  const count = (text, v) => spellings(v).filter((s, i, a) => a.indexOf(s) === i).reduce((n, s) => n + text.split(s).length - 1, 0);
  const line = (name, text) => say(`  ${name.padEnd(31)} ${Object.entries(secrets).map(([k, v]) => `${k} ${count(text, v)}`).join('  ')}`);
  line('HAR, full', JSON.stringify(base.har));
  const minimal = await record('minimal', { mode: 'minimal' }); Object.assign(secrets, { code: minimal.code, cookie: minimal.sid });
  line('HAR, minimal', JSON.stringify(minimal.har)); Object.assign(secrets, { code: base.code, cookie: base.sid });
  const un = path.join(dir, 'trace'); fs.rmSync(un, { recursive: true, force: true }); fs.mkdirSync(un); execFileSync('unzip', ['-q', path.join(dir, 'base.trace.zip'), '-d', un]);
  const files = fs.readdirSync(un, { recursive: true }).map((f) => path.join(un, f)).filter((f) => fs.statSync(f).isFile());
  line('trace (text)', files.filter((f) => !/\.(jpe?g|png|webp)$/.test(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n'));
  say(`  trace: ${files.filter((f) => /\.(jpe?g|png|webp)$/.test(f)).length} screenshots, which no text search reads`);
  const { client, ...named } = secrets, { cookie, ...values } = named;
  for (const [name, texts] of [['named values', 'none'], ['and all JSON texts', 'all'], ['and the telling ones', 'telling']]) {
    const clean = scrub(base.har, values, 'a salt the owner keeps', texts); line(`scrubbed: ${name}`, JSON.stringify(clean.har));
    const test = Object.fromEntries(Object.entries(recorded).map(([k, v]) => [k, clean.input(v)]));
    const r = await startReplica(clean.har, { origin: base.origin, recorded: test, generated: ['/api/invoices nonce'] }), p = await pass(r.url, { ...test, code: () => test.code }), bad = p.steps.find((s) => !s.ok); await r.stop();
    const a = await startReplica(clean.har, { origin: base.origin, recorded: test, generated: ['/api/invoices nonce'] }), api = await apiPass(a.url, { ...test, code: () => test.code }).then(() => 'ok', (e) => e.message); await a.stop();
    say(`    replayed with the fake inputs: by the page ${p.steps.filter((s) => s.ok).length}/${p.steps.length}${bad ? ` ("${bad.name}": ${bad.error})` : ''}; over the network API: ${api}`); await p.close();
  }
}
if (section(6, 'the site changes: what the structure says, and which script still works')) {
  const whole = (x) => new Map([...x.pages, ...networkStructure(x.har, x.origin)]);
  for (const variant of ['base', 'renamed', 'moved', 'step']) {
    const full = await record(`v-${variant}`, { variant }), walk = await record(`w-${variant}`, { variant, readOnly: true }), before = await record('w-base0', { readOnly: true });
    const site = await startSite({ variant }), api = await apiPass(site.url, { ...task, code: site.sms }).then(() => 'works', (e) => `breaks: ${e.message}`); await site.stop();
    const bad = full.steps.find((s) => !s.ok), changes = compare(whole(base), whole(full)), seen = compare(whole(before), whole(walk));
    say(`  ${variant === 'base' ? 'unchanged, recorded again' : variant}: by the page ${bad ? `breaks at "${bad.name}"` : 'works'}; by the network API ${api}`);
    say(`    the whole pass finds ${changes.length} differences, a read-only walk ${seen.length}`); for (const c of changes) say(`      ${c}${seen.includes(c) ? '' : '   (not in the walk)'}`);
  }
}
if (section(7, 'can a test against a replica reach the real site by accident?')) {
  const site = await startSite(), away = site.url.replace('127.0.0.1', 'localhost');
  const c = await browser.newContext(), page = await c.newPage();
  await c.route('**/*', (r) => r.fulfill(r.request().url().endsWith('/start') ? { status: 303, headers: { location: '/login' }, body: '' } : { status: 200, body: 'replica' }));
  await page.goto(site.url + '/start').catch(() => {}); say(`  every request answered by context.route, one of them with a redirect: the live site got ${JSON.stringify(site.hits)}`); await c.close(); site.hits.length = 0;
  const r = await layer({ generated: ['/api/invoices nonce'] }), walled = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
  for (const [name, b] of [['plain browser', browser], ['browser that resolves only the replica', walled]]) {
    const x = await b.newContext(), p = await x.newPage(); await p.goto(r.url + '/login');
    await p.goto(away + '/login', { timeout: 4000 }).catch(() => {}); say(`  ${name}: a link to another host reached it ${site.hits.length} times`); site.hits.length = 0; await x.close();
  }
  await walled.close(); await r.stop(); await site.stop();
}
await browser.close();
