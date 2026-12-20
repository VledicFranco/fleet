// The same measurement on a public site made for test automation (S-16): `node docs/spikes/site-replica/public.mjs
// <folder> [record]`. `record` visits the site once, with the demo login its own page prints. The rest is
// offline: the replays run in a browser that resolves no name, because a replica rewrites only its own site's address.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { startReplica, scrub, spellings } from './replica.mjs';
import { networkStructure } from './structure.mjs';

const dir = path.resolve(process.argv[2] ?? 'tmp/site-replica'), file = path.join(dir, 'public.har'), origin = 'https://the-internet.herokuapp.com';
fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch(), walled = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });

async function pass(url, before, by = walled) {
  const context = await by.newContext(), page = await context.newPage(), out = []; let cred = [];
  await before?.(context);
  const opts = { timeout: 15000, waitUntil: 'domcontentloaded' };
  const step = async (name, fn) => { const t = performance.now(); let saw; try { saw = await fn(); } catch (e) { saw = `error: ${e.message.split('\n')[0].slice(0, 80)}`; } out.push({ name, saw, ms: Math.round(performance.now() - t) }); };
  const flash = async () => `${new URL(page.url()).pathname} "${((await page.locator('#flash').textContent({ timeout: 1500 }).catch(() => '')) ?? '').replace(/[^\w! ]/g, '').trim()}"`;
  const words = async () => { await page.goto(url + '/dynamic_content', opts); return (await page.locator('#content .row .large-10').allTextContents()).map((s) => s.trim()).join('|'); };
  await step('open the login', async () => { await page.goto(url + '/login', opts); cred = await page.locator('h4 em').allTextContents(); return new URL(page.url()).pathname; });
  await step('log in', async () => { await page.getByLabel('Username').fill(cred[0]); await page.getByLabel('Password').fill(cred[1]); await page.getByRole('button', { name: 'Login' }).click(); await page.waitForURL(/secure/, opts); return flash(); });
  await step('session cookie', async () => (await context.cookies()).map((c) => c.name).filter((n) => n.startsWith('rack')).join() || 'none');
  await step('open it again', async () => { await page.goto(url + '/secure', opts); return flash(); });
  await step('a list that changes', async () => { const a = await words(), b = await words(); return a === b ? 'the same twice' : 'different each time'; });
  await step('log out', async () => { await page.goto(url + '/secure', opts); await page.getByRole('link', { name: 'Logout' }).click(opts); await page.waitForURL(/login/, opts); return flash(); });
  await step('open it logged out', async () => { await page.goto(url + '/secure', opts); return flash(); });
  await context.close(); return { out, cred };
}
let real;
if (process.argv[3] === 'record') {
  real = await pass(origin, (c) => c.routeFromHAR(file, { update: true, updateMode: 'full', updateContent: 'embed' }), browser);
  fs.writeFileSync(path.join(dir, 'public.json'), JSON.stringify(real));
}
real ??= JSON.parse(fs.readFileSync(path.join(dir, 'public.json'), 'utf8'));
const har = JSON.parse(fs.readFileSync(file, 'utf8')), e = har.log.entries;
console.log(`${e.length} requests, ${e.filter((x) => !x.request.url.startsWith(origin)).length} to other hosts (${[...new Set(e.map((x) => new URL(x.request.url).host))].length} hosts), ${e.filter((x) => x.response.status > 0 && x.response.status < 300 && !x.response.content.text).length} answers with no body kept, ${networkStructure(har, origin).size} endpoints`);
const print = (name, r) => { console.log(`\n${name}`); r.out.forEach((s, n) => console.log(`  ${s.saw === real.out[n].saw ? 'same' : 'DIFF'} ${s.name.padEnd(20)} ${String(s.ms).padStart(5)} ms  ${s.saw}`)); };
print('the real site', real);
print('Playwright alone', await pass(origin, (c) => c.routeFromHAR(file, { notFound: 'abort' })));
const recorded = { user: real.cred[0], password: real.cred[1] };
for (const cookies of ['values', 'names']) {
  const r = await startReplica(har, { origin, recorded, cookies });
  print(`the thin layer, cookies checked by their ${cookies}`, await pass(r.url));
  console.log(`  refused ${r.refused.length}${r.refused.length ? `: ${[...new Set(r.refused)].slice(0, 4).join('; ')}` : ''}; answered from an earlier state ${r.guessed.length}`); await r.stop();
}
const n = (h) => spellings(recorded.password).filter((s, i, a) => a.indexOf(s) === i).reduce((k, s) => k + JSON.stringify(h).split(s).length - 1, 0);
console.log(`\nthe demo password in the recording: ${n(har)}; after the scrub: ${n(scrub(har, recorded, 'salt').har)}`);
await browser.close(); await walled.close();
