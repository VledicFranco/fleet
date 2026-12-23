// The owner's standing rules as Lysica sees them (H-10): which stand, and taking one back when they say so. States and ids alone:
// a rule's words are the hub's for the owner to read. No tool grants, widens or renews one; what she proposes goes on a card (cards.ts).
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Rules } from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { registrar } from './register.ts';

export function registerRuleTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);

  tool('fleet_rules', 'The standing rules the owner granted: what Fleet does at once, without a card, when you ask for it with act on fleet_card_ask. Each with its id, kind (session.stop: end an idle worker), domain, limit, how many were done in the last 24 hours (used) and its end; problem says why one covers nothing now (not-allowed: you may end no worker there until the owner switches on that you drive every worker). offered counts those that wait for the owner\'s yes. Only the owner grants a rule, on their page.', {}, async () => {
    const { rules, offers } = (await c.call<Rules>('GET', '/api/rules')).data;
    return { rules: rules.map(({ id, kind, domain, limit, used, endsAt, problem }) => ({ id, kind, domain, limit, used, endsAt, ...(problem ? { problem } : {}) })), offered: offers.length };
  });

  tool('fleet_rule_take_back', 'Take back a standing rule of the owner\'s, by its id in fleet_rules: at once, for every act not sent yet; underWay counts those that were. Do it whenever they say they want to be asked again. It cannot be granted again by you.', {
    rule: z.string().min(1).max(100),
  }, async (a) => {
    const { rule, takenBack, underWay } = (await c.call<{ rule: string; takenBack: boolean; underWay: number }>('POST', `/api/rules/${encodeURIComponent(a.rule)}/take-back`, {})).data;
    return { rule, takenBack, underWay };
  });
}
