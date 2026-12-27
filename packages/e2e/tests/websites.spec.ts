// A session wants to reach a website: its whole name is over its answers wherever it is asked, with its end that says whose site
// it is, and what the yes that stops the asking allows with that button (UX.md). In the tray, a session's own panel and Lysica's conversation.
import { test, expect, type Locator } from '@playwright/test';
import type { FleetEvent } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { endInSight, login, longHost } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  for (const name of ['site', 'notes']) await fleet.readyWorker('alpha', name);
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); });

/** A low phone: with an answer of hers over her line there is no room for a long name and its answers. */
const LOW = { width: 320, height: 500 };

test('she wants to reach a website, on a short phone: its whole name and what the yes that stops the asking allows are in sight wherever its button is, also while she drives every worker; on its side, and for the last button of the longest name, the question scrolls to every answer', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  /** What of her question is not whole in sight, of these: a finger on its first and its last line would touch something else. */
  const hidden = (ids: string[]) => page.evaluate((all) => all.filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`), b = e?.getBoundingClientRect();
    return !e || !b || ![b.top + 3, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.x + 20, y)));
  }), ids);
  /** Which of her own buttons a finger does not find everywhere on it, once it scrolled to each. */
  const covered = () => page.evaluate(() => [...document.querySelectorAll('.lys-controls .pill')].filter((e) => { e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return ![.15, .5, .85].every((x) => e.contains(document.elementFromPoint(b.x + b.width * x, b.y + b.height / 2))); }).map((e) => e.textContent!.trim()));
  /** Her side is behind her own tab (ADR-039), where what she waits for stands over it too: her workers' box is there, and nothing lies over her own buttons. */
  const herSide = async (when: string) => {
    await page.getByTestId('lys-tab-her').tap();
    await expect(page.getByTestId('lys-workers'), when).toBeVisible();
    await expect(page.locator('.lys-controls .pill'), when).not.toHaveCount(0);
    expect(await covered(), `her own buttons ${when}`).toEqual([]);
    await page.getByTestId('lys-tab-chat').tap();
    await page.getByTestId('lysica-view').evaluate((e) => { e.scrollTop = 0; });
  };
  await herSide('before she asks');
  const stops = (host: string) => `The yes that stops asking: «Yes, and don't ask again for ${host}»`, unread = `${'a-long-name.'.repeat(8)}example.com`;
  const question = page.getByTestId('lys-permission'), name = question.getByTestId('asked-lines');
  /** As a finger does it, on the middle of her question. */
  const swipe = async (by: number) => { const b = (await question.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.wheel(0, by); };
  for (const [host, says] of [...['api.github.com', 'my-shop-assets.s3.eu-central-1.amazonaws.com', `${'pictures-of-the-spring.'.repeat(3)}aws.example.com`].map((h) => [h, stops(h)]), ...[unread, longHost(250)].map((h) => [h, 'Fleet cannot read what the yes that stops asking would allow: see its terminal'])]) {
    // As long as a name can be: the last button may need a swipe.
    const all = ['lys-lasting', 'lys-allow', 'lys-deny', 'lys-allow-always'], longest = host.length === 250;
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: `reach ${host}` });
    for (const drive of [false, true]) {
      await fleet.ok('POST', '/api/lysica/drive', { drive });
      await expect(page.getByTestId('lys-drive-warning')).toBeVisible({ visible: drive });
      for (const [width, height] of [[375, 553], [360, 560], [320, 568], [360, 592], [360, 650], [360, 690], [360, 701], [360, 810], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(page.getByTestId('lys-lasting')).toHaveText(says);
        await expect.poll(() => hidden(longest ? all.slice(0, 3) : all), { message: `${host} at ${width}x${height}, driving: ${drive}` }).toEqual([]);
        if (!longest) expect(await question.evaluate((e) => e.scrollHeight - e.clientHeight), `nothing is scrolled to: ${host} at ${width}x${height}, driving: ${drive}`).toBeLessThan(2);
        expect(await endInSight(name), `the end of ${host} at ${width}x${height}`).toBe(true);
        await herSide(`at ${width}x${height}, driving: ${drive}`);
        if (!longest) continue;
        await expect(async () => { await swipe(1000); expect(await hidden(all.slice(1))).toEqual([]); }, `its answers at ${width}x${height}, driving: ${drive}`).toPass({ timeout: 60_000 });
        await expect(async () => { await swipe(-1000); expect(await question.evaluate((e) => e.scrollTop)).toBe(0); }).toPass({ timeout: 60_000 });
      }
      // On its side the whole question scrolls: past the end of the name to each answer, with nothing of it cut unsaid.
      for (const [width, height] of [[568, 320], [640, 360], [844, 390], [480, 360], [412, 400]]) {
        await page.setViewportSize({ width, height });
        const seen = new Set<string>();
        await question.evaluate((e) => { e.scrollTop = 0; });
        await expect(question.getByTestId('asked-more')).toHaveCount(0);
        for (let i = 0; i < 60 && seen.size < 5; i++) {
          if (await endInSight(name)) seen.add('its end');
          const under = await hidden(all);
          for (const id of all) if (!under.includes(id)) seen.add(id);
          await question.evaluate((e) => { e.scrollTop += 10; });
        }
        expect([...seen].sort(), `${host} at ${width}x${height}, driving: ${drive}`).toEqual(['its end', ...all].sort());
        await page.screenshot({ path: test.info().outputPath(`side-she-reaches-${host.length}-${drive}-${width}.png`), animations: 'disabled' });
      }
      await page.setViewportSize({ width: 375, height: 553 });
      await page.screenshot({ path: test.info().outputPath(`phone-she-reaches-${host.length}-${drive}.png`), animations: 'disabled' });
    }
    await expect(page.getByTestId('lys-deny')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('lys-deny').tap();
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.state === 'idle'), 60_000, 'refused');
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await page.context().close();
});

test('a worker asks for a website with a long name: on a phone, upright and on its side, all of it stands over the answers, with its end that says whose site it is, in the tray folded and opened and in its own panel', async ({ browser }) => {
  const s = await fleet.session('notes'), panel = `#/session/${s.id}`;
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  /** The end of the name, then each answer: whether it is in sight, an answer from its first line to its last. */
  const seen = async (root: string, answers: readonly string[]) => [await endInSight(page.getByTestId(root).getByTestId('asked-lines')), ...await page.evaluate((all) => all.map((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect();
    return [b.top + 3, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.x + 20, y)));
  }), answers)];
  const upright = [[320, 568], [360, 560], [360, 640], [375, 553], [375, 667], [390, 664], [390, 844]] as const, side = [[640, 360], [844, 390]] as const;
  // Of one of 80 letters Fleet reads what the yes that stops the asking allows, of the longer ones not; the last is as long as a name can be.
  for (const letters of [44, 80, 105, 250]) {
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `reach ${longHost(letters)}` });
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission?.summary === longHost(letters)), 60_000, 'its website');
    for (const [where, root, answers, sizes] of [['#/', 'needs-you', ['quick-approve', 'quick-deny'], upright], [panel, 'permission-panel', ['perm-1', 'perm-3'], upright], ['#/', 'needs-you', ['quick-approve', 'quick-deny'], side]] as const) {
      await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
      await page.goto(`${fleet.url}/${where}`);
      await expect(page.getByTestId(root)).toBeVisible();
      if (sizes === side) await page.getByTestId('needs-you-toggle').tap();
      await expect(page.getByTestId(root).getByTestId('asked-lines')).toContainText(longHost(letters));
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const at = `${letters} letters, ${root} at ${width}x${height}`;
        await expect(page.getByTestId(root).getByTestId('asked-more'), `${at}: nothing of it is left to count`).toHaveCount(0);
        // On its side there is no room for both: it is scrolled past, and its end is still there as the answers come. Upright nothing is scrolled, also for the longest.
        const around = page.locator(where === panel ? '.panel-body' : '[data-testid="needs-you"] .tray-list');
        await around.evaluate((e) => { e.scrollTop = 0; });
        if (sizes === side) for (let i = 0; i < 60 && !(await seen(root, answers)).slice(1).every(Boolean); i++) await around.evaluate((e) => { e.scrollTop += 10; });
        await expect.poll(() => seen(root, answers), { message: `${at}: its end, yes, no` }).toEqual([true, true, true]);
        if (width === 360 || sizes === side) await page.screenshot({ path: test.info().outputPath(`website-${letters}-${root}-${width}x${height}.png`), animations: 'disabled' });
      }
      if (sizes === side) await page.getByTestId('needs-you-toggle').tap();
    }
    // Opened on a phone, and beside the map of a laptop.
    for (const [width, height] of [[320, 568], [1366, 600]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${fleet.url}/#/`);
      await page.reload();
      if (width < 1000) await page.getByTestId('needs-you-toggle').tap();
      const name = page.getByTestId('decision-exact').getByTestId('asked-lines');
      await expect(name).toHaveText(longHost(letters));
      await expect.poll(() => endInSight(name), { message: `${letters} letters in the open tray at ${width}x${height}` }).toBe(true);
      await expect(page.getByTestId('asked-more')).toHaveCount(0);
    }
    if (letters === 250) {
      // With an answer of hers over her line a low phone has no room for the name and its answers: the card scrolls, and they come after it.
      await page.setViewportSize(LOW);
      await page.goto(`${fleet.url}/#/`);
      await expect(page.getByTestId('chat-pane')).toHaveAttribute('data-short', 'true');
      await fleet.ok('POST', `/api/sessions/${(await fleet.session('Lysica')).id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix' });
      await expect(page.getByTestId('lys-said')).toContainText('six');
      await expect(page.getByTestId('lys-said')).toBeVisible();
      const name = page.getByTestId('decision-exact'), yes = page.getByTestId('quick-approve'), box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
      const over = async () => (await yes.boundingBox())!.y - (await name.boundingBox())!.y - (await name.boundingBox())!.height;
      expect(await over(), 'no answer lies on the name').toBeGreaterThanOrEqual(0);
      await expect(yes).not.toBeInViewport({ ratio: 0.5 });
      await page.screenshot({ path: test.info().outputPath('website-under-her-words.png'), animations: 'disabled' });
      const b = await box('needs-you'), stood = (await box('needs-you-toggle')).y - b.y;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await expect(async () => { await page.mouse.wheel(0, 400); await expect(yes).toBeInViewport({ ratio: 1, timeout: 500 }); }).toPass({ timeout: 60_000 });
      await page.screenshot({ path: test.info().outputPath('website-under-her-words-scrolled.png'), animations: 'disabled' });
      const count = await box('needs-you-toggle');
      expect((await name.boundingBox())!.y, 'the count went up with the line it stands beside, and lies over no letter of the name').toBeGreaterThanOrEqual(count.y + count.height);
      expect(await endInSight(name.getByTestId('asked-lines')), 'its end is over them').toBe(true);
      // Turned and turned back, the sheet is drawn anew from its beginning: the count stands beside that line again.
      await page.setViewportSize({ width: 640, height: 360 });
      await expect(name).toHaveCount(0);
      await page.setViewportSize(LOW);
      await expect(name).toBeVisible();
      expect((await box('needs-you-toggle')).y - (await box('needs-you')).y, 'and the count is back in its place').toBeCloseTo(stood, 0);
    }
    await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 60_000, 'refused');
  }
  await page.context().close();
});

test('a worker that wants to reach two websites asks for each by its name on a phone, and a plan reads as a plan', async ({ browser }) => {
  const { id } = await fleet.session('site');
  const ask = async (text: string, tool: string) => {
    await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.pendingPermission?.tool === tool), 60_000, text);
  };
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  const card = page.getByTestId('needs-you').getByTestId('need-site'), yes = card.getByTestId('quick-approve');
  const tap = async () => { await expect(yes).not.toHaveAttribute('aria-disabled', 'true'); await yes.tap(); };
  /** Whether what is asked in there is set in a terminal's letters, and where its lines break. */
  const letters = (where: Locator) => where.getByTestId('asked-lines').evaluate((e) => [getComputedStyle(e).fontFamily.includes('monospace'), getComputedStyle(e).wordBreak]);
  await ask('reach files.example.com other.example.com', 'the network');
  await expect(card).toContainText('Wants to reach files.example.com');
  expect(await letters(card.getByTestId('decision-exact')), 'a name alone stands as a command does').toEqual([true, 'break-all']);
  await page.screenshot({ path: test.info().outputPath('phone-website.png'), animations: 'disabled' });
  await tap();
  await expect(card).toContainText('Wants to reach other.example.com');
  // In its own panel, beside the yes that stops the asking, what that one allows; and the audit log keeps it.
  await page.goto(`${fleet.url}/#/session/${id}`);
  const more = page.getByTestId('perm-2');
  await expect(page.getByTestId('perm-asked')).toHaveText('Wants to reach other.example.com');
  await expect(page.getByTestId('perm-lasting')).toHaveText('The yes that stops asking: «Yes, and don\'t ask again for other.example.com»');
  expect(await letters(page.getByTestId('perm-asked')), 'and so is what is said of a website').toEqual([false, 'normal']);
  // What is asked can hold the same words, in the same letters, but not the shield before Fleet's own.
  await expect(page.getByTestId('perm-lasting').locator('svg')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('perm-asked').locator('svg')).toHaveCount(0);
  await expect(more).not.toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: test.info().outputPath('phone-website-panel.png'), animations: 'disabled' });
  await more.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.state === 'idle' && s.lastMessage === 'Reached files.example.com, other.example.com'), 60_000, 'both reached');
  const answers = (await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=100')).events.filter((e) => e.kind === 'audit.answer' && e.sessionId === id && (e.data as { permission: { tool: string } }).permission.tool === 'the network').map((e) => e.data as { choice: number; permission: { summary: string; always?: string } });
  expect(answers.map((a) => [a.choice, a.permission.summary, a.permission.always]).sort()).toEqual([
    [1, 'files.example.com', 'Yes, and don\'t ask again for files.example.com'], [2, 'other.example.com', 'Yes, and don\'t ask again for other.example.com'],
  ]);
  await page.goto(`${fleet.url}/#/`);
  await ask('plan fill the table', 'ExitPlanMode');
  await page.goto(`${fleet.url}/#/session/${id}`);
  await expect(more, 'which mode that yes turns on, the page is not told').toHaveText('Approve and stop asking');
  await expect(page.getByTestId('perm-lasting')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('phone-plan-panel.png'), animations: 'disabled' });
  await page.goto(`${fleet.url}/#/`);
  await expect(card).toContainText('Wants to go ahead with its plan:\nfill the table');
  expect(await letters(card.getByTestId('decision-exact')), 'a plan is words').toEqual([false, 'normal']);
  await page.screenshot({ path: test.info().outputPath('phone-plan.png'), animations: 'disabled' });
  await tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.lastMessage === 'Plan approved'), 60_000, 'the plan goes on');
  await ctx.close();
});
