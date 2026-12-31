// Images the owner gives a session from its page (ADR-044): picked, pasted and dropped, taken out again, sent with words and without, as Claude gets
// them; on a computer, on a phone and in the narrowest window; and what is there still where the message does not go in.
import { test, expect, type Locator, type Page } from '@playwright/test';
import zlib from 'node:zlib';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, picture } from '../src/ui.ts';

// It answers for the hub, which a page the service worker has taken could slip past.
test.use({ serviceWorkers: 'block' });
let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); await fleet.loggedInAccount('alpha', 'main'); });
test.afterAll(async () => { await fleet?.stop(); });

/** A PNG of one colour, `side` px wide and high, that a browser can draw. */
function png(side: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: side }, () => Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: side }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const CORAL = png(64, [255, 142, 99]), VIOLET = png(80, [181, 101, 255]), GREEN = png(96, [95, 211, 154]);
const file = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer });

const open = async (page: Page, s: SessionInfo) => { await login(page, fleet); await page.goto(`${fleet.url}/#/session/${s.id}`); await expect(page.getByTestId('composer')).toBeVisible(); };
const ready = (page: Page, n: number) => expect(page.locator('[data-testid="picture"][data-state="here"] img')).toHaveCount(n);
/** A paste or a drop, as the page hears it, of these files and words. */
const give = (to: Locator, kind: 'paste' | 'drop', buffer: Buffer | null, words = '') => to.evaluate((e, [kind, data, words]) => {
  const d = new DataTransfer();
  if (data) d.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
  if (words) d.setData('text/plain', words);
  const ev = kind === 'paste' ? new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true });
  return !e.dispatchEvent(ev); // whether the page took it
}, [kind, buffer?.toString('base64') ?? '', words] as const);
const last = async (name: string, words: RegExp) => { await expect.poll(async () => (await fleet.session(name)).lastMessage, { timeout: 20_000 }).toMatch(words); };
const saw = (...b: Buffer[]) => `Saw ${b.map((x) => `image/png of ${x.length} bytes`).join(', ')}`;

test('a computer: pasted, dropped and picked images go with the words, in their order, and without any; the conversation counts them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const s = await fleet.readyWorker('alpha', 'shots'), box = page.getByTestId('composer'), send = page.getByTestId('composer-send');
  await open(page, s);
  await box.fill('what is wrong here?');
  const at = await box.boundingBox();
  expect(await give(box, 'paste', null, 'words')).toBe(false);
  expect(await give(box, 'paste', CORAL, 'a\tb'), 'a table\'s cells come with a picture of them').toBe(false);
  expect(await give(box, 'paste', CORAL)).toBe(true);
  await ready(page, 1);
  expect(await give(page.locator('.composer-wrap'), 'drop', VIOLET)).toBe(true);
  expect(await give(page.locator('.topbar, header, body').first(), 'drop', VIOLET), 'one dropped beside it does not open in the page\'s place').toBe(true);
  await ready(page, 2);
  await page.getByTestId('picture-field').setInputFiles([file('../../x; rm.png', GREEN)]);
  await ready(page, 3);
  const now = await box.boundingBox();
  expect(Math.abs(now!.y + now!.height - at!.y - at!.height), 'the words stay where they are, the images come over them').toBeLessThanOrEqual(2);
  await picture(page, 'three-1440.png');
  // By keyboard: the second goes, and the keyboard with the words.
  await expect(page.locator('.picture [aria-disabled]'), 'a button that just came takes no press for a moment').toHaveCount(0);
  await page.getByRole('button', { name: 'Remove image 2' }).focus();
  await page.keyboard.press('Enter');
  await ready(page, 2);
  await expect(box).toBeFocused();
  await expect(page.getByTestId('pictures-heard')).toHaveText('2 images to send.');
  await send.click();
  await last('shots', new RegExp(`^${saw(CORAL, GREEN)}\\. Echo: what is wrong here\\?`));
  await expect(page.getByTestId('pictures')).toHaveCount(0);
  await expect(box).toHaveValue('');
  const told = page.getByTestId('chat-told').last();
  await expect(told).toContainText('2 images');
  await expect(told).toContainText('what is wrong here?');
  await expect(told).not.toContainText(/\[Image|pictures\//);
  await picture(page, 'sent-1440.png');
  // Images alone, and a page opened anew before they were sent.
  await page.getByTestId('picture-field').setInputFiles([file('b.png', VIOLET)]);
  await ready(page, 1);
  await page.reload();
  await ready(page, 1);
  await expect(send).toBeEnabled();
  await send.click();
  await last('shots', new RegExp(`^${saw(VIOLET)}\\.`));
  await expect(page.getByTestId('chat-told').last()).toHaveText(/1 image\s*$/);
  const { events } = await fleet.ok<{ events: { kind: string; data: Record<string, unknown> }[] }>('GET', `/api/sessions/${s.id}/events?limit=200`);
  const audits = events.filter((e) => e.kind.startsWith('audit.p'));
  expect(audits.filter((e) => e.kind === 'audit.prompt').map((e) => e.data.pictures)).toEqual(expect.arrayContaining([[CORAL.length, GREEN.length], [VIOLET.length]]));
  expect(JSON.stringify(audits), 'neither a name nor a path').not.toMatch(/rm\.png|\/pictures\/|iVBOR/);
});

test('a phone and the narrowest window: the picker offers the camera, a button is as large as a finger, and nothing goes sideways', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), page = await ctx.newPage(), s = await fleet.readyWorker('alpha', 'phone');
  await open(page, s);
  const field = page.getByTestId('picture-field'), box = page.getByTestId('composer');
  expect(await field.getAttribute('accept'), 'images alone, and no `capture`, which would take the library away').toBe('image/png,image/jpeg,image/webp,image/gif');
  expect(await field.getAttribute('capture')).toBeNull();
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('picture-add').tap()]);
  await picker.setFiles([file('a.png', CORAL), file('b.png', VIOLET)]);
  await ready(page, 2);
  await box.fill('Which of the two?');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.locator('.panel-body').evaluate((e) => e.scrollWidth - e.clientWidth), `how far the page goes sideways at ${width} px`).toBeLessThanOrEqual(0);
    const [words, add, send, remove] = await Promise.all([box, page.getByTestId('picture-add'), page.getByTestId('composer-send'), page.getByTestId('picture-remove').first()].map((l) => l.boundingBox()));
    expect(words!.width, `the room for words at ${width} px`).toBeGreaterThan(width === 320 ? 130 : 180);
    for (const b of [add!, send!, remove!]) expect(b.height).toBeGreaterThanOrEqual(44);
    expect(send!.x + send!.width).toBeLessThanOrEqual(width);
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
    await picture(page, `phone-${width}.png`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('composer-send').tap();
  await last('phone', new RegExp(`^${saw(CORAL, VIOLET)}\\. Echo: Which of the two\\?`));
  await expect(page.getByTestId('chat-told').last()).toContainText('2 images');
  const [line, bubble] = await Promise.all([page.getByTestId('chat-pictures'), page.locator('.chat-bubble').last()].map((l) => l.boundingBox()));
  expect(bubble!.height, 'the words stand under their number, on a line of their own').toBeGreaterThan(2 * line!.height);
  await picture(page, 'phone-sent-390.png');
  await ctx.close();
});

test('what does not go in stays, with why: no image, a prompt box with words in it; and an answer that is lost types nothing twice', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'stays'), box = page.getByTestId('composer'), send = page.getByTestId('composer-send');
  await open(page, s);
  await page.getByTestId('picture-field').setInputFiles([{ name: 'page.png', mimeType: 'image/png', buffer: Buffer.from('<html></html>') }]);
  await expect(page.getByTestId('pictures-wrong')).toHaveText('Image 1: That is no image Fleet can send: only PNG, JPEG, WebP and GIF.');
  await expect(send).toBeDisabled();
  await page.getByTestId('picture-remove').click();
  await expect(page.getByTestId('pictures-wrong')).toHaveCount(0);
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL)]);
  await ready(page, 1);
  await box.fill('look');
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { data: 'half a sentence' });
  await fleet.shows(s.id, 'half a sentence');
  await send.click();
  await expect(page.getByTestId('composer-error')).toContainText('It has words in its prompt box');
  await ready(page, 1);
  await expect(box).toHaveValue('look');
  await picture(page, 'refused.png');
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['esc'] });
  await expect.poll(async () => (await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).text).not.toContain('half a sentence');
  // The hub hears it, and its answer is lost on the way back.
  let lost = 0;
  await page.route(`**/api/sessions/${s.id}/prompt`, async (route) => { if (lost++) return route.continue(); await route.fetch(); await route.abort('connectionreset'); });
  await send.click();
  await last('stays', new RegExp(`^${saw(CORAL)}\\. Echo: look`));
  await expect(page.getByTestId('pictures')).toHaveCount(0);
  await expect(page.getByTestId('composer-error')).toHaveCount(0);
  await expect.poll(() => lost).toBeGreaterThan(1);
  await expect(page.getByTestId('chat-told')).toHaveCount(1);
  // The supervisor, by her API token, can neither send an image nor name one.
  expect((await fleet.api('POST', `/api/sessions/${s.id}/pictures`, { data: CORAL.toString('base64') }, 'supervisor')).status).toBe(403);
  expect((await fleet.api('POST', `/api/sessions/${s.id}/prompt`, { pictures: ['a'.repeat(32)], mark: 'm' }, 'supervisor')).status).toBe(403);
});

test('a Stop as the images go in gives the message back; no words go in with what stays there, until Ctrl-C in its terminal clears it', async ({ page }) => {
  // Its claude takes a while to read an image, as a real one does with a large one.
  await fleet.startNode('slow', { FAKE_CLAUDE_READ_MS: '2500' });
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'slow' && n.online), 20_000, 'the slow computer');
  await fleet.loggedInAccount('slow', 'other');
  await page.setViewportSize({ width: 390, height: 844 });
  const s = await fleet.readyWorker('slow', 'halted'), box = page.getByTestId('composer'), send = page.getByTestId('composer-send'), said = page.getByTestId('composer-error');
  await open(page, s);
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL)]);
  await ready(page, 1);
  await box.fill('look');
  await send.click();
  await fleet.shows(s.id, 'Pasting…');
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['esc'] });
  await expect(said).toContainText('A Stop came as the images went in, so nothing was sent.');
  await ready(page, 1);
  await expect(box).toHaveValue('look');
  await fleet.shows(s.id, '[Image #1]');
  // Words alone, on their own: refused, and still there.
  await page.getByTestId('picture-remove').click();
  await box.fill('and now this');
  await send.click();
  await expect(said).toContainText('It has images of a message that did not go in');
  await expect(said).toContainText('press Ctrl-C there once while it is not at work, which clears that box (a second one right after ends Claude)');
  await expect(box).toHaveValue('and now this');
  await picture(page, 'left-390.png');
  // As it says, with the key the page has for it.
  await page.getByTestId('view-terminal').click();
  await page.getByTestId('key-ctrl-c').click();
  await expect.poll(async () => (await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).text).not.toContain('[Image #1]');
  await send.click();
  await last('halted', /^Echo: and now this/);
  await expect(said).toHaveCount(0);
});

/** The hub refuses each of the images `once`, and holds those of `waits` back until the function this gives is called. */
const answers = async (page: Page, { once = [], waits = [] }: { once?: Buffer[]; waits?: Buffer[] }) => {
  let go = () => {};
  const held = new Promise<void>((is) => { go = is; }), refused = new Set(once.map((b) => b.toString('base64'))), slow = new Set(waits.map((b) => b.toString('base64')));
  await page.route('**/api/sessions/*/pictures', async (route) => {
    const { data } = route.request().postDataJSON() as { data: string };
    if (refused.delete(data)) return route.fulfill({ status: 400, json: { error: 'its computer could not keep the image (ENOSPC)' } });
    if (slow.has(data)) await held;
    await route.continue().catch(() => undefined); // the page may be gone
  });
  return go;
};
/** Its letters are keys of the page: Y leads to Lysica, N opens «New session», E, C and P a page each. */
const WORDS = 'yes, now: which one is it?';

test('image first, words after: with a mouse the words have the keys once one is picked, dropped, tried again or removed, and nothing of them is a shortcut', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await fleet.readyWorker('alpha', 'after'), box = page.getByTestId('composer'), row = page.getByTestId('picture');
  const typed = async (how: string, had = '') => {
    await page.keyboard.type(WORDS);
    await expect(box, how).toHaveValue(had + WORDS, { timeout: 5000 });
    await expect(page.locator('.modal')).toHaveCount(0);
    expect(new URL(page.url()).hash, how).toBe(`#/session/${s.id}`);
    await box.fill('');
    await page.getByTestId('chat').click({ position: { x: 10, y: 10 } }); // out of the words again
    await expect(box).not.toBeFocused();
  };
  await open(page, s);
  await answers(page, { once: [GREEN] });
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('picture-add').click()]);
  await picker.setFiles([file('a.png', CORAL)]);
  await ready(page, 1);
  await typed('picked');
  await give(page.locator('.composer-wrap'), 'drop', VIOLET);
  await ready(page, 2);
  await typed('dropped');
  const [again] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('picture-add').click()]);
  await again.setFiles([]);
  await typed('the picker given up');
  await row.first().click();
  await typed('a press on an image, which does nothing');
  await page.getByTestId('picture-field').setInputFiles([file('c.png', GREEN)]);
  await page.getByTestId('picture-again').click();
  await ready(page, 3);
  await typed('tried again');
  await page.getByTestId('picture-remove').first().click();
  await ready(page, 2);
  await typed('removed');
  // Where the owner had written already, the words go on where they were left.
  await box.fill('look: ');
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL)]);
  await typed('picked with words there', 'look: ');
  await box.fill('and why?');
  await box.evaluate((e: HTMLTextAreaElement) => { e.setSelectionRange(0, 0); });
  await page.getByTestId('picture-field').setInputFiles([file('d.png', png(41, [1, 2, 3]))]);
  await expect(box).toBeFocused();
  await page.keyboard.type('What is this ');
  await expect(box, 'the caret stood at the very beginning').toHaveValue('What is this and why?');
});

test('by touch a tap in the middle of an image leaves it, its two buttons meet neither each other nor the next image, no keyboard comes up, and what is new or was not taken is in sight', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), page = await ctx.newPage(), s = await fleet.readyWorker('alpha', 'thumbs');
  const row = page.getByTestId('picture'), written = () => page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA');
  /** Which boxes in the row meet: a button another one, or the square of another image. */
  const meet = () => page.getByTestId('pictures').evaluate((ul) => {
    const all = [...ul.children].flatMap((li, i) => [...li.querySelectorAll('button')].map((b) => ({ i, name: b.getAttribute('aria-label'), r: b.getBoundingClientRect() })));
    const over = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5;
    return all.flatMap((a, at) => [...all.slice(at + 1).filter((b) => over(a.r, b.r)).map((b) => `${a.name} and ${b.name}`), ...[...ul.children].flatMap((li, i) => (i !== a.i && over(a.r, li.getBoundingClientRect()) ? [`${a.name} and image ${i + 1}`] : []))]);
  });
  const whole = (at: number) => row.nth(at).evaluate((li) => { const a = li.getBoundingClientRect(), b = li.parentElement!.getBoundingClientRect(); return a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom; });
  await open(page, s);
  const more = Array.from({ length: 7 }, (_, i) => png(20 + i, [40 * i, 120, 200]));
  await answers(page, { once: [VIOLET, more[0]] });
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('picture-add').tap()]);
  await picker.setFiles([file('a.png', CORAL), file('b.png', VIOLET), file('c.png', GREEN)]);
  await ready(page, 2);
  await expect(page.getByTestId('picture-again')).toHaveCount(1);
  expect(await written(), 'picked: the phone\'s keyboard stays down').toBe(false);
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 740, height: 360 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(600); // the buttons moved: they take no tap for a moment, and one that did nothing for that would prove nothing
    expect(await meet(), `at ${size.width} px`).toEqual([]);
    for (const b of await page.locator('.picture button').all()) { const r = (await b.boundingBox())!; expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44); }
    for (const at of [0, 1]) {
      const r = (await row.nth(at).boundingBox())!;
      await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
    }
    await expect(row, `tapped in the middle at ${size.width} px`).toHaveCount(3);
    await expect(page.getByTestId('picture-again')).toHaveCount(1);
    await picture(page, `thumbs-${size.width}.png`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await page.getByTestId('picture-again').tap();
  await ready(page, 3);
  await page.getByTestId('picture-field').setInputFiles(more.map((b, i) => file(`${i}.png`, b)));
  await expect(page.getByTestId('pictures-wrong')).toContainText('Image 4: Its computer could not keep the image (ENOSPC).');
  await ready(page, 9);
  await expect.poll(() => whole(3), 'the one that was not taken').toBe(true);
  await page.waitForTimeout(600);
  await picture(page, 'thumbs-ten.png');
  await page.getByRole('button', { name: 'Remove image 4' }).tap();
  await expect(row).toHaveCount(9);
  expect(await written(), 'removed: the keyboard stays down').toBe(false);
  await page.getByTestId('picture-field').setInputFiles([file('last.png', png(33, [9, 9, 9]))]);
  await ready(page, 10);
  expect(await whole(9), 'the newest').toBe(true);
  // Who is writing keeps the keyboard, whatever is pressed at the images.
  await page.getByTestId('composer').tap();
  await page.keyboard.type('look');
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Remove image 10' }).tap();
  await expect(row).toHaveCount(9);
  expect(await written(), 'removed while the words were written').toBe(true);
  const [after] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('picture-add').tap()]);
  await after.setFiles([file('last.png', png(34, [9, 9, 9]))]);
  await ready(page, 10);
  await page.keyboard.type(' here');
  await expect(page.getByTestId('composer')).toHaveValue('look here');
  await ctx.close();
});

test('a page opened anew while images are on their way says which did not get there, and Send waits until they are added again or removed', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'anew'), box = page.getByTestId('composer'), send = page.getByTestId('composer-send'), wrong = page.getByTestId('pictures-wrong');
  await open(page, s);
  const go = await answers(page, { waits: [VIOLET, GREEN] });
  await box.fill('What is the difference between these three?');
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL), file('b.png', VIOLET), file('c.png', GREEN)]);
  await ready(page, 1);
  await expect(page.getByTestId('composer-holds')).toBeVisible();
  await page.reload();
  await expect(wrong).toHaveText('Images 2 and 3 had not reached the session\'s computer as this page was opened anew.');
  await expect(page.getByTestId('picture')).toHaveCount(3);
  await expect(box).toHaveValue('What is the difference between these three?');
  await expect(send).toBeDisabled();
  await expect(page.getByTestId('composer-holds')).toHaveText('Add those images again, or remove them.');
  await picture(page, 'anew.png');
  await page.unroute('**/api/sessions/*/pictures');
  go();
  // One that is there already, and what is no image, stand for none of them: neither now nor once the page was opened anew again.
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL), { name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('some notes') }]);
  const both = 'Images 2 and 3 had not reached the session\'s computer as this page was opened anew.Image 4: That is no image Fleet can send: only PNG, JPEG, WebP and GIF.';
  await expect(wrong).toHaveText(both);
  await page.reload();
  await expect(wrong).toHaveText(both);
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Remove image 4' }).click();
  await expect(page.getByTestId('picture')).toHaveCount(3);
  await expect(send).toBeDisabled();
  await page.getByTestId('picture-field').setInputFiles([file('b.png', VIOLET)]);
  await ready(page, 2);
  await expect(wrong).toHaveText('Image 3 had not reached the session\'s computer as this page was opened anew.');
  await expect(send).toBeDisabled();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Remove image 3' }).click();
  await expect(send).toBeEnabled();
  await send.click();
  await last('anew', new RegExp(`^${saw(CORAL, VIOLET)}\\. Echo: What is the difference`));
});

test('a second tab of the same session says that an image is not there while the first still sends it, and has it once that one does', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'tabs'), other = await page.context().newPage();
  await open(page, s);
  const go = await answers(page, { waits: [VIOLET] });
  await page.getByTestId('composer').fill('look');
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL), file('b.png', VIOLET)]);
  await ready(page, 1);
  await other.goto(`${fleet.url}/#/session/${s.id}`);
  await expect(other.getByTestId('pictures-wrong')).toContainText('Image 2 had not reached');
  await expect(other.getByTestId('composer-send')).toBeDisabled();
  go();
  for (const one of [page, other]) {
    await ready(one, 2);
    await expect(one.getByTestId('pictures-wrong')).toHaveCount(0);
    await expect(one.getByTestId('composer-send')).toBeEnabled();
  }
});

test('images that wait for a hub that is away go on by themselves once it is back, also where the session\'s computer comes back after the page', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'redials'), wrong = page.getByTestId('pictures-wrong');
  await open(page, s);
  await page.getByTestId('composer').fill('look');
  await fleet.stopHub();
  await fleet.stopNode('alpha');
  await page.getByTestId('picture-field').setInputFiles([file('a.png', CORAL), file('b.png', VIOLET)]);
  await expect(page.locator('[data-testid="picture"][data-state="going"]')).toHaveCount(2);
  const notYet = page.waitForResponse((r) => r.url().endsWith('/pictures') && r.status() >= 500);
  await fleet.startHub();
  expect((await notYet).status(), 'the page is back, the computer is not').toBe(504);
  await expect(page.locator('[data-testid="picture"][data-state="going"]')).toHaveCount(2);
  await expect(wrong).toHaveCount(0);
  await fleet.startNode('alpha');
  await ready(page, 2);
  await expect(wrong).toHaveCount(0);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 60_000, 'the session to run again');
  await page.getByTestId('composer-send').click();
  await last('redials', new RegExp(`^${saw(CORAL, VIOLET)}\\. Echo: look`));
});

test('three images sent alone in a row while Claude works: that the last one waits is said until Claude has read that one, not one before it', async ({ page }) => {
  // The turn of an image takes long enough to look at the page meanwhile.
  await fleet.startNode('works', { FAKE_CLAUDE_DELAY_MS: '8000' });
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'works' && n.online), 20_000, 'the computer that works');
  await fleet.loggedInAccount('works', 'third');
  const s = await fleet.readyWorker('works', 'alone'), sent = page.getByTestId('composer-sent');
  await open(page, s);
  await page.getByTestId('composer').fill('sleep 15000');
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.session('alone')).lastPrompt).toBe('sleep 15000');
  for (const one of [CORAL, VIOLET, GREEN]) {
    await page.getByTestId('picture-field').setInputFiles([file('a.png', one)]);
    await ready(page, 1);
    await page.getByTestId('composer-send').click();
    await expect(page.getByTestId('pictures')).toHaveCount(0);
  }
  await expect(sent).toHaveText('Sent. Claude is working and reads it when it is done.');
  for (const n of [1, 2]) {
    await expect.poll(async () => (await fleet.session('alone')).lastPrompt, { timeout: 40_000 }).toContain(`[Image #${n}]`);
    await expect(sent, `it read image ${n} so far`).toBeVisible();
  }
  await expect.poll(async () => (await fleet.session('alone')).lastPrompt, { timeout: 40_000 }).toContain('[Image #3]');
  await expect(sent).toHaveCount(0);
});
