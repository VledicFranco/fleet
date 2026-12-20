// The board's hub half: cards Lysica pins, replaces and takes off, and the owner's button to take one off. The pinned cards
// are in the connection's own state, since nobody can give them again; `data` is their copy for drawing.
import { definePlugin, z, type PluginContext } from '@fleet/plugin-kit';
import { manifest } from '../index.ts';
import { Pinned, cardOf, linkFits, pinnedFrom, PinInput } from './pinned.ts';

const Data = z.object({ cards: z.array(Pinned) });
type Data = z.infer<typeof Data>;
type Ctx = PluginContext<object, Data>;
const MAX_CARDS = 30;

const kept = (ctx: Ctx) => ctx.state('cards', (v) => Pinned.parse(v));
const gone = (p: Pinned, now: Date) => p.until !== undefined && Date.parse(p.until) <= now.getTime();

/** What is on the board now: what has run out is forgotten, between two refreshes too. */
function onBoard(ctx: Ctx): ReturnType<typeof kept> {
  const state = kept(ctx);
  for (const [id, p] of state.all()) if (gone(p, ctx.now())) state.delete(id);
  return state;
}

/** Draws from what is kept. */
function redraw(ctx: Ctx): void {
  ctx.save({ cards: [...onBoard(ctx).all().values()].sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id)) });
}

export default definePlugin<object, Data>({
  manifest, config: z.object({}), data: Data, everyMs: 3_600_000,
  async refresh(ctx) { redraw(ctx); },
  cards: (all, { now }) => all.flatMap((c) => (c.data?.cards ?? []).filter((p) => !gone(p, now)).map((p) => ({ ...cardOf(p), instance: c.instance }))),
  tools: {
    pin: {
      description: 'Puts a card on the owner\'s canvas, or replaces the one with the same id: a result, a plan, figures, a list with links. It stays until you take it off (board_unpin), the owner does, or `days` pass. Use it for what is worth seeing again, never for what the owner only has to hear once. Plain text, no markdown. `linksLeftOut`: the lines, counted from 1, that were pinned without their link because it is not an https address: do not tell the owner to press those.',
      input: PinInput, effect: 'write', words: false,
      run([ctx], raw) {
        const state = onBoard(ctx);
        const input = PinInput.parse(raw);
        const before = state.get(input.id);
        if (!before && state.all().size >= MAX_CARDS) return { facts: { pinned: false, why: 'board-full', cards: MAX_CARDS } };
        const card = pinnedFrom(input, ctx.now(), before);
        state.set(card.id, card);
        redraw(ctx);
        const left = (input.items ?? []).flatMap((x, i) => (x.link && !linkFits(x.link) ? [i + 1] : []));
        return { facts: { pinned: true, id: card.id, replaced: before !== null, until: card.until ?? null, ...(left.length ? { linksLeftOut: left } : {}) } };
      },
    },
    unpin: {
      description: 'Takes a card off the board by its id.', input: z.object({ id: PinInput.shape.id }), effect: 'write', words: false,
      run([ctx], input) {
        const id = String(input.id), was = onBoard(ctx).get(id) !== null;
        kept(ctx).delete(id);
        redraw(ctx);
        return { facts: { removed: was } };
      },
    },
    list: {
      description: 'The cards on the board now, with their ids.', input: z.object({}), effect: 'read', words: true,
      run([ctx]) {
        const cards = (ctx.data?.cards ?? []).filter((p) => !gone(p, ctx.now()));
        return { facts: cards.map((p) => ({ id: p.id, since: p.since, until: p.until ?? null })), words: { [ctx.instance]: Object.fromEntries(cards.map((p) => [p.id, p.title])) } };
      },
    },
  },
  actions: { unpin: { run(ctx, { card }) {
    const was = kept(ctx).get(card);
    kept(ctx).delete(card);
    redraw(ctx);
    return { message: 'Taken off the board', ...(was ? { undo: (again) => { kept(again).set(card, was); redraw(again); } } : {}) };
  } } },
});
