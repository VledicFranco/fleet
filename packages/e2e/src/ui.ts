// Browser helpers shared by specs.
import { expect, type Page } from '@playwright/test';
import type { Fleet } from './harness.ts';

export async function login(page: Page, fleet: Fleet): Promise<void> {
  await page.goto(fleet.url);
  await page.getByTestId('login-password').fill(fleet.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('nav-fleet')).toBeVisible();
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
