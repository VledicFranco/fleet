// The glass (UX.md, «Glass»): what floats over the page is glass and what is in it is not, its words read over the brightest
// thing Fleet draws, and who asks their device for less see-through gets solid ground.
import { test, expect, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, showTerminal } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  const { id } = await fleet.readyWorker('alpha', 'api');
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'create file glass.txt' });
  await fleet.waitFor((st) => st.sessions.some((s) => s.pendingPermission), 60_000, 'a permission for the tray');
});
test.afterAll(async () => { await fleet?.stop(); });

const BARS = ['.hud-status', 'nav.hud', '.hud-controls', '.chat-pane', '.tray'];
/** What each matching element does to what is behind it, one word per element. */
const behind = (page: Page, css: string) => page.locator(css).evaluateAll((els) => els.map((e) => (getComputedStyle(e).backdropFilter === 'none' ? 'solid' : 'glass')));

/** What of the words in `scope` has less than 4.5:1 against what is really behind each, over a canvas and a terminal as bright as Lysica's hair; and how many were read. */
async function faint(page: Page, scope: string): Promise<{ read: number; faint: string[] }> {
  const bright = await page.addStyleTag({ content: '.mission-canvas { background: #dfe6ff !important; } .mission-canvas > *, .toasts { visibility: hidden !important; } .term-pane, .term-pane * { background: #dfe6ff !important; }' });
  const words = await page.locator(scope).evaluateAll((roots) => roots.flatMap((root) => [...root.querySelectorAll('*')]).flatMap((e) => {
    const field = e.matches('textarea, input') && !(e as HTMLInputElement).value;
    const text = field ? (e as HTMLInputElement).placeholder : [...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent!.trim()).join(' ').trim();
    const range = document.createRange();
    range.selectNodeContents(e);
    const { x, y, width, height } = (field ? e : range).getBoundingClientRect();
    if (!text || width < 4 || height < 4 || x < 0 || y < 0 || x + width > innerWidth || y + height > innerHeight || e.closest('.sr, option, :disabled')) return [];
    // Scrolled out of its list, it is not seen.
    const seen = document.elementFromPoint(x + width / 2, y + height / 2);
    return seen && (e.contains(seen) || seen.contains(e)) ? [{ text, x, y, width, height, colour: getComputedStyle(e, field ? '::placeholder' : null).color.match(/[\d.]+/g)!.map(Number) }] : [];
  }));
  const bare = await page.addStyleTag({ content: '*, ::placeholder { color: transparent !important; transition: none !important; } svg { visibility: hidden !important; }' });
  const shot = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  for (const tag of [bare, bright]) await tag.evaluate((t) => (t as unknown as HTMLElement).remove());
  const bad = await page.evaluate(async ({ shot, words }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${shot}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
    c.drawImage(img, 0, 0);
    const lum = (rgb: number[]) => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => sum + k * (rgb[i] / 255 <= 0.04045 ? rgb[i] / 255 / 12.92 : ((rgb[i] / 255 + 0.055) / 1.055) ** 2.4), 0);
    return words.flatMap((w) => {
      const px = c.getImageData(w.x, w.y, w.width, w.height).data;
      const grounds: number[] = [];
      for (let i = 0; i < px.length; i += 12) grounds.push(lum([px[i], px[i + 1], px[i + 2]]));
      const [ground, ink] = [grounds.sort((a, b) => a - b)[grounds.length >> 1], lum(w.colour)];
      const ratio = (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
      return ratio < 4.5 ? [`${w.text.slice(0, 40)}: ${ratio.toFixed(2)}`] : [];
    });
  }, { shot, words });
  return { read: words.length, faint: bad };
}

test('what floats over the canvas is glass, the canvas and what is in a panel are not, and every word on it can be read', async ({ page }) => {
  await login(page, fleet);
  await expect(page.locator('.tray .decision')).toBeVisible();
  for (const css of BARS) expect(await behind(page, css), css).toEqual(['glass']);
  // A plugin's card says where it is from; there is no plugin here, so its label is lent.
  await page.locator('.decision-body').first().evaluate((e) => e.insertAdjacentHTML('beforeend', '<span class="pi-from">GitHub</span>'));
  const over = await faint(page, `${BARS.join(', ')}, .hud-note`);
  expect(over.faint, 'words over the canvas').toEqual([]);
  expect(over.read).toBeGreaterThan(4);
  expect(new Set(await behind(page, '.zone, .mc, .decision')), 'content').toEqual(new Set(['solid']));
  // The rim bends what is behind it, drawn once for each small bar: the state, the pages and the camera. The conversation is no bar.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('filter[id^="lens-"]')].length)).toBe(3);

  await openPanel(page, 'accounts');
  expect(await behind(page, '.panel-over')).toEqual(['glass']);
  // The same space on both sides, the scroll bar's place counted in, and the title over what it is the title of.
  const [left, right, title] = await page.locator('.panel-body').evaluate((body) => {
    const [panel, row, h1] = [body.closest('.panel-over')!, body.querySelector('.card, .account, .add-row')!, document.querySelector('.panel-bar h1')!].map((e) => e.getBoundingClientRect());
    return [row.left - panel.left, panel.right - row.right, h1.left - row.left].map(Math.round);
  });
  expect(right, 'the space at the right of a panel').toBe(left);
  expect(title, 'the title begins where the rows do').toBe(0);
  const inside = await faint(page, '.panel-over');
  expect(inside.faint, 'words in a panel').toEqual([]);
  expect(inside.read).toBeGreaterThan(4);
  // What is chosen stays readable under the pointer, and its colour, as the main button's, begins at its outer edge.
  await openPanel(page, 'audit');
  const chosen = page.locator('.panel-over .pill.on');
  await chosen.hover();
  await expect.poll(() => chosen.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('gradient');
  expect((await faint(page, '.panel-over .pills')).faint, 'the chosen one under the pointer').toEqual([]);
  expect(await page.locator('.panel-over .pill.on, nav .btn-primary').evaluateAll((all) => all.map((e) => getComputedStyle(e).backgroundOrigin))).not.toContain('padding-box');
  expect(await behind(page, '.panel-over .card, .panel-over .btn, .panel-over .hud-note')).not.toContain('glass');
  await page.screenshot({ path: test.info().outputPath('glass-panel.png'), animations: 'disabled' });
});

test('with less transparency or more contrast asked for, nothing is see-through, and quiet words are lighter with more contrast', async ({ page }) => {
  await login(page, fleet);
  await expect(page.locator('.tray .decision')).toBeVisible();
  const solid = async (why: string, all = BARS) => {
    for (const css of all) {
      expect(await behind(page, css), `${css}, ${why}`).toEqual(['solid']);
      expect(await page.locator(css).evaluate((e) => getComputedStyle(e).backgroundColor), `${css}, ${why}`).toMatch(/^rgb\(/);
    }
  };
  const device = await page.context().newCDPSession(page);
  await device.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await solid('less transparency');
  await device.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }] });
  await solid('more contrast');
  for (const css of BARS) expect(await page.locator(css).evaluate((e) => getComputedStyle(e).getPropertyValue('--muted').trim()), css).toBe('#d3d8e6');
  // The outlines come back, on what needs the owner first.
  const line = (css: string) => page.locator(css).first().evaluate((e) => Number((getComputedStyle(e).borderTopColor.match(/[\d.]+/g) ?? [])[3] ?? 1));
  for (const css of ['.decision', '.zone-tone-needs-you', '.mc']) expect(await line(css), `the edge of ${css}`).toBeGreaterThanOrEqual(0.5);
  // A narrow session's prompt box, which its terminal scrolls under, is glass of its own.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${fleet.url}/#/session/${(await fleet.session('api')).id}`);
  await showTerminal(page);
  const box = ['.panel-over', '.session-foot'];
  await expect(page.locator(box[1])).toBeVisible();
  await solid('more contrast', box);
  await device.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await solid('less transparency', box);
  await device.send('Emulation.setEmulatedMedia', { features: [] });
  expect(await behind(page, box[1])).toEqual(['glass']);
  // Low enough for the terminal to run on under the box, and under what it says of the permission that waits.
  await expect(page.getByTestId('composer-waits')).toBeVisible();
  await page.setViewportSize({ width: 900, height: 560 });
  const under = await page.evaluate(() => document.querySelector('.term-pane')!.getBoundingClientRect().bottom - document.querySelector('[data-testid="composer-waits"]')!.getBoundingClientRect().top);
  expect(under, 'the terminal runs on under what is said below the box').toBeGreaterThan(8);
  const prompt = await faint(page, '.session-foot');
  expect(prompt.faint, 'words in the prompt box').toEqual([]);
  expect(prompt.read, 'the placeholder and the message').toBeGreaterThan(1);
});

test('on a phone what the keys and the prompt box cover is blurred: the terminal that scrolls under them leaves no edge to read their words over', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${(await fleet.session('api')).id}`);
  await showTerminal(page);
  const box = page.locator('.session-foot'), term = page.getByTestId('terminal-frame');
  await expect(box).toBeVisible();
  // White blocks as wide as a key in the terminal, and nothing of the foot's own: what is left of an edge is what comes through.
  await page.addStyleTag({ content: '[data-testid="terminal-frame"] { background: repeating-linear-gradient(90deg, #fff 0 44px, #000 44px 48px) !important; } [data-testid="terminal-frame"] > *, .session-foot > * { visibility: hidden !important; }' });
  await page.locator('.panel-body').evaluate((e) => {
    const middle = (css: string) => { const r = e.querySelector(css)!.getBoundingClientRect(); return r.top + r.height / 2; };
    for (let i = 0; i < 2; i++) e.scrollTop += middle('[data-testid="terminal-frame"]') - middle('.session-foot'); // the first one brings the foot to its place
  });
  const t = (await term.boundingBox())!, b = (await box.boundingBox())!, clip = { x: b.x + 20, y: b.y + b.height / 2 - 6, width: b.width - 40, height: 12 };
  expect(t.y < clip.y && t.y + t.height > clip.y + clip.height, 'the terminal lies under the middle of the box').toBe(true);
  const edge = await page.evaluate(async (shot) => {
    const img = new Image();
    img.src = `data:image/png;base64,${shot}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
    c.drawImage(img, 0, 0);
    const px = c.getImageData(0, Math.floor(img.height / 2), img.width, 1).data;
    let most = 0;
    for (let i = 4; i < px.length; i += 4) most = Math.max(most, Math.abs(px[i] - px[i - 4]));
    return most;
  }, (await page.screenshot({ clip, animations: 'disabled' })).toString('base64'));
  expect(edge, 'the sharpest edge in the box, of 255').toBeLessThan(5);
  await ctx.close();
});

test('a session\'s page fades under its bar at every width, in the colour of its panel; and who asked for less motion gets no transition at all, which would leave Safari a stale colour', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page, fleet);
  await expect(page.locator('.mc b').first()).toBeAttached();
  // Not one of a moment either: with that a name on the canvas is drawn in the colour of before, black on the night.
  expect(await page.evaluate(() => [...new Set([...document.querySelectorAll('*')].map((e) => { const s = getComputedStyle(e); return `${s.transitionProperty} ${s.transitionDuration}`; }))])).toEqual(['none 0s']);
  await page.goto(`${fleet.url}/#/session/${(await fleet.session('api')).id}`);
  await expect(page.locator('.session-foot')).toBeVisible();
  for (const [width, height] of [[390, 844], [768, 700], [820, 1180], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    const fade = await page.locator('.panel-bar').evaluate((bar) => {
      const f = getComputedStyle(bar, '::after'), at = bar.getBoundingClientRect(), panel = bar.parentElement!;
      return { high: f.height, from: f.backgroundImage.match(/\d+, \d+, \d+/)?.[0], ground: getComputedStyle(panel).backgroundColor.match(/\d+, \d+, \d+/)?.[0], top: f.top === `${Math.round(at.height)}px` || Math.abs(parseFloat(f.top) - at.height) < 2 };
    });
    expect(fade, `at ${width} px`).toEqual({ high: '10px', from: fade.ground, ground: fade.ground, top: true });
  }
});

test('on a phone the open menu lies over the notes beside it, and a panel is solid', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.getByTestId('nav-menu').tap();
  // A note as wide as the real one, whose place under the bar the menu opens over.
  const onTop = await page.evaluate(() => {
    const notes = document.querySelector('.hud-notes')!;
    notes.innerHTML = '<span class="hud-note" style="width:300px">a note</span>';
    const menu = document.querySelector('.menu-items')!.getBoundingClientRect(), note = notes.firstElementChild!.getBoundingClientRect();
    return { meet: note.right > menu.left && note.bottom > menu.top, menu: !!document.elementFromPoint(menu.left + 20, note.top + note.height / 2)?.closest('.menu-items') };
  });
  expect(onTop).toEqual({ meet: true, menu: true });
  await page.getByTestId('nav-accounts').tap();
  await expect(page.getByTestId('panel')).toBeVisible();
  expect(await behind(page, '.panel-over')).toEqual(['solid']);
  await ctx.close();
});
