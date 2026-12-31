// A press beside a field that is written in, and what is written next: it goes into that field, never to the page's shortcuts, in every place of the page that is written in
// (kit/keys.ts, `data-writes`). At a session's prompt box: keys.spec.ts and pictures.spec.ts too.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { FakeGemini, FAKE_GEMINI_KEY } from '../src/fake-gemini.ts';
import { login } from '../src/ui.ts';

// It holds a request back, which a page the service worker has taken could slip past.
test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
let fleet: Fleet, gem: FakeGemini;
test.beforeAll(async () => {
  gem = await FakeGemini.start();
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { GEMINI_API_KEY: FAKE_GEMINI_KEY, FLEET_GEMINI_BASE_URL: `${gem.url}/v1beta` } });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); await gem?.close(); });

/** Its letters are keys of the page: A adds an account, N opens «New session», E and C a page each, a dot moves the canvas. */
const WORDS = 'an apple, no: ence. 0 + y';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** The middle of it, also where it is off, once its page has come to rest and takes a press there: one that just came takes none for a moment, and what is pressed is the panel behind it. */
const press = async (page: Page, on: Locator) => {
  await on.scrollIntoViewIfNeeded();
  let was = '';
  const lies = () => on.evaluate((e) => { const b = e.getBoundingClientRect(), top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!top && !!e.parentElement?.contains(top); });
  await expect.poll(async () => { const now = JSON.stringify(await on.boundingBox()), rests = now === was; was = now; return rests && await lies(); }, { intervals: [150] }).toBe(true);
  const at = (await on.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
};
/** What is typed is in the field, behind what it had, and the page is as it was. */
const goesInto = async (page: Page, field: Locator, how: string, had = '', dialogs = 0) => {
  const { hash } = new URL(page.url());
  await page.keyboard.type(WORDS);
  await expect(field, how).toHaveValue(had + WORDS, { timeout: 5000 });
  await expect(page.locator('.modal'), how).toHaveCount(dialogs);
  expect(new URL(page.url()).hash, how).toBe(hash);
  await field.fill('');
};

test('beside Lysica\'s line on the map, never written in before: a picture that is picked, and what is asked about it while it goes up, which goes to her with it; her stickers; the tab of her conversation; a press on her words, and a letter is a shortcut', async ({ page }) => {
  await login(page, fleet);
  const line = page.getByTestId('lys-input');
  let go = () => undefined as void;
  const held = new Promise<void>((is) => { go = is; });
  await page.route('**/api/lysica/media', async (route) => { await held; await route.continue(); });
  await expect(line).toBeVisible();
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Attach a picture' }).click()]);
  await picker.setFiles([{ name: 'a.png', mimeType: 'image/png', buffer: PNG }]);
  await expect(page.getByRole('button', { name: 'Attach a picture' }), 'it goes up').toBeDisabled();
  await page.keyboard.type(WORDS);
  await expect(line).toHaveValue(WORDS, { timeout: 5000 });
  await expect(page.locator('.modal')).toHaveCount(0);
  go();
  const said = WORDS.replace(/[.+]/g, '\\$&');
  await expect(line, 'and the picture comes under them').toHaveValue(new RegExp(`^${said}\\n!\\[`));
  await page.keyboard.type(' and why');
  await expect(line, 'where they go on').toHaveValue(new RegExp(`^${said} and why\\n!\\[`));
  await line.fill('');
  // Sent while a picture goes up, it waits for that, and she gets the two as one.
  const posts: string[] = [], again = new Promise<void>((is) => { go = is; });
  page.on('request', (q) => { if (q.method() === 'POST' && q.url().endsWith('/prompt')) posts.push((q.postDataJSON() as { words: string }).words); });
  await page.unroute('**/api/lysica/media');
  await page.route('**/api/lysica/media', async (route) => { await again; await route.continue(); });
  await page.getByTestId('lys-picture-field').setInputFiles([{ name: 'b.png', mimeType: 'image/png', buffer: PNG }]);
  await line.fill('what is this?');
  await line.press('Enter');
  await line.press('Enter');
  await expect(page.getByTestId('lys-waits')).toBeVisible();
  await expect(page.getByTestId('lys-send'), 'it is sent already').toBeDisabled();
  await expect(line).toHaveValue('what is this?');
  expect(posts).toEqual([]);
  go();
  await expect(line).toHaveValue('');
  await expect.poll(() => posts).toEqual([expect.stringMatching(/^what is this\?\n!\[[^\]]*\]\([^)]+\)$/)]);
  await page.reload();
  for (const tab of [[], ['studio']]) {
    for (const t of [...tab, 'chat']) await page.getByTestId(`lys-tab-${t}`).click();
    await goesInto(page, line, `the tab of her conversation, ${tab.length ? 'from another' : 'open already'}`);
  }
  await page.getByTestId('lys-stickers').click();
  await goesInto(page, line, 'her stickers opened');
  await page.getByTestId('lys-stickers').click();
  await press(page, page.getByTestId('lys-thread'));
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
});

test('beside the fields of her other tabs, on the map: «Paint», and the button that keeps how workers are to be managed, both off as nothing is written', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('lys-tab-studio').click();
  await press(page, page.getByTestId('lys-paint'));
  await goesInto(page, page.getByTestId('lys-paint-input'), 'Paint');
  await page.reload();
  await page.getByTestId('lys-tab-her').click();
  await page.getByTestId('lys-workers').locator('summary').click();
  await press(page, page.getByTestId('preference-keep'));
  await goesInto(page, page.getByTestId('preference-text'), 'Add');
});

test('in a form beside the map a press on a button that is off, a heading or a label\'s hint leads the words to the field written in last, and before that nowhere', async ({ page }) => {
  await login(page, fleet);
  for (const [at, form] of [['_browser', 'browser-form'], ['whatsapp', 'plugin-form']] as const) {
    await page.goto(`${fleet.url}/#/plugins/new/${at}`);
    const purpose = page.getByTestId('pf-purpose'), title = page.getByTestId('pf-title'), here = `#/plugins/new/${at}`;
    await expect(page.getByTestId(form)).toBeVisible(); // the other form has a button of the same name
    for (const on of [page.getByTestId('pf-submit'), page.getByTestId(form).locator('h2')]) {
      await press(page, on);
      await page.keyboard.type(WORDS);
      await expect(page.locator('.modal'), `${at}, nobody wrote yet`).toHaveCount(0);
      expect(new URL(page.url()).hash, at).toBe(here);
      expect([await title.inputValue(), await purpose.inputValue(), await page.getByTestId('lys-input').inputValue()], at).toEqual(['', '', '']);
    }
    await title.fill('Mine');
    await purpose.fill('for ');
    await press(page, page.getByTestId(form).locator('h2'));
    await goesInto(page, purpose, at, 'for ');
    await expect(title).toHaveValue('Mine');
  }
});

test('in a dialog a letter is no shortcut, and after the button beside a field it goes on in that field', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/vault`);
  await page.getByTestId('vault-add').or(page.getByTestId('vault-add-first')).first().click();
  const name = page.getByTestId('vault-name-input'), value = page.getByTestId('vault-value-input');
  await name.fill('KEY');
  await value.fill('half ');
  await page.getByTestId('vault-value-show').click();
  await goesInto(page, value, 'Show', 'half ', 1);
  await page.getByTestId('vault-secret-dialog').locator('h2').click();
  await page.keyboard.type(WORDS);
  await expect(page.getByTestId('vault-secret-dialog')).toBeVisible();
  expect([await name.inputValue(), await value.inputValue(), await page.locator('.modal').count()]).toEqual(['KEY', '', 1]);
});

test('a session that ends in the middle of a sentence: the rest of it goes nowhere and opens nothing, with words in the box, with an image alone, and right after a message, as the box goes too; long after one was sent a letter is a shortcut at once', async ({ page }) => {
  await login(page, fleet);
  const box = page.getByTestId('composer');
  for (const [name, write] of Object.entries({
    words: async () => { await page.keyboard.type('look at '); },
    image: async () => { await page.getByTestId('picture-field').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: PNG }]); await expect(page.locator('[data-testid="picture"][data-state="here"]')).toHaveCount(1); await box.click(); },
    sent: async () => { await page.keyboard.type('hello'); await page.keyboard.press('Control+Enter'); await expect(box).toHaveValue(''); },
  })) {
    const s = await fleet.readyWorker('alpha', `ends-${name}`), at = `${fleet.url}/#/session/${s.id}`;
    await page.goto(at);
    await box.click();
    await write();
    await fleet.ok('DELETE', `/api/sessions/${s.id}`);
    if (name === 'sent') await expect(box).toHaveCount(0); else await expect(box).toBeDisabled();
    await page.keyboard.type('nd a few more / or not');
    await page.waitForTimeout(300);
    expect([await page.locator('.modal').count(), page.url()], name).toEqual([0, at]);
    if (name === 'words') await expect(box).toHaveValue('look at ');
  }
  const s = await fleet.readyWorker('alpha', 'ends-read');
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await box.click();
  await page.keyboard.type('hello');
  await page.keyboard.press('Control+Enter');
  await expect(box).toHaveValue('');
  await page.clock.setFixedTime(Date.now() + 12_000); // its answer was read
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect(box).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
});

test('at a session\'s terminal, after a press on a key of its bar, the owner types on where they typed: in the terminal; and one that ended has no field, so a letter there is a shortcut', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'types'), box = page.getByTestId('composer'), text = async () => (await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).text;
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-terminal').click();
  await page.getByTestId('terminal').click();
  await page.keyboard.type('say ');
  await fleet.shows(s.id, 'say');
  await page.waitForTimeout(600); // the bar was laid elsewhere: it takes no press for a moment
  for (const key of ['key-right', 'key-right']) await press(page, page.getByTestId(key));
  await page.keyboard.type('yes and no');
  await expect.poll(text).toContain('say yes and no');
  await expect(box).toHaveValue('');
  await expect(page.locator('.modal')).toHaveCount(0);
  // From the prompt box it goes on there.
  await box.fill('and ');
  await press(page, page.getByTestId('key-right'));
  await goesInto(page, box, 'a key of the bar, from the prompt box', 'and ');
  await box.fill('left over');
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect(box).toBeDisabled();
  await press(page, page.getByTestId('composer-send'));
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
});
