// The owner's accounts outside Fleet as one list (E-5, ADR-031): what each is for, which of the owner's domains it is in,
// and how Fleet reaches it: through a plugin, or in a browser that keeps its login. Data only, and never a secret, only
// how things stand. It grows by new values of `reach.by` and by optional fields: a reader that meets a `by` it does not know
// (a saved workflow, W-3) shows the account as reached «another way», never as absent.
import { z } from 'zod';
import { DomainId } from './domains.ts';
import { CONNECTION_KINDS, CONNECTION_PURPOSE_MAX, CONNECTION_TITLE_MAX } from './names.ts';
import { HEALTHS, WORDS_GRANTS } from './plugin.ts';

/**
 * How an account in a browser stands, the first that applies: its computer is not in Fleet any more (`gone`), no session
 * ever had that browser (`unused`), the owner has not opened it to Lysica (`closed`), its computer is offline (`away`), a
 * session has it now (`busy`: one at a time), or she can start one there (`ready`). None of them says that anybody is
 * logged in: Fleet does not look.
 */
export const BROWSER_STATES = ['gone', 'unused', 'closed', 'away', 'busy', 'ready'] as const;
export type BrowserState = (typeof BROWSER_STATES)[number];

export const ConnectionReach = z.discriminatedUnion('by', [
  /** `words`: whose the words in it are to read (WordsGrant). `tools`: the plugin's, by the names Lysica calls. */
  z.object({ by: z.literal('plugin'), plugin: z.string(), health: z.enum(HEALTHS), words: z.enum(WORDS_GRANTS), tools: z.array(z.string()) }),
  /** `node`: that computer's name, null when it is gone. `agents`: the owner opened the browser to Lysica (ADR-010 §7). */
  z.object({ by: z.literal('browser'), nodeId: z.string(), node: z.string().nullable(), profile: z.string(), agents: z.boolean(), state: z.enum(BROWSER_STATES) }),
]);
export type ConnectionReach = z.infer<typeof ConnectionReach>;

/** One account of the owner's, whatever keeps its record. */
export const ConnectionInfo = z.object({
  id: z.string(),
  title: z.string().max(CONNECTION_TITLE_MAX),
  kind: z.enum(CONNECTION_KINDS),
  /** The id of the domain it is in, as its record has it: the owner's file may not have it any more. Null: in none. */
  domain: DomainId.nullable(),
  /** What it is for, in the owner's words; a plugin's own summary where they wrote none. */
  purpose: z.string().max(CONNECTION_PURPOSE_MAX).nullable(),
  reach: ConnectionReach,
});
export type ConnectionInfo = z.infer<typeof ConnectionInfo>;

/** Why some accounts cannot be listed now: the vault is not open, or this hub runs without plugins. */
export const CONNECTIONS_LEFT = ['vault-closed', 'plugins-off'] as const;
export type ConnectionsLeft = (typeof CONNECTIONS_LEFT)[number];

/** `GET /api/connections`. */
export const ConnectionList = z.object({
  connections: z.array(ConnectionInfo),
  /** How many accounts are in no domain of the owner's file, whatever was asked for: a list of one domain leaves them out. */
  noDomain: z.number().int().min(0),
  left: z.array(z.enum(CONNECTIONS_LEFT)),
});
export type ConnectionList = z.infer<typeof ConnectionList>;
