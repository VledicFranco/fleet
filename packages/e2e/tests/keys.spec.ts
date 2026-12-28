// What the owner writes is never a shortcut, wherever the focus went unseen (kit/keys.ts): to Lysica at her address, on the canvas and at a
// session, in her studio, and while nothing takes it. Space still opens the microphone and Esc still leads out, after a click on Send too.
// And it goes to her only as the owner sends it: not by an Enter that is the keyboard's own, nor by a microphone that shuts by itself.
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
const settled = (state = 'idle') => fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === state), 60_000, `Lysica ${state}`);
const line = (page: Page) => page.getByTestId('lys-input');
const send = async (page: Page, text: string) => { await line(page).fill(text); await page.getByTestId('lys-send').click(); await expect(line(page)).toHaveValue(''); };
const hers = async (page: Page) => { await page.goto(`${fleet.url}/#/lysica`); await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded'); };
const stays = async (page: Page, at: string) => { await expect(page.locator('.modal')).toHaveCount(0); expect(new URL(page.url()).hash || '#/').toBe(at); };

test('at her address every word goes into the line to her wherever the focus was, and behind what stands there already', async ({ page }) => {
  await login(page, fleet);
  await hers(page);
  await expect(line(page), 'with a mouse the keys are hers from the start: her address opens in the line').toBeFocused();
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
  // Half written on the canvas, and gone on with at her address, and once more as the page is loaded again.
  await page.goto(`${fleet.url}/#/`);
  await line(page).fill('hello ');
  await page.getByTestId('nav-lysica').click();
  await stays(page, '#/lysica');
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
  await page.getByTestId('lysica-view').waitFor();
  await page.mouse.click(20, 400); // on the canvas, out of her line
  await page.keyboard.down('y');
  await expect(page.getByTestId('nav-lysica')).toHaveAttribute('aria-current', 'page');
  for (let i = 0; i < 4; i++) await page.keyboard.down('y');
  await page.keyboard.up('y');
  await expect(line(page)).toHaveValue('');
});

test('«/», Y and her face lead to her line from the canvas, whichever tab her conversation was left on, and what is written next is no shortcut', async ({ page }) => {
  await login(page, fleet);
  for (const [tab, how] of [['studio', '/'], ['her', 'y'], ['stickers', 'her face']] as const) {
    await page.goto(`${fleet.url}/#/`);
    await page.getByTestId(`lys-tab-${tab}`).click();
    await expect(line(page), `behind ${tab} there is no line`).toHaveCount(0);
    await page.mouse.click(20, 400); // on the canvas
    if (how === 'her face') await page.getByTestId('lys-face').click(); else await page.keyboard.press(how);
    await expect(line(page), `${how}, left on ${tab}`).toBeFocused();
    await page.keyboard.type('a n');
    await expect(line(page), `${how}, left on ${tab}`).toHaveValue('a n');
    await stays(page, how === '/' ? '#/' : '#/lysica');
    await line(page).fill('');
  }
});

test('where nothing takes a word it is no shortcut either: her stickers, her studio while it paints', async ({ page }) => {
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
  // Also after the shape was chosen: that takes no words.
  await page.getByLabel('Shape').focus();
  await page.getByLabel('Shape').selectOption('16:9');
  await page.getByTestId('lys-paint').click();
  await expect(page.getByTestId('lys-paint-input')).toHaveValue('');
  await expect(page.getByTestId('lys-paint-input')).toBeEnabled();
  await page.keyboard.type('4 moons');
  await expect(page.getByTestId('lys-paint-input')).toHaveValue('4 moons');
  await expect(page.getByLabel('Shape')).toHaveValue('16:9');
  await stays(page, '#/lysica');
});

test('on a switch of a form no letter is a shortcut and Esc closes nothing: what was written there stays', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/plugins/new/whatsapp`);
  const title = page.getByTestId('panel').locator('input:not([type="checkbox"])').first(), risk = page.getByTestId('panel').locator('input[type="checkbox"]').first();
  await title.fill('Phone');
  await risk.click();
  await expect(risk).toBeFocused();
  for (const key of ['e', 'n', 'Escape']) await page.keyboard.press(key);
  await stays(page, '#/plugins/new/whatsapp');
  await expect(title).toHaveValue('Phone');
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
  await send(page, 'sleep 600000');
  await page.getByTestId('lys-stop').click();
  await page.keyboard.type(words);
  await expect(line(page), 'after a click on Stop').toHaveValue(words);
  await stays(page, '#/');
  await line(page).fill('');
  await settled();
  // Stopped with Esc, given another order, and written on: she had it before the first word was a shortcut.
  await line(page).fill('sleep 600000');
  await page.keyboard.press('Enter');
  await settled('busy');
  await expect(page.getByTestId('lys-stop'), 'the page knows it too: Esc stops what it shows').toBeVisible();
  await page.keyboard.press('Escape');
  await settled();
  await page.keyboard.type('do this');
  await page.getByTestId('lys-send').click();
  await page.keyboard.type(words);
  await expect(line(page), 'after Esc in the line').toHaveValue(words);
  await stays(page, '#/');
  await line(page).fill('');
  await settled();
  // A dialog that came between and was closed again is nothing gone to.
  await line(page).fill('wait');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(line(page)).toBeFocused();
  await page.keyboard.type(' for me');
  await page.getByTestId('lys-send').click();
  await page.keyboard.type(words);
  await expect(line(page), 'after a dialog over it').toHaveValue(words);
  await stays(page, '#/');
  await line(page).fill('');
  await settled();
  // She asks, and her line goes: what is written goes nowhere, and once it is back into it.
  await send(page, 'create file keys.txt');
  await expect(line(page)).toBeHidden();
  await page.keyboard.type(words);
  await stays(page, '#/');
  await fleet.ok('POST', `/api/sessions/${her}/answer`, { choice: 1 });
  await expect(line(page)).toBeVisible();
  await page.keyboard.type(words);
  await expect(line(page), 'the line that came back').toHaveValue(words);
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
  await page.keyboard.type(`/${words}`);
  await expect(box, 'a command too').toHaveValue(`/${words}`);
  await stays(page, `#/session/${her}`);
  await box.fill('');
});

test('her line went because she asks: letters go nowhere for ten seconds from then and after each, then they are shortcuts, and stay so once it is back', async ({ page }) => {
  await login(page, fleet);
  const dialog = page.getByRole('dialog', { name: 'New session' });
  /** She thinks for twelve seconds and asks; then N is pressed three times, each within ten seconds, and the next key comes too late. */
  const asked = async (start: number) => {
    await settled();
    await page.clock.setFixedTime(start);
    let think = () => undefined as void;
    const thought = new Promise<void>((r) => { think = r; });
    await page.route('**/prompt', async (route) => { await thought; await route.continue(); }, { times: 1 });
    await line(page).fill('create file later.txt');
    await page.getByTestId('lys-send').click();
    await page.clock.setFixedTime(start + 12_000);
    think();
    await expect(line(page)).toBeHidden();
    for (const after of [13_000, 21_000, 29_000]) {
      await page.clock.setFixedTime(start + after);
      await page.keyboard.press('n');
      await stays(page, '#/');
    }
    await page.clock.setFixedTime(start + 40_000);
  };
  const back = async () => { await fleet.ok('POST', `/api/sessions/${her}/answer`, { choice: 1 }); await expect(line(page)).toBeVisible(); await settled(); };
  const start = Date.now();
  await asked(start);
  await page.keyboard.press('n');
  await expect(dialog, 'while she still asks').toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await back();
  await asked(start + 60_000);
  await page.keyboard.press('x'); // a letter that opens nothing, so that nothing else takes the focus
  await back();
  await page.keyboard.press('n');
  await expect(dialog, 'the line that came back takes none that was not meant for it').toBeVisible();
  await expect(line(page)).toHaveValue('');
});

test('a list that was chosen in takes no letters once it is done: what Lysica may do stays as chosen, and a letter is a shortcut', async ({ page }) => {
  const worker = await fleet.readyWorker('alpha', 'till');
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${worker.id}`);
  const may = page.getByTestId('grant-select');
  // Asked in the same moment: also where the answer is back before the page is drawn with the list switched off.
  const kept = await may.evaluate((el: HTMLSelectElement) => { el.focus(); el.value = 'drive'; el.dispatchEvent(new Event('change', { bubbles: true })); return document.activeElement === el; });
  expect(kept, 'the focus leaves it with the choice').toBe(false);
  await expect.poll(async () => (await fleet.session('till')).grant).toBe('drive');
  await expect(may).toBeEnabled();
  await expect(may).not.toBeFocused();
  await page.keyboard.press('r');
  await expect(may).toHaveValue('drive');
  await page.keyboard.press('f');
  await expect(page.getByTestId('panel')).toHaveCount(0);
  expect((await fleet.session('till')).grant).toBe('drive');
});

test('after a click on Send, Space held opens the microphone and Esc leads out without stopping her', async ({ page }) => {
  // Whatever is recorded is words, however little sound a busy computer gave in that time: a real one that short is a tap.
  await page.addInitScript(() => {
    Object.assign(window, { MediaRecorder: class {
      static isTypeSupported() { return true; }
      state = 'inactive'; mimeType = 'audio/webm';
      onstop: (() => void) | null = null; ondataavailable: ((e: { data: Blob }) => void) | null = null;
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['said '.repeat(400)]) }); this.onstop?.(); }
    } });
  });
  await login(page, fleet);
  await settled();
  await hers(page);
  const mic = page.getByTestId('lys-mic'), on = 'Stop and send';
  /** So often she answered what was said: the microphone is shut, and what it heard was sent. */
  const heard = async (times: number) => { await expect(page.getByTestId('lys-her').filter({ hasText: `Echo: ${FAKE_TRANSCRIPT}` })).toHaveCount(times); await settled(); };
  await send(page, 'hello');
  await settled();
  await page.keyboard.down('Space');
  await expect(mic, 'after a click on Send').toHaveAttribute('aria-label', on);
  await page.keyboard.press('x');
  await expect(line(page), 'a letter brushed beside the Space that is held').toHaveValue('');
  await page.keyboard.up('Space');
  await heard(1);
  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', on);
  await page.getByTestId('lys-send').click();
  await heard(2);
  await page.keyboard.down('Space');
  await expect(mic, 'after what was said was ended with Send').toHaveAttribute('aria-label', on);
  await page.keyboard.up('Space');
  await heard(3);
  // Esc: out of her address after a click, and out of the line the page itself went to. Only who went there themselves stops her with it.
  let stopped = 0;
  page.on('request', (r) => { if (/\/interrupt$/.test(r.url())) stopped++; });
  await send(page, 'sleep 600000');
  await settled('busy');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('panel')).toHaveCount(0);
  await stays(page, '#/');
  await hers(page);
  await page.keyboard.press('f');
  await expect(line(page)).toBeFocused();
  await page.keyboard.press('Shift+Enter'); // a line break sends nothing
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(line(page), 'and a dialog gives the focus back').toBeFocused();
  await page.keyboard.press('Escape');
  await expect(line(page)).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('panel')).toHaveCount(0);
  await stays(page, '#/');
  expect(stopped, 'she works on').toBe(0);
  await page.keyboard.press('/');
  await page.keyboard.press('Escape');
  await expect.poll(() => stopped).toBe(1);
  await settled();
});

test('while she sleeps a word on her page is no shortcut, and goes into her line once she is awake', async ({ page }) => {
  await login(page, fleet);
  await fleet.ok('POST', '/api/lysica/sleep', {});
  await expect(page.getByTestId('lys-waking'), 'the page knows she sleeps before the owner goes to her').toBeVisible();
  await page.goto(`${fleet.url}/#/lysica`);
  await page.keyboard.type(words);
  await stays(page, '#/lysica');
  her = (await fleet.readyLysica()).id;
  await expect(line(page)).toBeEnabled();
  await page.keyboard.type(words);
  await expect(line(page)).toHaveValue(words);
});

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
