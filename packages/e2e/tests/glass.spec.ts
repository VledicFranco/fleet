// The glass (UX.md, «Glass»): what floats over the page is glass and what is in it is not, its words read over the brightest
// thing Fleet draws, and who asks their device for less see-through gets solid ground.
import { test, expect, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  const { id } = await fleet.readyWorker('alpha', 'api');
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'create file glass.txt' });
  await fleet.waitFor((st) => st.sessions.some((s) => s.pendingPermission), 20_000, 'a permission for the tray');
});
test.afterAll(async () => { await fleet?.stop(); });

const BARS = ['.hud-status', 'nav.hud', '.hud-controls', '.lys-dock-row', '.tray'];
/** What each matching element does to what is behind it, one word per element. */
const behind = (page: Page, css: string) => page.locator(css).evaluateAll((els) => els.map((e) => (getComputedStyle(e).backdropFilter === 'none' ? 'solid' : 'glass')));

/** The contrast of an element's quiet words against its own glass, over a canvas as bright as Lysica's hair. */
async function contrast(page: Page, css: string): Promise<number> {
  const bright = await page.addStyleTag({ content: `.mission-canvas { background: #dfe6ff !important; } .mission-canvas > *, .toasts, ${css} > * { visibility: hidden !important; }` });
  const b = (await page.locator(css).first().boundingBox())!;
  const shot = await page.screenshot({ clip: { x: b.x + 16, y: b.y + 8, width: b.width - 32, height: b.height - 16 }, animations: 'disabled' });
  const ratio = await page.locator(css).first().evaluate(async (el, png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
    c.drawImage(img, 0, 0);
    const lum = (rgb: number[]) => rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const px = c.getImageData(0, 0, img.width, img.height).data;
    const grounds: number[] = [];
    for (let i = 0; i < px.length; i += 4 * 7) grounds.push(lum([px[i], px[i + 1], px[i + 2]]));
    const ground = grounds.sort((x, y) => x - y)[Math.floor(grounds.length * 0.95)];
    const quiet = getComputedStyle(el).getPropertyValue('--muted').trim();
    return (lum([1, 3, 5].map((i) => parseInt(quiet.slice(i, i + 2), 16))) + 0.05) / (ground + 0.05);
  }, shot.toString('base64'));
  await bright.evaluate((s) => (s as unknown as HTMLElement).remove());
  return ratio;
}

test('what floats over the canvas is glass, the canvas and what is in a panel are not, and every word on it can be read', async ({ page }) => {
  await login(page, fleet);
  await expect(page.locator('.tray .decision')).toBeVisible();
  for (const css of BARS) {
    expect(await behind(page, css), css).toEqual(['glass']);
    expect(await contrast(page, css), `${css}: its quiet words over something bright`).toBeGreaterThanOrEqual(4.5);
  }
  expect(new Set(await behind(page, '.zone, .mc, .decision')), 'content').toEqual(new Set(['solid']));
  // The rim bends what is behind it, drawn once for each small bar.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('filter[id^="lens-"]')].length)).toBe(4);

  await openPanel(page, 'accounts');
  expect(await behind(page, '.panel-over')).toEqual(['glass']);
  expect(await contrast(page, '.panel-over'), 'a panel').toBeGreaterThanOrEqual(4.5);
  expect(await behind(page, '.panel-over .card, .panel-over .btn, .panel-over .hud-note')).not.toContain('glass');
  await page.screenshot({ path: test.info().outputPath('glass-panel.png'), animations: 'disabled' });
});

test('with less transparency or more contrast asked for, nothing is see-through', async ({ page }) => {
  await login(page, fleet);
  await expect(page.locator('.tray .decision')).toBeVisible();
  const solid = async (why: string) => {
    for (const css of BARS) {
      expect(await behind(page, css), `${css}, ${why}`).toEqual(['solid']);
      expect(await page.locator(css).evaluate((e) => getComputedStyle(e).backgroundColor), `${css}, ${why}`).toMatch(/^rgb\(/);
    }
  };
  const device = await page.context().newCDPSession(page);
  await device.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await solid('less transparency');
  await device.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }] });
  await solid('more contrast');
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
