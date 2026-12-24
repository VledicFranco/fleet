// What the owner writes is never a shortcut, wherever the focus went unseen (kit/keys.ts): to Lysica on her page, on the canvas and at a
// session, in her studio, and while nothing takes it. Space still opens the microphone and Esc still leads out, after a click on Send too.
import { test, expect, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { FakeGemini, FAKE_GEMINI_KEY, FAKE_TRANSCRIPT } from '../src/fake-gemini.ts';
import { login } from '../src/ui.ts';

// It holds a request back, which a page the service worker has taken could slip past.
test.use({
  serviceWorkers: 'block', viewport: { width: 1280, height: 800 }, permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
let fleet: Fleet, gem: FakeGemini, her: string;
test.beforeAll(async () => {
  gem = await FakeGemini.start();
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { GEMINI_API_KEY: FAKE_GEMINI_KEY, FLEET_GEMINI_BASE_URL: `${gem.url}/v1beta` } });
  await fleet.loggedInAccount('alpha', 'main');
  her = (await fleet.readyLysica()).id;
});
test.afterAll(async () => { await fleet?.stop(); await gem?.close(); });

/** Its letters are keys of the page: N opens «New session», E and C a page each, a dot moves the canvas. */
const words = 'no, ence. la 0 + y';
const settled = (state = 'idle') => fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === state), 20_000, `Lysica ${state}`);
const line = (page: Page) => page.getByTestId('lys-input');
const send = async (page: Page, text: string) => { await line(page).fill(text); await page.getByTestId('lys-send').click(); await expect(line(page)).toHaveValue(''); };
const hers = async (page: Page) => { await page.goto(`${fleet.url}/#/lysica`); await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded'); };
const stays = async (page: Page, at: string) => { await expect(page.locator('.modal')).toHaveCount(0); expect(new URL(page.url()).hash || '#/').toBe(at); };

test('on her page every word goes into the line to her wherever the focus was, and behind what stands there already', async ({ page }) => {
  await login(page, fleet);
  await hers(page);
  await expect(line(page), 'Space is held to talk to her: her page does not open in the line').not.toBeFocused();
  await page.keyboard.type(words);
  await expect(line(page), 'as the page opens').toHaveValue(words);
  await page.getByTestId('lys-send').click();
  await expect(line(page)).toHaveValue('');
  await page.keyboard.type(words);
  await expect(line(page), 'after a click on Send').toHaveValue(words);
  await page.getByTestId('lys-thread').click({ position: { x: 12, y: 40 } });
  await expect(line(page)).not.toBeFocused();
  await page.keyboard.type(words);
  await expect(line(page), 'after a click in the conversation').toHaveValue(words + words);
  await stays(page, '#/lysica');
  // Half written on the canvas, and gone on with on her page, and once more as the page is loaded again.
  await page.goto(`${fleet.url}/#/`);
  await line(page).fill('hello ');
  await page.getByTestId('lys-dock-open').click();
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
  await page.keyboard.type('you');
  await expect(line(page)).toHaveValue('hello you');
  await page.reload();
  await expect(line(page)).toHaveValue('hello you');
  await page.keyboard.press('/');
  await page.keyboard.type(' there');
  await expect(line(page)).toHaveValue('hello you there');
  await line(page).fill('');
  // A key still held down from the canvas, whose shortcut opened the page, is no word.
  await page.goto(`${fleet.url}/#/`);
  await page.getByTestId('lys-dock').waitFor();
  await page.keyboard.down('y');
  await expect(line(page)).toBeVisible();
  for (let i = 0; i < 4; i++) await page.keyboard.down('y');
  await page.keyboard.up('y');
  await expect(line(page)).toHaveValue('');
});

test('where nothing takes a word it is no shortcut either: her stickers, her studio while it paints, and while she sleeps', async ({ page }) => {
  await login(page, fleet);
  await hers(page);
  await page.getByTestId('lys-tab-stickers').click();
  await page.keyboard.type(words);
  await stays(page, '#/lysica');
  await page.getByTestId('lys-tab-studio').click();
  let paint = () => undefined as void;
  const painted = new Promise<void>((r) => { paint = r; });
  await page.route('**/api/lysica/images', async (route) => { if (route.request().method() === 'POST') await painted; await route.continue(); });
  await page.getByTestId('lys-paint-input').fill('a moon');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('lys-paint-input')).toBeDisabled();
  await page.keyboard.type(words);
  await stays(page, '#/lysica');
  paint();
  await expect(page.getByTestId('lys-paint-input')).toBeEnabled();
  await page.keyboard.type(words);
  await expect(page.getByTestId('lys-paint-input'), 'and goes on there').toHaveValue(words);
  await stays(page, '#/lysica');
});

test('on the canvas and at a session, who has just sent something writes on there; a press elsewhere, or Esc, and a letter is a shortcut again', async ({ page }) => {
  await login(page, fleet);
  await settled();
  await send(page, 'and from here');
  await page.keyboard.type(words);
  await expect(line(page)).toHaveValue(words);
  await stays(page, '#/');
  await line(page).fill('');
  await settled();
  await send(page, 'sleep 60000');
  await page.getByTestId('lys-stop').click();
  await page.keyboard.type(words);
  await expect(line(page), 'after a click on Stop').toHaveValue(words);
  await stays(page, '#/');
  await line(page).fill('');
  await settled();
  await send(page, 'once more');
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toContainText('where they are words to her');
  await page.keyboard.press('Escape');
  await settled();
  await send(page, 'and again');
  await page.mouse.click(20, 400);
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
  await page.keyboard.press('Escape');
  await settled();
  await page.goto(`${fleet.url}/#/session/${her}`);
  const box = page.getByTestId('composer');
  await box.fill('and at her session');
  await page.getByTestId('composer-send').click();
  await expect(box).toHaveValue('');
  await page.keyboard.type(words);
  await expect(box).toHaveValue(words);
  await stays(page, `#/session/${her}`);
  await box.fill('');
});

test('after a click on Send, Space held opens the microphone and Esc leads out without stopping her', async ({ page }) => {
  await login(page, fleet);
  await settled();
  await hers(page);
  const mic = page.getByTestId('lys-mic'), on = 'Stop and send';
  /** So often she answered what was said: the microphone is shut, and what it heard was sent. */
  const heard = async (times: number) => { await expect(page.getByTestId('lys-her').filter({ hasText: `Echo: ${FAKE_TRANSCRIPT}` })).toHaveCount(times, { timeout: 15_000 }); await settled(); };
  await send(page, 'hello');
  await settled();
  await page.keyboard.down('Space');
  await expect(mic, 'after a click on Send').toHaveAttribute('aria-label', on);
  await page.keyboard.press('x');
  await expect(line(page), 'a letter brushed beside the Space that is held').toHaveValue('');
  await page.waitForTimeout(800); // words, and no tap
  await page.keyboard.up('Space');
  await heard(1);
  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', on);
  await page.waitForTimeout(800);
  await page.getByTestId('lys-send').click();
  await heard(2);
  await page.keyboard.down('Space');
  await expect(mic, 'after what was said was ended with Send').toHaveAttribute('aria-label', on);
  await page.waitForTimeout(800);
  await page.keyboard.up('Space');
  await heard(3);
  // Esc: out of the page after a click, and out of the line the page itself went to. Only who went there themselves stops her with it.
  let stopped = 0;
  page.on('request', (r) => { if (/\/interrupt$/.test(r.url())) stopped++; });
  await send(page, 'sleep 60000');
  await settled('busy');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('panel')).toHaveCount(0);
  await hers(page);
  await page.keyboard.press('f');
  await expect(line(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(line(page)).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('panel')).toHaveCount(0);
  expect(stopped, 'she works on').toBe(0);
  await page.keyboard.press('/');
  await page.keyboard.press('Escape');
  await expect.poll(() => stopped).toBe(1);
  await settled();
});
