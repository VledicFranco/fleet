// The ground a scenario is played on: a Fleet of one computer and one account over fake-claude, and Lysica's MCP server as a session
// of hers would load it, spoken to by a plain client. No session of hers runs here: fake-claude calls none of her tools.
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { FAKE_CLAUDE, Fleet, FLEET_ROOT } from '../harness.ts';
import type { Ground } from './scenario.ts';

/** Starts it, hands it over and ends it whatever happens, a login or a connection that failed included. Its claude is named here, whatever the environment says. */
export async function onGround(plays: (on: Ground) => Promise<void>): Promise<void> {
  const fleet = await Fleet.start({ nodes: ['alpha'], claudeBin: FAKE_CLAUDE });
  const she = new Client({ name: 'a-script-in-her-place', version: '0.0.0' });
  try {
    await fleet.loggedInAccount('alpha', 'main');
    await she.connect(new StdioClientTransport({
      command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')],
      env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken }, cwd: FLEET_ROOT,
    }));
    await plays({ fleet, async hers(tool, args = {}) {
      const r = await she.callTool({ name: tool, arguments: args }) as { content: Array<{ text: string }>; isError?: boolean };
      return { text: r.content.map((c) => c.text).join('\n'), isError: Boolean(r.isError) };
    } });
  } finally {
    try { await she.close(); } finally { await fleet.stop(); }
  }
}
