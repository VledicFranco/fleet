// The hub half: reads an account every three minutes, draws its one card, answers Lysica, and keeps what the owner said
// «Not now» to until it changes. Nothing here writes to GitHub.
import { definePlugin, WHOLE, z, type PluginContext } from '@fleet/plugin-kit';
import { manifest } from '../index.ts';
import { read } from './api.ts';
import { cardsOf, waitingFor } from './cards.ts';
import { asLeft, Data, markOf, pulls, settled, unsure, type Read } from './model.ts';

type Ctx = PluginContext<object, Data>;
/** A choice about something that is gone is forgotten after this long: GitHub's search can leave a thing out for a while. */
const FORGET_MS = 60 * 86_400_000;
const Later = z.object({ mark: z.string(), at: z.iso.datetime({ offset: true }) });
const kept = (ctx: Ctx) => ctx.state('not-now', (v) => Later.parse(v));

/** Saves what was read with the owner's choices put back, and forgets those about what has changed since. */
function save(ctx: Ctx, data: Read): void {
  const now = new Map(pulls({ ...data, later: {} }).map((p) => [p.pull.id, p]));
  const later: Data['later'] = {};
  for (const [id, l] of kept(ctx).all()) {
    const p = now.get(id);
    // What could not be read has not changed: the choice waits for a read that can say.
    if (p && asLeft(l.mark, p)) later[id] = l.mark;
    else if (p || (!unsure(data) && ctx.now().getTime() - Date.parse(l.at) > FORGET_MS)) kept(ctx).delete(id);
  }
  ctx.save({ ...data, later });
}

/** It waits for the owner again. */
function wake(ctx: Ctx, id: string): void {
  if (!ctx.data) return;
  kept(ctx).delete(id);
  save(ctx, ctx.data);
}

export default definePlugin<object, Data>({
  manifest, config: z.object({}), data: Data, everyMs: 180_000,
  async refresh(ctx) {
    const now = await read(ctx);
    save(ctx, settled(now, ctx.data));
  },
  cards: cardsOf,
  tools: {
    waiting: {
      description: 'What waits for the owner on GitHub and why, over every connected account: reviews asked of them, and their own pull requests that '
        + 'failed their checks, have conflicts, had changes requested or are ready to merge. Also the rest that is open, and the issues assigned to '
        + `them. ${WHOLE} \`notRead\` names what GitHub did not give. Read only.`,
      input: z.object({}), effect: 'read', words: true, run: (all) => waitingFor(all),
    },
  },
  actions: {
    'not-now': { run(ctx, t) {
      const p = ctx.data && pulls(ctx.data).find((x) => x.pull.id === t.item && x.tone === 'needs-you');
      // Read again after the card they pressed on: why it waits may be another reason now, one they have not seen.
      if (!ctx.data || !p || (t.at && ctx.at && ctx.at > t.at)) return { message: 'It was read again meanwhile: look once more' };
      kept(ctx).set(p.pull.id, { mark: markOf(p), at: ctx.now().toISOString() });
      save(ctx, ctx.data);
      return { message: 'Quiet until it changes', undo: (again) => wake(again, p.pull.id) };
    } },
    back: { run(ctx, t) { if (t.item) wake(ctx, t.item); } },
  },
});
