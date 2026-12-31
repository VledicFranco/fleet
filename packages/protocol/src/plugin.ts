// What a plugin shows and how the hub and the page speak about it (ADR-017): the six states everything on the canvas is
// in, a card made of a closed set of blocks, a connection (one account of one plugin) with its health, and the form that
// sets one up. Data only. The hub checks every card against these shapes before a page sees it, part by part: a link it
// refuses costs the link, an item that does not fit costs that item (counted in `more`), never the card. Shapes grow by
// optional fields, and only the blocks by new kinds (an old page, a new hub: ADR-006): a page skips a block it does not
// know, and draws a tone it does not know as `unknown`, a health as `error`.
import { z } from 'zod/v4';

/** The state of anything on the canvas. `needs-you` and `broken` ask for the owner; the rest leave them alone. */
export const Tone = z.enum(['needs-you', 'broken', 'working', 'done', 'quiet', 'unknown']);
export type Tone = z.infer<typeof Tone>;

/** A plugin's, a card's or an action's id: safe in a URL, a test id and a state key. */
export const PluginId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'lowercase letters, digits and -, starting with a letter, at most 32');
/** The same thing keeps the same id from one read, and one release, to the next. The kit's `ref` makes one from any text. */
const ItemId = z.string().min(1).max(200);
const InstanceId = z.string().min(1).max(64);
/** An icon of the page's set by name, or one path of a 24 by 24 stroke icon. */
export const IconRef = z.string().regex(/^(?:[a-z][a-z0-9-]{0,31}|[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.-]{1,1200})$/, 'an icon name or an SVG path');
/** https only, to a host of the manifest's `links`. The page writes the host beside it; nothing of Fleet's ever fetches it. */
const Href = z.string().url().max(2000).regex(/^https:\/\//i);
const When = z.string().datetime({ offset: true });
/** A moment, or a whole day (`2026-12-25`): drawn without a time, and never moved to another time zone. */
const At = z.union([When, z.string().date()]);

/** A button the owner may press on a card or an item. The hub runs it; it never sends anything to another person. */
export const CardAction = z.object({
  id: PluginId,
  label: z.string().min(1).max(40),
  icon: IconRef.optional(),
  /** The one recommended answer, drawn filled. */
  primary: z.boolean().optional(),
  /** Asked before it runs: only for what cannot be undone. */
  confirm: z.string().max(300).optional(),
  /** A link instead («Join»): the page opens it, and nothing runs on the hub. */
  href: Href.optional(),
});
export type CardAction = z.infer<typeof CardAction>;

/**
 * One line of a list. `title`, `who` and `detail` may be other people's words: plain text, always. They are a model's only on
 * the board, which is Lysica's own and says so.
 */
export const CardItem = z.object({
  /** One of its card's, whatever connection it came from: a second one with it is left out. */
  id: ItemId,
  /** The connection it came from: the page marks it, and its actions run there. Absent: the card's own. */
  instance: InstanceId.optional(),
  title: z.string().max(300),
  who: z.string().max(120).optional(),
  /** One person's words, `who`'s: several people's are several items, or one could write a line in another's name. */
  detail: z.string().max(4000).optional(),
  /** What a model made of it: drawn apart from the rest, and marked. */
  gist: z.string().max(200).optional(),
  /** When it happened or starts; the page writes it in the owner's own time zone. */
  at: At.optional(),
  /** When it ends, or the last moment to act on it. A day is included. */
  until: At.optional(),
  tone: Tone.optional(),
  /**
   * A person wrote and waits for an answer (H-22): news, not a decision. Its tone is never `needs-you`: the page counts it
   * nowhere, draws it quiet, and names who wrote on the tray's last line. Only a chat's card says it (plugin-kit, chat/card.ts).
   */
  message: z.literal(true).optional(),
  /**
   * With `message`: nobody's name is known for it, and `title` is the plugin's own word for that («A direct message») or the group's
   * name. The page names nobody by it, and counts each such line as a person of their own.
   */
  unnamed: z.literal(true).optional(),
  icon: IconRef.optional(),
  /** Opens the thing itself where it lives. */
  href: Href.optional(),
  actions: z.array(CardAction).max(4).optional(),
});
export type CardItem = z.infer<typeof CardItem>;

export const CardBlock = z.discriminatedUnion('type', [
  /** `by: 'ai'` marks words a model wrote, `at` when. */
  z.object({ type: z.literal('text'), text: z.string().max(4000), by: z.literal('ai').optional(), at: When.optional() }),
  z.object({ type: z.literal('stats'), stats: z.array(z.object({ label: z.string().max(40), value: z.string().max(40), tone: Tone.optional(), icon: IconRef.optional() })).max(6) }),
  /** `more`: how many were left out. */
  z.object({ type: z.literal('list'), title: z.string().max(80).optional(), items: z.array(CardItem).max(50), more: z.number().int().min(0).optional() }),
  z.object({ type: z.literal('meter'), label: z.string().max(40), pct: z.number().min(0).max(100), tone: Tone.optional() }),
  /** A QR code as rows of 0 and 1. This and `code` link a device: never on the board, whose cards an agent writes. */
  z.object({ type: z.literal('qr'), rows: z.array(z.string().regex(/^[01]+$/).max(180)).min(21).max(180), caption: z.string().max(200).optional(), until: When.optional() }),
  /** A code the owner types somewhere else. Past `until`, or with the hub out of reach, the page covers it, as a QR code. */
  z.object({ type: z.literal('code'), code: z.string().max(40), caption: z.string().max(200).optional(), until: When.optional() }),
]);
export type CardBlock = z.infer<typeof CardBlock>;

/**
 * What a plugin returns for one card. What waits for the owner is its items with the tone `needs-you`, always in `blocks`,
 * also when a face draws the card: the badge counts them and the tray lists them. A `needs-you` card with no such item
 * waits itself, and its `headline` says why. People who wrote are none of them: their items say `message`, and are quiet.
 */
export const CardDraft = z.object({
  /** Unique among the cards of its `instance`. */
  id: PluginId,
  /** The connection it is about. Absent: the plugin's own card, over all of them; each item then names its own. */
  instance: InstanceId.optional(),
  /** Which of the plugin's own faces draws it (its `./web` half); without one the blocks are drawn. */
  kind: PluginId.optional(),
  title: z.string().min(1).max(120),
  icon: IconRef.optional(),
  tone: Tone,
  /** The one line shown before the owner zooms in. Never a model's words. */
  headline: z.string().max(200).optional(),
  blocks: z.array(CardBlock).max(12),
  /** What was read and what was not, counted by code: «214 messages in 9 channels». */
  coverage: z.string().max(300).optional(),
  actions: z.array(CardAction).max(6).optional(),
  /** For the plugin's own face: plain JSON, at most 64 KiB, with no address in it (links are items' and actions', where the hub checks them). Another shape is another `kind`: an old page has the old face. */
  data: z.unknown().optional(),
  size: z.enum(['s', 'm', 'l']).optional(),
  /** When what it shows was read. Absent, the hub fills it in: its connection's last read, or the oldest of all of them. */
  at: When.optional(),
});
export type CardDraft = z.infer<typeof CardDraft>;

/** `off`: the owner switched it off. `setup`: it cannot run as configured. `auth`: the login has to be renewed. */
export const HEALTHS = ['off', 'setup', 'starting', 'ok', 'stale', 'auth', 'error'] as const;
export const Health = z.enum(HEALTHS);
export type Health = z.infer<typeof Health>;

/** A card as the page gets it. `at` null: never read. */
export const PluginCard = CardDraft.extend({ at: When.nullable() });
export type PluginCard = z.infer<typeof PluginCard>;

/** One field of the form that connects an account. A `secret` goes to the vault and is never sent back. */
export const ConfigField = z.object({
  name: z.string().regex(/^[a-z][A-Za-z0-9_]{0,31}$/),
  label: z.string().max(60),
  help: z.string().max(600).optional(),
  /** `accept`: a statement the owner must tick. */
  kind: z.enum(['text', 'secret', 'choice', 'toggle', 'number', 'accept']),
  required: z.boolean().optional(),
  placeholder: z.string().max(120).optional(),
  options: z.array(z.object({ value: z.string(), label: z.string().max(80) })).optional(),
  initial: z.union([z.string(), z.number(), z.boolean()]).optional(),
  /** Shown only while another field has this value. */
  when: z.object({ field: z.string(), is: z.union([z.string(), z.boolean()]) }).optional(),
  /** Where the owner gets it. */
  link: z.object({ label: z.string().max(60), href: Href }).optional(),
});
export type ConfigField = z.infer<typeof ConfigField>;

/** `write`: the tool changes something, if only on Fleet's own canvas; the hub gates and audits it as a write of hers. */
export type ToolEffect = 'read' | 'write';

/** A plugin as the page lists it. */
export interface PluginInfo {
  title: string; icon: string; summary: string;
  /** One connection per account (several), or exactly one that is always there. */
  multiple: boolean;
  /** Where its cards stand on the canvas: `life`, or Lysica's `board`. */
  place: 'life' | 'board';
  fields: ConfigField[];
  /** It can log in on the provider's own page (OAuth): the owner first registers this page's address with /oauth there. */
  oauth: boolean;
  /** What Lysica may call, and whether the result can carry other people's words. */
  tools: Array<{ name: string; description: string; effect: ToolEffect; words: boolean }>;
}

/**
 * How far the words other people wrote in an account may go. `kept`: to the owner's own screen. `summary`: also to a reader
 * with no tools, on the owner's Claude account, when the owner or Lysica asks. `lysica`: also to Lysica herself.
 */
export const WORDS_GRANTS = ['kept', 'summary', 'lysica'] as const;
export type WordsGrant = (typeof WORDS_GRANTS)[number];

/** One connection: an account of a plugin. Never a secret, only which ones are set. */
export interface PluginInstance {
  id: string; title: string;
  enabled: boolean;
  /** `kept` until the owner opens it. */
  words: WordsGrant;
  health: Health;
  /** Why, in words for the owner. */
  detail: string | null;
  at: string | null; nextAt: string | null;
  config: Record<string, unknown>;
  secrets: string[];
  /** The owner's domain it is in, by its id in their file (E-5). Absent: in none. */
  domain?: string;
  /** What the owner wrote it is for. Absent: nothing, and Lysica reads the plugin's own summary. */
  purpose?: string;
}

/**
 * One plugin with its connections and cards. `info` null: this release does not have it (a rollback, a plugin taken out)
 * and its connections are still here, so all the owner can do is remove them, and end their access at the provider.
 */
export interface PluginState { id: string; info: PluginInfo | null; instances: PluginInstance[]; cards: PluginCard[] }

/** One of Lysica's tools as the hub lists it for her MCP server (GET /api/plugins/tools). */
export interface PluginTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** How long the hub lets it run. */
  timeoutMs?: number;
}
/**
 * What the hub answers when she calls one (POST /api/plugins/tools/<name>): text the hub wrote, facts and words told apart.
 * Her server hands it on as it is, so how it reads never waits for a node's release.
 */
export interface PluginToolAnswer { result: string }
