// Slack's hub half: reads a workspace every three minutes and says who waits for the owner there. It only reads: the one
// thing it ever changes at Slack is to end its own token, when the owner removes the connection.
import { definePlugin, z } from '@fleet/plugin-kit';
import { chatActions, chatTools } from '@fleet/plugin-kit/chat';
import { manifest } from '../index.ts';
import { slackApi } from './api.ts';
import { cardOf, factsOf } from './cards.ts';
import { Data } from './model.ts';
import { readRound } from './round.ts';

export default definePlugin<object, Data>({
  manifest, config: z.object({}), data: Data, everyMs: 180_000,
  refresh: readRound,
  cards: (all) => all.map(cardOf),
  tools: chatTools<object, Data>('Slack', factsOf),
  actions: chatActions(),
  removed: (ctx) => slackApi(ctx).revoke(),
});
