// What the owner writes or says goes to Lysica only as the owner sends it: not by an Enter that is the keyboard's own, nor by a microphone that shuts by itself.
// Where a key is a word and where a shortcut: keys.spec.ts.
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

const settled = (state = 'idle') => fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === state), 60_000, `Lysica ${state}`);
const line = (page: Page) => page.getByTestId('lys-input');
const hers = async (page: Page) => { await page.goto(`${fleet.url}/#/lysica`); await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded'); };
/** What the page hands over for her from now on. */
const goes = (page: Page): string[] => { const all: string[] = []; page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/prompt')) all.push((r.postDataJSON() as { words: string }).words); }); return all; };

test('an Enter that takes the word the keyboard offers sends nothing, nor does one held down: only the owner\'s own does, and then all of it goes', async ({ page }) => {
  await settled();
  await login(page, fleet);
  const sent = goes(page), keyboard = await page.context().newCDPSession(page);
  const enter = (windowsVirtualKeyCode: number) => keyboard.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode });
  const long = `${Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ')}. We need to `;
  await line(page).click();
  await page.keyboard.type(long);
  await keyboard.send('Input.imeSetComposition', { text: 'acc', selectionStart: 3, selectionEnd: 3 });
  for (const code of [229, 13]) await enter(code);
  await expect(line(page)).toHaveValue(`${long}acc`);
  await keyboard.send('Input.insertText', { text: 'accept it' });
  // Safari tells of that Enter once the word is in, and says whose it was by 229 alone.
  await line(page).evaluate((e) => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, bubbles: true, cancelable: true })));
  await expect(line(page)).toHaveValue(`${long}accept it`);
  expect(sent).toEqual([]);
  // Refused at once, the words are back while the key is still down.
  await page.route('**/prompt', (route) => route.fulfill({ status: 409, json: { error: 'she asks something', mark: (route.request().postDataJSON() as { mark: string }).mark } }));
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('lys-back')).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(line(page)).toHaveValue(`${long}accept it`);
  expect(sent).toHaveLength(1);
  await page.unroute('**/prompt');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue('');
  await expect.poll(() => sent).toEqual([`${long}accept it`, `${long}accept it`]);
  await settled();
});

test('the microphone shuts by itself after 90 seconds and sends nothing: what it heard waits in the line, and goes with the rest once the owner ends that', async ({ page }) => {
  await settled();
  await page.clock.install();
  await login(page, fleet);
  const sent = goes(page), mic = page.getByTestId('lys-mic');
  await line(page).fill('We need to');
  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', 'Stop and send');
  await page.waitForTimeout(1000); // the browser's own recorder, which the page's clock does not move, hears something
  await page.clock.runFor(91_000);
  await expect(line(page)).toHaveValue(`We need to ${FAKE_TRANSCRIPT}`);
  await expect(page.getByTestId('lys-back')).toHaveText('The microphone shuts after 90 seconds, and nothing was sent. Say or write the rest, then send it.');
  expect(sent).toEqual([]);
  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', 'Stop and send');
  await page.waitForTimeout(1000);
  await mic.click();
  await expect.poll(() => sent).toEqual([`We need to ${FAKE_TRANSCRIPT} ${FAKE_TRANSCRIPT}`]);
  await expect(line(page)).toHaveValue('');
  await settled();
});

test('the microphone shuts by itself while she asks something and her line takes nothing: what it heard waits in that line, in sight and with why, nothing was sent, and the line that takes words again has it', async ({ page }) => {
  await settled();
  await page.clock.install();
  await login(page, fleet);
  const sent = goes(page), mic = page.getByTestId('lys-mic');
  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', 'Stop and send');
  await page.waitForTimeout(1000);
  await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text: 'create file heard.txt' });
  await settled('awaiting-permission');
  await page.clock.runFor(91_000);
  // The line is there, in her conversation, and says it: no toast does (that one is for a Lysica who is away, lysica/composer.test.ts).
  await expect(line(page)).toHaveValue(FAKE_TRANSCRIPT);
  await expect(line(page)).toBeDisabled();
  await expect(page.getByTestId('lys-back')).toHaveText('The microphone shuts after 90 seconds, and nothing was sent. Say or write the rest, then send it.');
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await fleet.ok('POST', `/api/sessions/${her}/answer`, { choice: 1 });
  await expect(line(page)).toBeEnabled();
  await expect(line(page)).toHaveValue(FAKE_TRANSCRIPT);
  expect(sent).toEqual([]);
  await line(page).fill('');
  await settled();
});

test('Space held to talk and let go of where the page does not hear it, or a microphone that is unplugged: it shuts and nothing is sent, and the next space in a field is a space', async ({ page }) => {
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (o) => { const stream = await open(o); Object.assign(window, { __stream: stream }); return stream; };
  });
  await settled();
  await login(page, fleet);
  const sent = goes(page), mic = page.getByTestId('lys-mic'), half = 'We need to acc', heard = `${half} ${FAKE_TRANSCRIPT}`, keyboard = await page.context().newCDPSession(page);
  /** Half a line is written, and Space goes down on the canvas. That it is let go of, the page is never told. */
  const holds = async () => {
    await line(page).fill(half);
    await page.mouse.click(20, 400);
    await keyboard.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await expect(mic).toHaveAttribute('aria-label', 'Stop and send');
    await page.waitForTimeout(1000);
  };
  const waits = async (why: RegExp) => {
    await expect(line(page)).toHaveValue(heard);
    await expect(page.getByTestId('lys-back')).toHaveText(why);
    await expect(mic).toHaveAttribute('aria-label', 'Talk to Lysica');
    await expect(page.getByTestId('toast'), 'the line is there and says it').toHaveCount(0);
  };
  await holds();
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); }); // as another window takes the keyboard
  await waits(/^The microphone shut, as this page no longer heard whether Space was held, and nothing was sent\./);
  await holds();
  await page.keyboard.press('Control+k');
  const prompt = page.getByRole('dialog', { name: 'New session' }).locator('textarea').first();
  await prompt.click();
  await page.keyboard.type('fix the build');
  await expect(prompt).toHaveValue('fix the build');
  await waits(/Space was held, and nothing was sent\./);
  await page.keyboard.press('Escape');
  await holds();
  await page.evaluate(() => { for (const t of (window as unknown as { __stream: MediaStream }).__stream.getTracks()) t.stop(); });
  await waits(/^The browser shut the microphone, and nothing was sent\./);
  expect(sent).toEqual([]);
  await page.keyboard.down('Space');
  await expect(mic, 'held again it opens, and let go of here it goes').toHaveAttribute('aria-label', 'Stop and send');
  await page.waitForTimeout(1000);
  await page.keyboard.up('Space');
  await expect.poll(() => sent).toEqual([`${heard} ${FAKE_TRANSCRIPT}`]);
  await settled();
});

test('a Space that presses the button a keyboard stands on is that button\'s: with the microphone on it opens her stickers and sends nothing, and on the talk button it opens the microphone, and ends it and sends once', async ({ page }) => {
  await settled();
  await login(page, fleet);
  await hers(page);
  const sent = goes(page), mic = page.getByTestId('lys-mic'), stickers = page.getByTestId('lys-stickers'), bar = page.getByTestId('lys-stickerbar');
  const presses = async (button: typeof mic) => { await page.keyboard.press('Shift'); await button.focus(); await page.keyboard.press('Space'); };
  await presses(mic);
  await expect(mic).toHaveAttribute('aria-label', 'Stop and send');
  await page.waitForTimeout(1000);
  await presses(stickers);
  await expect(bar).toBeVisible();
  await presses(stickers);
  await expect(bar).toHaveCount(0);
  await expect(mic).toHaveAttribute('aria-label', 'Stop and send');
  expect(sent).toEqual([]);
  await presses(mic);
  await expect.poll(() => sent).toEqual([FAKE_TRANSCRIPT]);
  await expect(mic).toHaveAttribute('aria-label', 'Talk to Lysica');
  await settled();
  expect(sent).toHaveLength(1);
});
