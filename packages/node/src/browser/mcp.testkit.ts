// The real `@playwright/mcp` as a session's claude runs it, for real.test.ts: started from the entry the node writes into
// a session's MCP config, spoken to over its stdin as an MCP client does, and ended by closing that (its browser ends
// with it). And the browser those tests need: the one FLEET_BROWSER names, else Playwright's Chromium.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { BrowserEntry } from './server.ts';

/** Waits for what must happen; 60 s only ends a hang. */
export async function until(what: string, is: () => boolean | Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 60_000; !(await is());) { if (Date.now() > end) assert.fail(`never came: ${what}`); await new Promise((r) => setTimeout(r, 25)); }
}

/** The browser of these tests. Without it they fail and say how to get it: none is skipped. */
export function testBrowser(): string {
  const name = process.env.FLEET_BROWSER?.trim() || 'chromium';
  if (name === 'chromium') {
    const core = createRequire(import.meta.resolve('@playwright/mcp/package.json'))('playwright-core') as { chromium: { executablePath(): string } };
    assert.ok(fs.existsSync(core.chromium.executablePath()), `the browser of these tests is not installed (${core.chromium.executablePath()}): npx playwright install chromium, in packages/e2e, or set FLEET_BROWSER to one that is (chrome, msedge)`);
  }
  return name;
}

export interface Mcp {
  /** Calls one tool; `error`: the tool said it failed. */
  call(name: string, args?: Record<string, unknown>): Promise<{ error: boolean; text: string }>;
  /** Ends it as a claude that exits does: its stdin closes. Its own process, by its own handle, if it will not go. */
  close(): Promise<void>;
}

export async function startMcp(entry: BrowserEntry, cwd: string): Promise<Mcp> {
  const child = spawn(entry.command, entry.args, { cwd, env: { ...process.env, ...entry.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  interface Answer { id?: number; result?: { isError?: boolean; content?: Array<{ text?: string }> }; error?: unknown }
  const waits = new Map<number, (m: Answer) => void>();
  let buf = '', id = 0, err = '';
  child.stderr.on('data', (d) => { err = (err + String(d)).slice(-2000); });
  child.stdout.on('data', (d) => {
    buf += String(d);
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line) as Answer;
      if (typeof m.id === 'number') { waits.get(m.id)?.(m); waits.delete(m.id); }
    }
  });
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  const ask = (method: string, params: unknown) => new Promise<Answer>((done, fail) => {
    const n = ++id;
    const t = setTimeout(() => fail(new Error(`@playwright/mcp did not answer ${method} in 120 s: ${err}`)), 120_000);
    waits.set(n, (m) => { clearTimeout(t); done(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });
  await ask('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fleet-test', version: '0' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  return {
    async call(name, args = {}) {
      const m = await ask('tools/call', { name, arguments: args });
      return { error: m.result?.isError === true || m.error !== undefined, text: m.result?.content?.map((c) => c.text ?? '').join('\n') ?? JSON.stringify(m.error) };
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.stdin.end();
      const t = setTimeout(() => child.kill(), 60_000);
      await exited;
      clearTimeout(t);
    },
  };
}
