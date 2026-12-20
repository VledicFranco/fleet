// Browser helpers shared by specs.
import { expect, type Page } from '@playwright/test';
import type { Fleet } from './harness.ts';

/** Opens the fleet: no password (ADR-013), the page gets its cookie on its own. */
export async function login(page: Page, fleet: Fleet): Promise<void> {
  await page.goto(fleet.url);
  await expect(page.getByTestId('nav-fleet')).toBeVisible();
}

/** Opens a page of the top bar over the canvas (accounts, computers, list, plugins…), and waits for it. */
export async function openPanel(page: Page, name: 'lysica' | 'list' | 'plugins' | 'accounts' | 'computers' | 'vault' | 'audit'): Promise<void> {
  const link = page.getByTestId(`nav-${name}`);
  if ((await link.getAttribute('aria-current')) !== 'page') {
    // A large panel covers the bar, for the owner too: it is closed first.
    if (await page.locator('[data-testid="panel"][aria-modal="true"]').count()) await page.getByTestId('back-to-fleet').click();
    await link.click();
  }
  await expect(page.getByTestId('panel')).toBeVisible();
}

export async function openSession(page: Page, fleet: Fleet, sessionId: string): Promise<void> {
  await page.goto(`${fleet.url}/#/session/${sessionId}`);
  await page.waitForFunction((id) => (window as unknown as { __fleetTerm?: { sessionId: string } }).__fleetTerm?.sessionId === id, sessionId);
}

/** Text currently shown by the browser's xterm.js (viewport). */
export function browserScreen(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __fleetTerm: { screen: () => string } }).__fleetTerm.screen());
}

export async function expectScreen(page: Page, re: RegExp, timeout = 15_000): Promise<void> {
  await expect.poll(() => browserScreen(page), { timeout, message: `browser terminal should match ${re}` }).toMatch(re);
}

export const norm = (s: string) => s.split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');

/** The core rendering invariant: the browser's terminal == the node's headless screen model. */
export async function expectBrowserMatchesServer(page: Page, fleet: Fleet, sessionId: string): Promise<void> {
  await expect.poll(async () => {
    const [b, s] = await Promise.all([browserScreen(page), fleet.ok<{ text: string }>('GET', `/api/sessions/${sessionId}/screen`)]);
    return norm(b) === norm(s.text) ? 'same' : `browser:\n${norm(b)}\n---- server:\n${norm(s.text)}`;
  }, { timeout: 15_000 }).toBe('same');
}
