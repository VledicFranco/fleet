// Lysica's vault tools (ADR-010): vault_list (the names and notes of the owner's secrets open to agents, never values)
// and vault_read (one value). Each calls a hub route as the supervisor: the hub serves only secrets whose agents flag
// is on and audits every read by name. To give a worker secrets, fleet_spawn takes their names (`secrets`).
import { z } from 'zod';
import { VAULT_NAME } from '@fleet/protocol';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { FleetClient } from './client.ts';
import { registrar } from './register.ts';

export function registerVaultTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);

  tool('vault_list', 'The owner\'s secrets you may use (API keys, passwords for sites and tools): their names and notes, never their values. Read one with vault_read, or give a worker some at fleet_spawn (`secrets`) so it reads them itself.', {},
    async () => (await c.call('GET', '/api/vault/agent')).data);

  tool('vault_read', 'One secret\'s value, by name (see vault_list). The read is audited. Use it where it is needed (a command, a config the owner asked for); never repeat it in a reply, a prompt to a worker, a fact you keep or a file in a repository.', {
    name: z.string().regex(VAULT_NAME).describe('the secret\'s name'),
  }, async (a) => (await c.call('GET', `/api/vault/agent/${encodeURIComponent(a.name)}`)).data);
}
