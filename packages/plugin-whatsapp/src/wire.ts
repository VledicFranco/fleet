// What the hub half and the linked device (src/adapter/, a process of its own) say to each other: plain JSON, nothing
// else. The hub parses all it hears, since much of it began with a stranger; the device takes these as types only, for
// Node runs it without the kit.
import { z } from '@fleet/plugin-kit';

const Jid = z.string().min(3).max(200);
const Id = z.string().min(1).max(200);
/** Milliseconds since 1970. */
const Time = z.number().int().min(0).max(8.64e15);
/** A list where one odd thing costs itself and never the others. */
const each = <T>(one: z.ZodType<T>) => z.array(z.unknown())
  .transform((all) => all.flatMap((v) => { const r = one.safeParse(v); return r.success ? [r.data] : []; }));

/** The owner, as WhatsApp names them: by phone number and by the newer id that hides it (`@lid`). */
export const Me = z.object({ id: Jid, lid: Jid.optional() });
export type Me = z.infer<typeof Me>;

/** What changed of a conversation; what is absent stays as it was. */
const ChatNews = z.object({
  id: Jid,
  /** A group's subject. */
  name: z.string().max(200).optional(),
  archived: z.boolean().optional(),
  /** null: not silenced. */
  mutedUntil: Time.nullable().optional(),
});
export type ChatNews = z.infer<typeof ChatNews>;

/** `saved`: what the owner calls them. `own`: what they call themselves, which is theirs to choose. */
const PersonNews = z.object({ id: Jid, saved: z.string().max(200).optional(), own: z.string().max(200).optional() });
export type PersonNews = z.infer<typeof PersonNews>;

/** Two ids of one person. */
const Same = z.object({ lid: Jid, phone: Jid });
export type Same = z.infer<typeof Same>;

export const Said = z.object({
  chat: Jid, id: Id, at: Time, mine: z.boolean(),
  /** Who wrote it in a group. */
  by: Jid.optional(),
  text: z.string().max(2000),
  /** Whom it names, where its text says `@` and their number. */
  names: z.array(Jid).max(40).optional(),
  toMe: z.boolean().optional(), reacted: z.boolean().optional(),
});
export type Said = z.infer<typeof Said>;

/** The owner reacted to a message, or took the reaction back. */
const Reacted = z.object({ chat: Jid, id: Id, on: z.boolean() });
export type Reacted = z.infer<typeof Reacted>;

/**
 * A message rewritten, or with `text` null taken back, by `by`; null: by the owner. `now`: one of a group that names the owner
 * as it reads now, whole: when it did not before, it was never handed over.
 */
const Change = z.object({ chat: Jid, id: Id, by: Jid.nullable(), text: z.string().max(2000).nullable(), now: Said.optional() });
export type Change = z.infer<typeof Change>;

export const News = z.object({
  /** Conversations the owner deleted: applied before the rest. */
  cleared: each(Jid),
  chats: each(ChatNews), people: each(PersonNews), same: each(Same),
  messages: each(Said), reactions: each(Reacted), changes: each(Change),
  /** With this, all WhatsApp had for this device is in. */
  whole: z.boolean().optional(),
});
export type News = z.infer<typeof News>;

/**
 * Why the device stopped by itself. `unlinked`: as it was told to. `logged-out`: from the phone, or by WhatsApp.
 * `unscanned`: no phone took a code. `refused`: no code for that number. `limited`: WhatsApp restricted the number.
 * `outdated`: this version of the client is no longer taken. `replaced`: another process uses the same keys.
 * `unkept`: the hub could not keep its keys.
 */
export const Why = z.enum(['unlinked', 'logged-out', 'unscanned', 'refused', 'limited', 'outdated', 'replaced', 'unreachable', 'unkept']);
export type Why = z.infer<typeof Why>;

/** One signal key as text only the device reads; null: gone. */
const KeyRow = z.object({ type: z.string().min(1).max(60), id: z.string().max(500), value: z.string().nullable() });
export type KeyRow = z.infer<typeof KeyRow>;

export const FromDevice = z.discriminatedUnion('say', [
  z.object({ say: z.literal('qr'), text: z.string().min(1).max(1000), until: Time }),
  z.object({ say: z.literal('code'), code: z.string().min(1).max(20), until: Time }),
  /** A phone has accepted it and its keys are kept: whose it is, before any news. */
  z.object({ say: z.literal('linked'), me: Me }),
  /** Off line for now; it is trying again by itself. */
  z.object({ say: z.literal('lost') }),
  z.object({ say: z.literal('ended'), why: Why }),
  /** Told to close: everything it had has been said, and it is still linked. */
  z.object({ say: z.literal('closed') }),
  z.object({ say: z.literal('news'), news: News }),
  /** Asks for keys, and waits for `got`. */
  z.object({ say: z.literal('get'), n: z.number(), type: z.string().max(60), ids: z.array(z.string().max(500)) }),
  /** Keys to keep, and waits for `kept`: until then it does nothing that needs them kept. */
  z.object({ say: z.literal('keep'), n: z.number(), creds: z.string().optional(), keys: z.array(KeyRow) }),
]);
export type FromDevice = z.infer<typeof FromDevice>;

export type Order =
  /** Links if it is not (`creds` null), then says what is new. `whole`: what the phone sends once, after linking, was in before. */
  | { order: 'read'; how: 'qr' | 'code'; phone?: string; whole: boolean }
  /** Connects once, only to take itself off the phone's linked devices. */
  | { order: 'unlink' };

export type ToDevice =
  | { tell: 'open'; creds: string | null; /** Another server than WhatsApp's: for tests only. */ url?: string } & Order
  | { tell: 'got'; n: number; values: Record<string, string> }
  | { tell: 'kept'; n: number }
  | { tell: 'failed'; n: number }
  /** Hand over what you have, and say `closed`. */
  | { tell: 'close' };
