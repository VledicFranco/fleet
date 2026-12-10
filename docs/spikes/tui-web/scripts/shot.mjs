// usage: node shot.mjs <sessionId> <outName> [--webgl] [--fit WxH]
import { chromium } from 'playwright';
const [id, out, ...rest] = process.argv.slice(2);
const webgl = rest.includes('--webgl');
const fitIdx = rest.indexOf('--fit');
const vp = fitIdx >= 0 ? rest[fitIdx + 1].split('x').map(Number) : [1100, 700];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: vp[0], height: vp[1] }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const q = new URLSearchParams({ id }); if (webgl) q.set('webgl', '1'); if (fitIdx >= 0) q.set('fit', '1');
await page.goto(`http://127.0.0.1:5199/?${q}`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 10000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}.png` });
const browserScreen = await page.evaluate(() => window.__screen());
const serverScreen = await (await fetch(`http://127.0.0.1:5199/api/sessions/${id}/screen`)).text();
const norm = (s) => s.split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
const same = norm(browserScreen) === norm(serverScreen);
console.log(JSON.stringify({ id, out, same, errors, browserLines: browserScreen.split('\n').length }));
if (!same) {
  const a = norm(browserScreen).split('\n'), b = norm(serverScreen).split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) console.log(`L${i}\n  browser: ${a[i]}\n  server : ${b[i]}`);
}
await browser.close();
