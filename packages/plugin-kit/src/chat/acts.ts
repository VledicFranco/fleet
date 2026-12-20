// What the owner and Lysica can do with a chat account, the same for every chat plugin (ADR-017 §10): «Seen», a summary
// by the reader, and the digest. None of it reaches the other people. What the owner decided and what a summary cost is kept
// in the connection's own state, since a refresh reads the messages again and never these.
import { z } from 'zod/v4';
import type { AskedContext, PluginContext } from '../context.ts';
import { WHOLE, type ActionDef, type ActionResult, type ToolDef } from '../define.ts';
import { plain, ref } from '../plain.ts';
import { aboutOf, digestOf, gistOf, MAX_ITEMS } from './card.ts';
import { came, Gist, upTo, waitingIn, type Chat } from './model.ts';

const When = z.iso.datetime({ offset: true });
const Kept = z.object({ at: When });
const seenState = (ctx: PluginContext<unknown, unknown>) => ctx.state('seen', (v) => Kept.parse(v));
const gistState = (ctx: PluginContext<unknown, unknown>) => ctx.state('gists', (v) => Gist.parse(v));

/** What the owner and the reader decided, for a plugin to put back when it saves what it read. Forgets what is a month old. */
export function decided(ctx: PluginContext<unknown, unknown>): Pick<Chat, 'seen' | 'gists'> {
  const old = ctx.now().getTime() - 30 * 86_400_000;
  const seen: Chat['seen'] = {}, gists: Chat['gists'] = {};
  for (const [id, s] of seenState(ctx).all()) if (Date.parse(s.at) > old) seen[id] = s.at; else seenState(ctx).delete(id);
  for (const [id, g] of gistState(ctx).all()) if (Date.parse(g.at) > old) gists[id] = g; else gistState(ctx).delete(id);
  return { seen, gists };
}

/**
 * Who waits, or one of them, as the list stood when the card was drawn (`at`): what came since they have not seen, nor who was
 * only counted at its end. When so many wait that the list is not all of them, and it was drawn again since, who was at its
 * end may be another now: then nobody is marked.
 */
function markSeen<C, D extends Chat>(ctx: PluginContext<C, D>, item: string | null, at: Date): ActionResult<C, D> | void {
  const { data } = ctx;
  if (!data) return;
  if (item === null && waitingIn(data).length > MAX_ITEMS && ctx.at && ctx.at > at) return { message: 'It was read again meanwhile: look once more' };
  const then = waitingIn({ ...data, messages: data.messages.filter((m) => came(m) <= at.getTime()) });
  const shown = item === null ? then.slice(0, MAX_ITEMS) : then.filter((w) => w.id === item);
  const until = Object.fromEntries(shown.map((w) => [w.id, upTo(w.messages)]));
  const before = new Map(Object.keys(until).map((id) => [id, seenState(ctx).get(id)]));
  for (const [id, to] of Object.entries(until)) seenState(ctx).set(id, { at: to });
  ctx.save({ ...data, seen: { ...data.seen, ...until } });
  if (!before.size) return;
  return {
    message: before.size === 1 ? 'Marked as seen' : `${before.size} marked as seen`,
    undo(again) {
      const seen = { ...again.data?.seen };
      for (const [id, was] of before) if (was) { seenState(again).set(id, was); seen[id] = was.at; } else { seenState(again).delete(id); delete seen[id]; }
      if (again.data) again.save({ ...again.data, seen });
    },
  };
}

/** Who waits without a line that says what they want. */
const unsaid = (chat: Chat | null) => (chat ? waitingIn(chat).filter((w) => !gistOf(chat, w)) : []);

/** What the reader takes in one go (the hub's own limits are a little wider). */
const MAX_LETTERS = 50_000, MAX_NOTES = 400, MAX_PEOPLE = 12;

/**
 * Asks the reader for one line about the next ones that have none, and keeps them. How many it wrote. Each is given all they
 * wrote, or a line would stand for words it never saw: as many people as fit, and of one who alone is too much the newest.
 */
export async function summarise<C, D extends Chat>(ctx: AskedContext<C, D>): Promise<number> {
  const about = new Map<string, { id: string; about: string }>();
  const notes: Array<{ ref: string; text: string }> = [];
  let letters = 0;
  for (const w of unsaid(ctx.data).slice(0, MAX_PEOPLE)) {
    const its = w.messages.map((m) => ({ ref: ref(`${w.id} ${m.id}`), text: `${plain(m.who, 80)}, in «${plain(w.conversation.title, 80)}»: ${plain(m.text, 1200)}` }));
    const size = (n: { text: string }) => JSON.stringify(n.text).length + 10;
    let all = its.reduce((sum, n) => sum + size(n), 0);
    if (notes.length && (letters + all > MAX_LETTERS || notes.length + its.length > MAX_NOTES)) break;
    while (its.length > 1 && (all > MAX_LETTERS || its.length > MAX_NOTES)) all -= size(its.shift()!);
    for (const n of its) about.set(n.ref, { id: w.id, about: aboutOf(w) });
    notes.push(...its);
    letters += all;
  }
  if (!notes.length) return 0;
  const reading = await ctx.read({
    instructions: 'These are chat messages that wait for an answer from the person you work for. Write one item for each conversation: what its people want from them, in one short line, naming who. Put every note of a conversation in its one item.', notes,
  });
  const at = ctx.now().toISOString();
  const gists: Record<string, Gist> = {};
  for (const i of reading.items) {
    const w = about.get(i.refs[0]);
    if (w && !gists[w.id]) gists[w.id] = { gist: i.gist, ...(i.ask ? { ask: i.ask } : {}), ...(i.due ? { due: i.due } : {}), about: w.about, at };
  }
  for (const [id, g] of Object.entries(gists)) gistState(ctx).set(id, g);
  // The latest data, read after the wait: a refresh may have come in between.
  if (ctx.data) ctx.save({ ...ctx.data, gists: { ...ctx.data.gists, ...gists } });
  return Object.keys(gists).length;
}

export function chatActions<C, D extends Chat>(): Record<'seen' | 'summarise', ActionDef<C, D>> {
  return {
    seen: { run: (ctx, t) => markSeen(ctx, t.item, t.at ?? ctx.now()) },
    summarise: { async run(ctx) { const n = await summarise(ctx), left = unsaid(ctx.data).length; return { message: n ? `${n} summarised${left ? `, ${left} to go` : ''}` : 'Nothing to summarise' }; } },
  };
}

const HOW = `\`count\` is how many wait; of a long list the longest waiting and the newest are told, and fewer still with their words. ${WHOLE}`;

/** `app`: the chat's name, for Lysica; `own`: what else the plugin counts for her (digestOf). */
export function chatTools<C, D extends Chat>(app: string, own?: (data: D) => Record<string, unknown>): Record<'digest' | 'summarise', ToolDef<C, D>> {
  return {
    digest: { description: `Who waits for the owner in ${app}, since when, and what they wrote, over every connected account. ${HOW} Read only.`, input: z.object({}), effect: 'read', words: true, run: (all) => digestOf(all, own) },
    summarise: {
      description: `Has a separate reader put what waits in ${app} in one line each, on the owner's card too, then gives the digest. It costs a little of a Claude account's usage: only when the owner asks for a summary. ${HOW}`, input: z.object({}), effect: 'write', words: true,
      async run(all) {
        const summarised: string[] = [], failed: unknown[] = [];
        // One account whose words stay with the owner, or that no reader could read, does not cost the others theirs.
        for (const ctx of all) if (unsaid(ctx.data).length) { try { await summarise(ctx); summarised.push(ctx.instance); } catch (e) { failed.push(e); } }
        if (failed.length && !summarised.length) throw failed[0];
        const digest = digestOf(all, own);
        return { ...digest, facts: { summarised, accounts: digest.facts } };
      },
    },
  };
}
