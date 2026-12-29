// Images the owner gives a session from its page (ADR-044): picked, pasted and dropped, taken out again, sent with words and without, as Claude gets
// them; on a computer, on a phone and in the narrowest window; and what is there still where the message does not go in.
import { test, expect, type Locator, type Page } from '@playwright/test';
import zlib from 'node:zlib';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, picture } from '../src/ui.ts';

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
