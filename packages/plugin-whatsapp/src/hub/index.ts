// WhatsApp's hub half: keeps one linked device open, links it through a card the first time, and draws who waits. What the
// device says becomes the book (book.ts), the book the card.
import { AuthNeeded, definePlugin, NeedsSetup, z, type Live, type PluginContext, type ToolDef } from '@fleet/plugin-kit';
import { chatActions, chatTools, decided } from '@fleet/plugin-kit/chat';
import { manifest } from '../index.ts';
import type { News, Order, Why } from '../wire.ts';
import { chatOf, emptyBook, take } from './book.ts';
import { cardOf, Data, qrRows, UNLINKED } from './cards.ts';
import { BookShelf, KeyRing, type Whose } from './keep.ts';
import { openLink } from './link.ts';

const Config = z.object({ accept: z.literal(true), how: z.enum(['qr', 'code']).default('qr'), phone: z.string().optional() });
export type Config = z.infer<typeof Config>;
type Ctx = PluginContext<Config, Data>;

/** A phone number as WhatsApp wants it: the country code and the rest, digits only. Null: it cannot be one. */
export function digits(phone: string | undefined): string | null {
  const typed = (phone ?? '').replace(/[\s().\-/]/g, '').replace(/^(\+|00)/, '');
  return /^[1-9]\d{7,14}$/.test(typed) ? typed : null;
}

function orderOf(config: Config, whole: boolean): Order {
  if (config.how === 'qr') return { order: 'read', how: 'qr', whole };
  const phone = digits(config.phone);
  if (!phone) throw new NeedsSetup('That is not a whole phone number: write it with its country code, such as +1 555 010 0123');
  return { order: 'read', how: 'code', phone, whole };
}

/** Why the device stopped, as the hub and the owner read it. */
export function errorOf(why: Why): Error {
  switch (why) {
    case 'logged-out': return new AuthNeeded('WhatsApp unlinked Fleet, or you did on your phone: press Reconnect to link it again');
    case 'unscanned': return new AuthNeeded('No phone took the code: press Reconnect for a new one');
    case 'refused': return new NeedsSetup('WhatsApp gives no code for that number: check it, or choose to scan a code instead');
    case 'limited': return new NeedsSetup('WhatsApp has limited this number for now: open WhatsApp on your phone to see why');
    case 'outdated': return new NeedsSetup('WhatsApp no longer takes this version of the link: it needs a newer Fleet');
    case 'unlinked': case 'replaced': case 'unreachable': case 'unkept': return new Error(`the linked device stopped: ${why}`);
  }
}

async function listen(ctx: Ctx, live: Live): Promise<() => Promise<void>> {
  const keys = new KeyRing(ctx), shelf = new BookShelf(ctx);
  let whose: Whose | null = shelf.owner();
  // Linked anew, the phone sends the last days again: what was said in between is not in the book.
  if (whose?.read && keys.identity() === null) { whose = { ...whose, read: false }; shelf.own(whose); }
  const order = orderOf(ctx.config, whose?.read ?? false);
  let book = shelf.load();
  /** The card from the book, with what the owner decided. */
  const draw = () => ctx.save({ ...chatOf(book, whose?.me ?? null, ctx.now(), decided(ctx)), phase: whose?.read ? 'read' : 'reading' });
  const iso = (ms: number) => new Date(ms).toISOString();

  const linked = (me: Whose['me']) => {
    if (whose && whose.me.id !== me.id) { shelf.wipe(); book = emptyBook(); whose = null; }
    const first = whose === null;
    whose = { me, read: whose?.read ?? false };
    shelf.own(whose);
    if (first) ctx.log('linked');
    draw();
  };
  const heard = (news: News) => {
    shelf.save(book, take(book, news, ctx.now()));
    if (news.whole && whose && !whose.read) { whose = { ...whose, read: true }; shelf.own(whose); }
    if (news.messages.length) ctx.log('news', { messages: news.messages.length });
    if (ctx.data?.phase !== 'linking') draw();
    // Only now is what the card says true.
    if (news.whole) live.ok();
  };
  const ended = (why: Why) => {
    if (why === 'logged-out') keys.wipe();
    if (ctx.data?.phase === 'linking') ctx.save(UNLINKED);
    live.ended(errorOf(why));
  };

  if (keys.identity() === null) ctx.save(UNLINKED);
  return openLink(ctx, keys, order, {
    over: () => live.ended(new Error('the linked device stopped')),
    said: (m) => {
      const at = ctx.now().toISOString();
      switch (m.say) {
        case 'qr': ctx.save({ ...UNLINKED, pair: { kind: 'qr', rows: qrRows(m.text), at, until: iso(m.until) } }); break;
        case 'code': ctx.save({ ...UNLINKED, pair: { kind: 'code', code: m.code, at, until: iso(m.until) } }); break;
        case 'linked': linked(m.me); break;
        case 'lost': live.lost('WhatsApp is out of reach: Fleet keeps trying'); break;
        case 'news': heard(m.news); break;
        case 'ended': ended(m.why); break;
      }
    },
  });
}

/** Takes Fleet off the phone's linked devices. Nothing to do when it was never linked. */
async function unlink(ctx: Ctx): Promise<void> {
  const keys = new KeyRing(ctx);
  if (keys.identity() === null) return;
  const how = await new Promise<Why | null>((done) => {
    ctx.signal.addEventListener('abort', () => done(null), { once: true });
    openLink(ctx, keys, { order: 'unlink' }, { said: (m) => { if (m.say === 'ended') done(m.why); }, over: () => done(null) });
  });
  ctx.log(how === 'unlinked' ? 'taken off the phone' : 'still on the phone: the owner can remove it there');
}

/** Lysica too hears «nobody waits» only when that was read: until the last days are in, an account is one not read. */
const onceRead = (tool: ToolDef<Config, Data>): ToolDef<Config, Data> => ({
  ...tool,
  run: (all, input) => tool.run(all.map((c) => (c.data?.phase === 'read' ? c : (Object.create(c, { data: { value: null } }) as typeof c))), input),
});
const { digest, summarise } = chatTools<Config, Data>('WhatsApp');

export default definePlugin<Config, Data>({
  manifest, config: Config, data: Data,
  // It listens, and is never asked to refresh.
  everyMs: 3_600_000,
  listen, removed: unlink,
  cards: (all, { now }) => all.map((c) => cardOf(c, now)),
  tools: { digest: onceRead(digest), summarise: onceRead(summarise) },
  actions: chatActions(),
});
