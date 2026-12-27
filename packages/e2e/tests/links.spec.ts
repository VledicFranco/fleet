// A link inside words (touch.css, UX.md «Sizes») is one box that goes to the next line whole, and no mark of ours follows it, for
// it would go there alone: where Lysica's thread and the New session form draw one. mission.spec.ts measures the panels.
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_LYSICA_KEEP: 'on' } });
  await fleet.loggedInAccount('alpha', 'main');
  // The keeper starts her a tick after a ready account reports in: her thread is hers to draw once she is there.
  await expect.poll(async () => (await fleet.ok<{ session: { name: string } | null }>('GET', '/api/lysica')).session?.name).toBe('Lysica');
});
test.afterAll(async () => { await fleet?.stop(); });

test('a link among her words or ours is one box, never broken across two lines, and no mark of ours follows it', async ({ page }) => {
  // Her reply with a link, cut for its length, and a release note cut the same way: what draws each of them.
  // The note is Fleet's by the hub's record (`sentBy`, H-9), never by its words, as the hub writes one.
  // Before the page is opened: her conversation is beside the canvas from the first address on, and asks for her history there.
  await page.route('**/api/sessions/*/events*', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { events: Record<string, unknown>[] };
    const sessionId = /sessions\/([^/]+)\/events/.exec(route.request().url())![1];
    body.events.unshift(
      { id: 0, kind: 'hook.UserPromptSubmit', at: '2026-01-01T00:00:00Z', sessionId, data: { prompt: `[Fleet] ${'release notes '.repeat(160)}`, sentBy: 'system' } },
      { id: -1, kind: 'hook.Stop', at: '2026-01-01T00:00:01Z', sessionId, data: { lastMessage: `See [the release notes](https://example.com/notes) first. ${'and more '.repeat(450)}` } },
    );
    await route.fulfill({ status: res.status(), json: body });
  });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
  await expect(page.getByTestId('lys-cut')).toBeVisible();
  await page.getByTestId('lys-note').first().locator('summary').click();
  await expect(page.getByTestId('lys-note').first().getByRole('link', { name: 'her terminal' })).toBeVisible();
  const links = await page.getByTestId('lys-thread').evaluate((thread) => [...thread.querySelectorAll('a:not(.lys-pic)')].map((a) => ({
    words: a.textContent, display: getComputedStyle(a).display,
    // Ours: the end of a cut reply or note. Her own words may put a mark after a link, and it can go to the next line alone.
    markAfter: !!a.closest('[data-testid="lys-cut"], .lys-note') && /^\p{P}/u.test(a.nextSibling?.textContent ?? ''),
  })));
  // Hers (the host is drawn inside it), and ours at the end of the cut reply and of the cut note: other links may be there too.
  expect(links.filter((l) => l.words?.startsWith('the release notes'))).toHaveLength(1);
  expect(links.filter((l) => l.words === 'her terminal')).toHaveLength(2);
  expect(links.filter((l) => l.display !== 'inline-block' || l.markAfter)).toEqual([]);
  // The New session form with nothing in the vault, over the canvas: its hint links to the vault.
  await page.goto(`${fleet.url}/#/`);
  await page.getByTestId('new-session').click();
  const hint = page.getByTestId('ns-to-vault');
  await expect(hint).toBeVisible();
  expect(await hint.evaluate((a) => [getComputedStyle(a).display, /^\p{P}/u.test(a.nextSibling?.textContent ?? '')])).toEqual(['inline-block', false]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
