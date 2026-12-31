// S-19 (#331): what a control shows while it is pressed, from the page's real style sheets, and what runs once for longer than
// 400 ms. By hand, from the root after `npm ci`: `node docs/spikes/touch-and-talk/press.mjs`. It ends with 1 if `.btn`, which has
// a rule for it, does not change: then the measurement is broken and not the page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from '@playwright/test';

const SRC = fileURLToPath(new URL('../../../packages/web/src/', import.meta.url));
const sheets = [...fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8').matchAll(/^@import "\.\/([^"]+)";/gm)].map((m) => ({ name: m[1], css: fs.readFileSync(path.join(SRC, m[1]), 'utf8') }));
const CONTROLS = {
  '.btn': '<button class="btn">Send</button>', '.btn-primary': '<button class="btn btn-primary">Send</button>', '.icon-btn': '<button class="icon-btn">x</button>',
  '.pill': '<button class="pill">Today</button>', '.link-btn': '<button class="link-btn">More</button>', '.choice': '<button class="choice">One</button>',
  'a link': '<a href="#there">Read it</a>', '.switch': '<input type="checkbox" class="switch">', 'a check box': '<input type="checkbox">',
};
// Without the doctype `:active` matches no button in quirks mode, and every row would read «nothing».
const html = (body) => `<!doctype html><title>press</title><style>${sheets.map((s) => s.css).join('\n')}</style><div style="padding:60px">${body}</div>`;
/** Which of the two a press changed: a change of size only is no change of fill (rule 2). */
const what = (was, is) => { const bare = (look) => look.replace(/matrix\([^)]*\)/g, 'none'); return bare(was) === bare(is) ? 'its size alone' : 'its fill'; };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

console.log('What runs once for longer than 400 ms:');
for (const { name, css } of sheets) css.split('\n').forEach((line, i) => {
  for (const [, kind, value] of line.matchAll(/\b(transition|animation): ?([^;}]+)/g)) for (const part of value.split(/,(?![^(]*\))/)) {
    const ms = Number(/(?:^|\s)(\d*\.?\d+)s\b/.exec(part)?.[1] ?? 0) * 1000;
    if (ms > 400 && !part.includes('infinite')) console.log(`  ${name}:${i + 1} ${kind} ${part.trim()}`);
  }
});

let broken = false;
for (const [engine, type] of Object.entries({ chromium, webkit })) for (const reducedMotion of ['no-preference', 'reduce']) {
  const browser = await type.launch();
  try {
    const page = await browser.newPage({ reducedMotion, viewport: { width: 400, height: 200 } });
    const out = {};
    for (const [name, body] of Object.entries(CONTROLS)) {
      await page.setContent(html(body));
      const at = page.locator('div > :first-child');
      await at.evaluate((el) => {
        const of = (part) => { const s = getComputedStyle(el, part); return `${s.backgroundColor} ${s.transform} ${s.filter}`; };
        const look = window.look = () => `${of(null)} ${of('::after')}`;
        el.addEventListener('pointerdown', () => { requestAnimationFrame(() => requestAnimationFrame(() => { window.second = look(); setTimeout(() => { window.held = look(); }, 500); })); });
      });
      await at.hover();
      await wait(350);
      const rest = await page.screenshot(), again = await page.screenshot(), before = await page.evaluate(() => window.look());
      await page.mouse.down();
      await wait(650);
      const held = await page.screenshot(), [second, last] = await page.evaluate(() => [window.second, window.held]);
      await page.mouse.up();
      out[name] = !rest.equals(again) ? 'never still' : rest.equals(held) ? 'nothing' : before === last ? 'changes, but not in fill, shape or filter' : second === last ? `changes ${what(before, last)}, done by the 2nd frame` : `changes ${what(before, last)}, not done by the 2nd frame`;
    }
    console.log(`\n${engine}, reduced motion ${reducedMotion}: held with the mouse, against hovered`);
    for (const [name, says] of Object.entries(out)) console.log(`  ${name.padEnd(13)} ${says}`);
    broken ||= out['.btn'] === 'nothing';
  } finally { await browser.close(); }
}

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } })).newPage();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 90, y }] });
  await page.setContent(html(`${CONTROLS['.btn']}<div style="height:3000px"></div>`));
  await page.evaluate(() => { window.told = []; for (const kind of ['pointerdown', 'pointerup', 'pointercancel']) addEventListener(kind, () => window.told.push([kind, Math.round(performance.now())])); });
  await touch('touchStart', 80);
  await wait(800);
  const active = await page.evaluate(() => document.querySelector('.btn').matches(':active'));
  await touch('touchEnd');
  const held = await page.evaluate(() => window.told.splice(0).map(([kind]) => kind));
  await touch('touchStart', 80);
  for (let y = 80; y > 0; y -= 8) { await touch('touchMove', y); await wait(16); }
  await touch('touchEnd');
  const [down, ...rest] = await page.evaluate(() => window.told);
  console.log(`\nchromium, an emulated finger: held for 800 ms ${active ? 'sets' : 'does not set'} :active; the page is told ${held.join(', ')}`);
  console.log(`  a scroll begun on the button: ${down[0]}, then ${rest.map(([kind, at]) => `${kind} ${at - down[1]} ms later`).join(', ')}`);
} finally { await browser.close(); }
if (broken) { console.error('.btn did not change: the measurement is broken'); process.exitCode = 1; }
