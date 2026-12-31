// S-19 (#331): what a control shows while it is pressed, from the page's real style sheets; what a style sheet runs once for
// longer than 400 ms; and how long the browser takes for a smooth scroll. What is drawn on a canvas it cannot see. By hand, from
// the root after `npm ci`: `node docs/spikes/touch-and-talk/press.mjs` (half a minute). It ends with 1 if `.btn`, which has a rule
// for it, does not change: then the measurement is broken and not the page.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from '@playwright/test';

const SRC = fileURLToPath(new URL('../../../packages/web/src/', import.meta.url));
const { resolve } = createRequire(path.join(SRC, 'styles.css'));
/** Every sheet of the page in its order, the libraries' too. */
const sheets = [...fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8').matchAll(/^@import "([^"]+)";/gm)].map(([, at]) => ({ name: at.replace('./', ''), css: fs.readFileSync(resolve(at), 'utf8') }));
const CONTROLS = {
  '.btn': '<button class="btn">Send</button>', '.btn-primary': '<button class="btn btn-primary">Send</button>', '.icon-btn': '<button class="icon-btn">x</button>',
  '.pill': '<button class="pill">Today</button>', '.link-btn': '<button class="link-btn">More</button>', '.choice': '<button class="choice">One</button>',
  'a link': '<a href="#there">Read it</a>', '.switch': '<input type="checkbox" class="switch">', 'a check box': '<input type="checkbox">',
};
const html = (body) => `<!doctype html><title>press</title><style>${sheets.map((s) => s.css).join('\n')}</style><div style="padding:60px">${body}</div>`;
/** Which of the two a press changed: a change of size only is no change of fill (rule 2). */
const what = (was, is) => { const bare = (look) => look.replace(/matrix\([^)]*\)/g, 'none'); return bare(was) === bare(is) ? 'its size alone' : 'its fill'; };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** How long one part of a `transition` or an `animation` runs: its first time as often as it says, after its second. */
const runs = (part) => {
  const bare = part.replace(/\([^)]*\)/g, ''), [lasts = 0, waits = 0] = [...bare.matchAll(/(?:^|\s)(\d*\.?\d+)(m?s)\b/g)].map(([, n, unit]) => n * (unit === 's' ? 1000 : 1));
  return Math.round(waits + lasts * (/\s(\d+)(?=\s|$)/.exec(bare)?.[1] ?? 1));
};

console.log('What a style sheet runs once for longer than 400 ms:');
for (const { name, css } of sheets) css.split('\n').forEach((line, i) => {
  for (const [, kind, value] of line.matchAll(/\b(transition|animation): ?([^;}]+)/g)) for (const part of value.split(/,(?![^(]*\))/)) {
    if (runs(part) > 400 && !part.includes('infinite')) console.log(`  ${name}:${i + 1} ${runs(part)} ms: ${kind} ${part.trim()}`);
  }
});

console.log('\nHow long a smooth scroll takes, whose length the browser chooses:');
for (const [engine, type, density] of [['chromium', chromium, 1], ['chromium', chromium, 3], ['webkit', webkit, 1]]) {
  // The flag and not `deviceScaleFactor`: with that one Chromium still counts as if the screen had one dot to a px.
  const browser = await type.launch({ args: density > 1 ? [`--force-device-scale-factor=${density}`] : [] });
  try {
    const page = await browser.newPage({ viewport: null });
    await page.setContent('<!doctype html><title>glide</title><div id="box" style="height:300px;overflow:auto"><div style="height:9000px"></div></div>');
    const took = [];
    const glide = (px) => page.evaluate((top) => new Promise((done) => {
      const box = document.getElementById('box'), drawn = (then) => requestAnimationFrame(() => requestAnimationFrame(then));
      box.scrollTo({ top: 0, behavior: 'instant' });
      drawn(() => {
        const from = performance.now();
        box.scrollTo({ top, behavior: 'smooth' });
        const look = () => (Math.abs(box.scrollTop - top) < 1 || performance.now() - from > 5000 ? done(Math.round(performance.now() - from)) : requestAnimationFrame(look));
        requestAnimationFrame(look);
      });
    }), px);
    await glide(50); // the first one of a new page is slower
    for (const px of [Math.floor(500 / density), 600, 3000]) took.push(`${px} px in ${await glide(px)} ms`);
    console.log(`  ${engine}, ${await page.evaluate(() => devicePixelRatio)} of the screen's dots to a px: ${took.join(', ')}`);
  } finally { await browser.close(); }
}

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
  await page.evaluate(() => {
    const marked = () => { window.marked ||= document.querySelector('.btn').matches(':active'); requestAnimationFrame(marked); };
    marked();
    window.told = []; for (const kind of ['pointerdown', 'pointerup', 'pointercancel']) addEventListener(kind, () => window.told.push([kind, Math.round(performance.now())]));
  });
  await touch('touchStart', 80);
  await wait(800);
  const active = await page.evaluate(() => window.marked);
  await touch('touchEnd');
  await wait(300);
  const after = await page.evaluate(() => window.marked);
  const held = await page.evaluate(() => window.told.splice(0).map(([kind]) => kind));
  await touch('touchStart', 80);
  for (let y = 80; y > 0; y -= 8) { await touch('touchMove', y); await wait(16); }
  await touch('touchEnd');
  const [down, ...rest] = await page.evaluate(() => window.told);
  console.log(`\nchromium, an emulated finger: held for 800 ms ${active ? 'sets' : 'does not set'} :active, ${after ? 'lifted it does' : 'nor lifted'}; the page is told ${held.join(', ')}`);
  console.log(`  a scroll begun on the button: ${down[0]}, then ${rest.map(([kind, at]) => `${kind} ${at - down[1]} ms later`).join(', ')}`);
} finally { await browser.close(); }
if (broken) { console.error('.btn did not change: the measurement is broken'); process.exitCode = 1; }
