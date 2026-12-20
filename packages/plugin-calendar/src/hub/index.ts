// The calendar's hub half: each connection is one Google account, or one calendar by its secret address; the card, the
// clashes and the free time are over all of them. It only reads: no permission here could change an event.
import { definePlugin, type ActionDef } from '@fleet/plugin-kit';
import { manifest } from '../index.ts';
import { calendarOf, CHOICES, dayCard } from './cards.ts';
import { answer, askAgain, forgetQuestions, readGoogle } from './google.ts';
import { googleLogin, revoke } from './google-login.ts';
import { readIcal } from './ical.ts';
import { Config, Data, setFine } from './model.ts';
import { tools } from './tools.ts';

type Act = ActionDef<Config, Data>;

/** One button for each answer Google can offer: what the owner pressed is what is sent. */
const choice = (value: string): Act => ({ run(ctx, t) { const c = calendarOf(t.item); return c ? answer(ctx, c, value) : undefined; } });
const choices = Object.fromEntries(Object.entries(CHOICES).map(([id, value]) => [id, choice(value)]));

export default definePlugin<Config, Data>({
  manifest, config: Config, data: Data, everyMs: 5 * 60_000,
  refresh: (ctx) => (ctx.config.how === 'ical' ? readIcal(ctx) : readGoogle(ctx)),
  cards: dayCard,
  tools,
  actions: {
    ...choices,
    fine: { run(ctx, { item }) { if (!item) return; setFine(ctx, item); return { message: 'It stays as it is', undo: (again) => setFine(again, item, false) }; } },
    'ask-again': { run(ctx, t) { const c = calendarOf(t.item); return c ? askAgain(ctx, c) : undefined; } },
  },
  oauth: googleLogin(forgetQuestions),
  async removed(ctx) { await revoke(ctx); },
});
