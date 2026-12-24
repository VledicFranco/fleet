// A session wants to reach a website: its whole name is over its answers wherever it is asked, with its end that says whose site
// it is, and what the yes that stops the asking allows with that button (UX.md). In the tray, a session's own panel and Lysica's.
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

test('she wants to reach a website, on a short phone: its whole name and what the yes that stops the asking allows are in sight wherever its button is, also while she drives every worker; on its side the question scrolls to every answer', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  /** What of her question is not whole in sight, of these: a finger on its first and its last line would touch something else. */
  const hidden = (ids: string[]) => page.evaluate((all) => all.filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`), b = e?.getBoundingClientRect();
    return !e || !b || ![b.top + 3, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.x + 20, y)));
  }), ids);
  const stops = (host: string) => `The yes that stops asking: «Yes, and don't ask again for ${host}»`, unread = `${'a-long-name.'.repeat(8)}example.com`;
  const question = page.getByTestId('lys-permission'), name = question.getByTestId('asked-lines');
  for (const [host, says] of [...['api.github.com', 'my-shop-assets.s3.eu-central-1.amazonaws.com', `${'pictures-of-the-spring.'.repeat(3)}aws.example.com`].map((h) => [h, stops(h)]), [unread, 'Fleet cannot read what the yes that stops asking would allow: see its terminal']]) {
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: `reach ${host}` });
    for (const drive of [false, true]) {
      await fleet.ok('POST', '/api/lysica/drive', { drive });
      await expect(page.getByTestId('panel').getByTestId('lys-drive-warning')).toBeVisible({ visible: drive });
      for (const [width, height] of [[375, 553], [360, 560], [320, 568], [360, 592], [360, 650], [360, 690], [360, 701], [360, 810], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(page.getByTestId('lys-lasting')).toHaveText(says);
        await expect.poll(() => hidden(['lys-lasting', 'lys-allow', 'lys-deny', 'lys-allow-always']), { message: `${host} at ${width}x${height}, driving: ${drive}` }).toEqual([]);
        expect(await question.evaluate((e) => e.scrollHeight - e.clientHeight), `nothing is scrolled to: ${host} at ${width}x${height}, driving: ${drive}`).toBeLessThan(2);
        expect(await endInSight(name), `the end of ${host} at ${width}x${height}`).toBe(true);
      }
      // On its side the whole question scrolls: past the end of the name to each answer, with nothing of it cut unsaid.
      for (const [width, height] of [[568, 320], [640, 360], [844, 390], [480, 360], [412, 400]]) {
        await page.setViewportSize({ width, height });
        const seen = new Set<string>(), ids = ['lys-lasting', 'lys-allow', 'lys-deny', 'lys-allow-always'];
        await question.evaluate((e) => { e.scrollTop = 0; });
        await expect(question.getByTestId('asked-more')).toHaveCount(0);
        for (let i = 0; i < 60 && seen.size < 5; i++) {
          if (await endInSight(name)) seen.add('its end');
          const under = await hidden(ids);
          for (const id of ids) if (!under.includes(id)) seen.add(id);
          await question.evaluate((e) => { e.scrollTop += 10; });
        }
        expect([...seen].sort(), `${host} at ${width}x${height}, driving: ${drive}`).toEqual(['its end', ...ids].sort());
        await page.screenshot({ path: test.info().outputPath(`side-she-reaches-${host.length}-${drive}-${width}.png`), animations: 'disabled' });
      }
      await page.setViewportSize({ width: 375, height: 553 });
      await page.screenshot({ path: test.info().outputPath(`phone-she-reaches-${host.length}-${drive}.png`), animations: 'disabled' });
    }
    await expect(page.getByTestId('lys-deny')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('lys-deny').tap();
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.state === 'idle'), 20_000, 'refused');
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
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission?.summary === longHost(letters)), 20_000, 'its website');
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
        // Where there is no room for both, it is scrolled past, and its end is still there as the answers come. Upright that is so of the longest alone.
        const around = page.locator(where === panel ? '.panel-body' : '[data-testid="needs-you"] .tray-list');
        await around.evaluate((e) => { e.scrollTop = 0; });
        if (sizes === side || letters > 105) for (let i = 0; i < 60 && !(await seen(root, answers)).slice(1).every(Boolean); i++) await around.evaluate((e) => { e.scrollTop += 10; });
        await expect.poll(() => seen(root, answers), { message: `${at}: its end, yes, no` }).toEqual([true, true, true]);
        if (width === 360 || sizes === side) await page.screenshot({ path: test.info().outputPath(`website-${letters}-${root}-${width}x${height}.png`), animations: 'disabled' });
      }
      if (sizes === side) await page.getByTestId('needs-you-toggle').tap();
    }
    await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 20_000, 'refused');
  }
  await page.context().close();
});

test('a worker that wants to reach two websites asks for each by its name on a phone, and a plan reads as a plan', async ({ browser }) => {
  const { id } = await fleet.session('site');
  const ask = async (text: string, tool: string) => {
    await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.pendingPermission?.tool === tool), 20_000, text);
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
  await expect(more).not.toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: test.info().outputPath('phone-website-panel.png'), animations: 'disabled' });
  await more.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.state === 'idle' && s.lastMessage === 'Reached files.example.com, other.example.com'), 20_000, 'both reached');
  const answers = (await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=100')).events.filter((e) => e.kind === 'audit.answer' && e.sessionId === id && (e.data as { permission: { tool: string } }).permission.tool === 'the network').map((e) => e.data as { choice: number; permission: { summary: string; always?: string } });
  expect(answers.map((a) => [a.choice, a.permission.summary, a.permission.always]).sort()).toEqual([
    [1, 'files.example.com', 'Yes, and don\'t ask again for files.example.com'], [2, 'other.example.com', 'Yes, and don\'t ask again for other.example.com'],
  ]);
  await page.goto(`${fleet.url}/#/`);
  await ask('plan fill the table', 'ExitPlanMode');
  await expect(card).toContainText('Wants to go ahead with its plan:\nfill the table');
  expect(await letters(card.getByTestId('decision-exact')), 'a plan is words').toEqual([false, 'normal']);
  await page.screenshot({ path: test.info().outputPath('phone-plan.png'), animations: 'disabled' });
  await tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.lastMessage === 'Plan approved'), 20_000, 'the plan goes on');
  await ctx.close();
});
