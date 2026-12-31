// Wire messages. Node<->hub over /ws/node, browser<->hub over /ws. JSON text frames; terminal output
// travels in binary frames (see frames.ts).
import { z } from 'zod';
import { AccountInfo, NodeInfo, SessionInfo, FleetEvent, PendingPermission, Suggestion, SessionRole, SessionBrowser, SpawnId, VaultName, type WorkdirItem, type WorktreeFate } from './model.ts';
import type { DecisionCard } from './cards.ts';
import type { Rules } from './rules.ts';
import type { DomainBrief } from './domains.ts';
import { PICTURE_ID, PICTURE_MAX, PICTURE_PIECE, PICTURES_MAX } from './pictures.ts';
import { VIEW_KEY_MAX, VIEW_TEXT_MAX } from './view.ts';
import type { PluginState } from './plugin.ts';
import { WORDS_AT_ONCE, WORDS_LIVE, type MoreWords } from './words.ts';
import { ResourcesMessage } from './resources.ts';
import { PresenceMessage } from './presence.ts';
import type { ReleaseChanges } from './keeper.ts';

/** What a watched browser shows (`view.state`, node->hub and hub->page). */
export const ViewState = z.object({
  t: z.literal('view.state'), sessionId: z.string(), open: z.boolean(),
  url: z.string().max(2048).optional(), title: z.string().max(300).optional(), tabs: z.number().int().min(0).optional(),
});
export type ViewState = z.infer<typeof ViewState>;

/** The owner's hand in the picture (`ViewInput` of view.ts, checked): a place is a share of the page, 0 to 1. */
const Share = z.number().min(0).max(1);
export const ViewInputMsg = z.discriminatedUnion('k', [
  z.object({ k: z.enum(['move', 'down', 'up']), x: Share, y: Share, button: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional() }),
  z.object({ k: z.literal('wheel'), x: Share, y: Share, dx: z.number().min(-10000).max(10000), dy: z.number().min(-10000).max(10000) }),
  z.object({ k: z.literal('key'), down: z.boolean(), key: z.string().min(1).max(VIEW_KEY_MAX) }),
  z.object({ k: z.literal('text'), text: z.string().min(1).max(VIEW_TEXT_MAX) }),
  z.object({ k: z.literal('go'), to: z.enum(['back', 'forward', 'reload']) }),
]);

// ---------------------------------------------------------------- node -> hub
export const NodeHello = z.object({
  t: z.literal('hello'),
  protocol: z.number(),
  nodeId: z.string(),
  name: z.string(),
  hostname: z.string(),
  os: z.string(),
  version: z.string(),
  claudeVersion: z.string().nullable(),
  roots: z.array(z.string()),
  /** ADR-006: the release this daemon runs (null: a source checkout) and whether fleet-keeper runs it. Older nodes omit both. */
  release: z.string().nullable().optional(),
  keeper: z.boolean().optional(),
  /**
   * N-7: it understands SpawnParams.worktree and its git can make one (2.31 or newer). An older node omits it: it would drop
   * that field and use the shared folder. `worktreesRefusal`: why not, from a node that understands it but cannot (git
   * missing or too old), read once as it starts.
   */
  worktrees: z.boolean().optional(),
  worktreesRefusal: z.string().optional(),
  /**
   * It keeps the question whether to trust a folder for the owner (A-23): it types the supervisor's keys and prompts (`by`) only where its
   * screen lets them, and says yes after a handoff only for a session seen past that question, in that start alone. An older node omits it.
   */
  guardsTrust: z.boolean().optional(),
  /** To a question of Claude's own (`CHOOSES`) it types no option for any answer, and Esc for a no. An older node omits it, and looks for the no among the options' words. */
  dismissesQuestions: z.boolean().optional(),
  /**
   * It gives every session a browser, shows it (`view.sub`, picture frames, `view.state`), lets the owner hold it and a
   * session join another's (ADR-040). An older node omits it: it is sent none of those, and a `join` is refused.
   */
  views: z.boolean().optional(),
  /** It takes the owner's pictures and types messages with them (`session.picture`, `session.pictured`, ADR-044). An older node omits it: it is sent none. */
  pictures: z.boolean().optional(),
});
export const NodeToHub = z.discriminatedUnion('t', [
  NodeHello,
  z.object({ t: z.literal('inventory'), accounts: z.array(AccountInfo), sessions: z.array(SessionInfo),
    /** N-7: the `spawnId`s of spawns still under way (git is making their worktree): in no session yet, not failed either. */
    starting: z.array(SpawnId).optional() }),
  z.object({ t: z.literal('account'), account: AccountInfo }),
  z.object({ t: z.literal('account.removed'), accountId: z.string() }),
  z.object({ t: z.literal('session'), session: SessionInfo }),
  z.object({ t: z.literal('session.removed'), sessionId: z.string() }),
  z.object({ t: z.literal('event'), event: FleetEvent.omit({ id: true }) }),
  ResourcesMessage,
  PresenceMessage,
  /**
   * `ownerError`, with a refusal only: the same refusal with words a repository may have written (git's own line, a
   * folder's name in full), which the hub gives the owner alone; `error` then says it in Fleet's words, for anyone who
   * asked, the supervisor too (N-7, ADR-025). An older hub drops it and answers with `error`.
   */
  /**
   * What the browser a watched session works in shows (W-2), sent as it changes while somebody watches: whether it is
   * open, and of the tab in front the address and title, which a page wrote: the hub passes them to the owner's page
   * alone, never to the supervisor. `tabs`: how many are open.
   */
  ViewState,
  z.object({ t: z.literal('rpc.result'), id: z.number(), ok: z.boolean(), result: z.unknown().optional(), error: z.string().optional(), ownerError: z.string().optional() }),
  /**
   * Claude Code (re)started Lysica's conversation and holds its first prompt for a moment: what must she know to go on
   * (A-17)? The hub answers `digest` with the same `id`. `source` is the SessionStart hook's; `idleSeconds`, how long ago
   * her last reply was, comes only with a conversation that still has its context. Sent only to a hub whose `welcome` said
   * it answers.
   */
  z.object({ t: z.literal('digest.ask'), id: z.number(), sessionId: z.string(), source: z.string(), idleSeconds: z.number().nonnegative().optional() }),
  /**
   * What Claude writes in a worker's running turn (ADR-043), as it comes: the hub keeps it in memory alone, until its turn ends or it is filed as
   * a `hook.MessageDisplay` event, and passes it to the owner's pages alone. Sent only to a hub whose `welcome` said it shows it, and whole again
   * (`from: 0`) after each welcome.
   */
  z.object({ t: z.literal('words'), sessionId: z.string(), said: z.array(z.object({
    id: z.string().min(1).max(100), at: z.string().max(40), from: z.number().int().min(0), text: z.string().max(WORDS_LIVE), cut: z.boolean().optional(), lost: z.boolean().optional(), stopped: z.boolean().optional(),
  })).min(1).max(WORDS_AT_ONCE) }),
]);
export type NodeToHub = z.infer<typeof NodeToHub>;
export type DigestAsk = Extract<NodeToHub, { t: 'digest.ask' }>;

// ---------------------------------------------------------------- hub -> node
/**
 * How long the hub waits for a spawn that makes a git worktree (N-7): a large repository's checkout takes a while. Longer
 * than all the node's git calls together, so a node that gives up says why before the hub stops listening.
 */
export const WORKTREE_SPAWN_MS = 240_000;

/**
 * How long the hub waits for the forget of a session that has a worktree (N-7, ADR-025). The node answers once it has
 * decided whether the worktree goes: a few git calls that only read, under one limit of its own that is shorter than this.
 * Git removes it after the answer, and the event `session.worktree` says how that went.
 */
export const WORKTREE_FORGET_MS = 60_000;

export const SpawnParams = z.object({
  accountId: z.string(),
  cwd: z.string(),
  /** Run it in a new git worktree of the repository `cwd` is in (N-7). Sent only to a node whose hello has `worktrees`. */
  worktree: z.boolean().optional(),
  name: z.string().optional(),
  model: z.string().optional(),
  permissionMode: z.string().optional(),
  role: SessionRole.default('worker'),
  prompt: z.string().optional(),
  autoRotate: z.boolean().optional(),
  grant: z.enum(['observe', 'drive']).optional(),
  appendSystemPrompt: z.string().optional(),
  /** When set, the session gets the `fleet` MCP server (supervisor sessions). */
  mcp: z.object({ hubUrl: z.string(), apiToken: z.string() }).optional(),
  cols: z.number().optional(),
  rows: z.number().optional(),
  /** A browser for the session: the node adds `@playwright/mcp` with this profile (ADR-010). */
  browser: SessionBrowser.optional(),
  /**
   * A random id for this one spawn: the page's own, which starts at most one session (POST /api/sessions), else the hub's,
   * sent with a named browser profile (ADR-010 §7), a worktree, and every spawn of the supervisor's (V-4: its budget records the
   * worker by it). The node keeps it in the session's SessionInfo, so a session from a spawn that got no answer is matched
   * to whoever asked for it, its chooser and its budget alone.
   */
  spawnId: SpawnId.optional(),
  /**
   * Whose start this is, where it is the supervisor's, with or without a `prompt`: her words are typed only into a prompt box the
   * node sees (A-23, as in `session.submit`), and the node lets her start into no browser the owner has held (ADR-040 §6).
   */
  by: z.literal('supervisor').optional(),
  /**
   * Vault secrets granted to the session (ADR-010): the node puts `token` and the vault's URL, built from the hub
   * address the node itself reaches (FLEET_HUB_URL), in the session's environment (FLEET_VAULT_TOKEN, FLEET_VAULT_URL),
   * keeps the grant for resumes, and names the secrets in its system prompt.
   */
  vault: z.object({ token: z.string(), names: z.array(VaultName).min(1) }).optional(),
});
export type SpawnParams = z.infer<typeof SpawnParams>;

/**
 * What a session is restarted with when the hub has newer values than its first start (ADR-008): the charter, the
 * `fleet` MCP server (hub URL and API token) and the model (null: Claude's default). Omitted fields keep what it had.
 */
export const Relaunch = {
  appendSystemPrompt: z.string().optional(),
  mcp: z.object({ hubUrl: z.string(), apiToken: z.string() }).optional(),
  model: z.string().nullable().optional(),
};

/** The mark a page gives a message of the owner's (POST /api/sessions/:id/prompt), by which it is typed once however often it is sent. */
export const MessageMark = z.string().min(1).max(64);

/** A picture's id (pictures.ts), which is also its file's name: nothing else may ever name one. */
export const PictureId = z.string().regex(PICTURE_ID);

export const RpcMethods = {
  'session.spawn': SpawnParams,
  'session.kill': z.object({ sessionId: z.string() }),
  'session.forget': z.object({ sessionId: z.string() }),
  'session.trust': z.object({ sessionId: z.string() }),
  /**
   * `by`: whose keys these are, set by the hub from the credential, where they are the supervisor's: the node looks at its screen first and
   * may refuse them (A-23, hers.ts). `asked`: the question the hub judged them by; none: it knew of none. An older node drops both, and types them.
   */
  'session.input': z.object({ sessionId: z.string(), data: z.string(), by: z.literal('supervisor').optional(), asked: PendingPermission.optional() }),
  /**
   * `wait: false`: where another prompt of Fleet's is on its way into the session, refused at once with nothing typed, never held for its
   * turn (10 s at most otherwise): for a sender whose right to prompt it was judged as it was sent and may lapse meanwhile (the supervisor's,
   * a task's retry), whose next send is judged again. A node before it drops the field and waits as for any.
   * `by`: whose words these are, where they are the supervisor's, a suggestion of hers that the owner accepts included: typed only into a prompt
   * box the node sees (A-23). An older node drops it, and types them where any prompt goes.
   * `alone`: Fleet's own words for the worker of a task the owner filed: with nobody else's, as the supervisor's, though held to nothing else that hers
   * are. Refused where the prompt box holds any, and no Enter once somebody typed there (`reason`). An older node drops it too.
   */
  'session.submit': z.object({ sessionId: z.string(), text: z.string(), wait: z.boolean().optional(), by: z.literal('supervisor').optional(), alone: z.boolean().optional() }),
  /**
   * A note of Fleet's own, typed as session.submit types a prompt, but only into the empty prompt box of an idle session, which the node
   * reads off the screen as it types: else it types nothing and answers why. A method of its own, not an option of session.submit: a node
   * of an older release answers «unknown method» and types nothing, where it would drop an option it does not know and type anyway.
   * A task's brief that its worker was never told goes in so too. `wait` (false: keys that may still show are not waited for), `by` and `alone`, as in
   * session.submit: a node from before them drops them, and types into an empty box alone all the same.
   */
  'session.note': z.object({ sessionId: z.string(), text: z.string(), wait: z.boolean().optional(), by: z.literal('supervisor').optional(), alone: z.boolean().optional() }),
  /**
   * A message with a mark: typed as session.submit types a prompt, once for each mark, however often it is sent; sent again it answers what
   * became of the first. Without `text` it only asks that, and types nothing. `age`: how long ago it was first sent (ms): keys typed into
   * the terminal since refuse it. A method of its own, as session.note is: a node of an older release types nothing for it.
   */
  'session.marked': z.object({ sessionId: z.string(), mark: MessageMark, age: z.number().min(0), text: z.string().optional() }),
  /**
   * A piece of a picture of the owner's (ADR-044), in base64, from its byte `from` on: a piece that does not begin where the node has got to
   * is dropped, and the answer says where that is. Whole, the node looks at its bytes itself (its size, its id, what they are) and keeps it with the session.
   */
  'session.picture': z.object({ sessionId: z.string(), id: PictureId, size: z.number().int().min(1).max(PICTURE_MAX), from: z.number().int().min(0), data: z.string().max(Math.ceil(PICTURE_PIECE / 3) * 4) }),
  /**
   * A message with a mark and with pictures the node has: typed once for each mark, as session.marked does, whose question without `text` tells
   * of these too. A method of its own: a node of an older release types nothing for it, where it would drop the pictures and type the words.
   */
  'session.pictured': z.object({ sessionId: z.string(), mark: MessageMark, age: z.number().min(0), text: z.string(), pictures: z.array(PictureId).min(1).max(PICTURES_MAX) }),
  'session.interrupt': z.object({ sessionId: z.string() }),
  /** `asked`: the question the answer was given to. The node refuses it when the session asks something else by now, or nothing. */
  'session.answer': z.object({ sessionId: z.string(), choice: z.number().int().min(1).max(9), asked: PendingPermission.optional() }),
  'session.resize': z.object({ sessionId: z.string(), cols: z.number().int().min(20).max(500), rows: z.number().int().min(5).max(200) }),
  'session.snapshot': z.object({ sessionId: z.string() }),
  'session.screen': z.object({ sessionId: z.string(), scrollback: z.boolean().optional() }),
  /**
   * The owner takes the browser a session works in, or hands it back (W-2, ADR-040): while held, that session's browser
   * tools, and those of every session that joined it, wait. It ends by itself VIEW_HOLD_IDLE_MS after the owner's last move.
   */
  'browser.hold': z.object({ sessionId: z.string(), on: z.boolean() }),
  /** What the tab in front of a session's browser holds, as text (ADR-040): for the supervisor, who reads it as outside words. */
  'browser.look': z.object({ sessionId: z.string() }),
  /** Move a session to another account on its node, resuming its conversation; the Relaunch fields as for revive. */
  'session.handoff': z.object({ sessionId: z.string(), toAccountId: z.string() }).extend(Relaunch),
  /** Start an exited worker or supervisor session again on its own account, resuming its conversation (ADR-008). */
  'session.revive': z.object({ sessionId: z.string() }).extend(Relaunch),
  'session.update': z.object({ sessionId: z.string(), autoRotate: z.boolean().optional(), grant: z.enum(['observe', 'drive']).optional() }),
  'account.create': z.object({ name: z.string().min(1).max(64), adoptConfigDir: z.string().optional() }),
  'account.login': z.object({ accountId: z.string() }),
  'account.refresh': z.object({ accountId: z.string() }),
  'account.probe': z.object({ accountId: z.string() }),
  'account.remove': z.object({ accountId: z.string() }),
  /**
   * One answer to one text, from a hidden session with no tools at all (ADR-017 §10), on the account's usage. A node from
   * before it answers "unknown method", and one on Windows refuses (daemon/account-book.ts of the node says why): no summary there, and nothing else
   * changes.
   */
  'account.read': z.object({ accountId: z.string(), text: z.string().min(1).max(60_000), model: z.string().max(100).optional() }),
  'workdirs.list': z.object({ query: z.string().optional() }),
  /**
   * The folder a session would run in: inside the node's roots, symlinks resolved (the one-writer-per-folder rule compares
   * these). `repository`: also the main checkout of the repository a worktree from it would be made in (N-7), or the
   * refusal a spawn with `worktree: true` would get; asked only of a node whose `hello` has `worktrees`.
   */
  'workdirs.resolve': z.object({ cwd: z.string().min(1).max(1000), repository: z.boolean().optional() }),
  /**
   * A task's done-check (A-4): does `path`, relative to the session's folder and inside it, exist (and hold `contains`)?
   * With `since` (an ISO time on the node's clock), was it changed at or after it? Read-only.
   */
  'session.check': z.object({ sessionId: z.string(), path: z.string().min(1).max(500), contains: z.string().min(1).max(200).optional(), since: z.string().optional() }),
  /**
   * ADR-006: restart into `release` once no session is mid-turn or typed in for `humanActiveMs` (waiting at most
   * `drainMs`) and the keeper says yes; the keeper then canaries it and rolls it back on failure.
   */
  'node.update': z.object({ release: z.string().regex(/^[0-9a-f]{40}$/), drainMs: z.number().int().positive().optional(), humanActiveMs: z.number().int().nonnegative().optional() }),
} as const;
export type RpcMethod = keyof typeof RpcMethods;
export type RpcParams<M extends RpcMethod> = z.infer<(typeof RpcMethods)[M]>;

export interface RpcResults {
  'session.spawn': SessionInfo;
  'session.kill': { ok: true };
  /**
   * `worktree`, for a session that had one (N-7, ADR-025): `removing` (git removes it after this answer) or `kept`, with
   * the reason (`removed`: its folder was already gone). An older node never sends it.
   */
  'session.forget': { ok: true; worktree?: WorktreeFate };
  'session.trust': { ok: true };
  'session.input': { ok: true };
  /**
   * `queued`: not to be sent again. It was typed while Claude works, which reads it when it is done; or a question opened before its
   * Enter, which then waits for the answer, or its box shows the supervisor's words in shell mode, where it waits until they are cleared
   * (if it can never be pressed, the event `session.submit.undelivered` says so). `cut`: to be sent again. A handoff takes the claude that
   * had it away, whether that one had taken it or not (a node before this field never says it). Neither: nothing says it was taken. `reason`: why Fleet pressed no further Enter, where somebody typed there behind the supervisor's words or Fleet's own (F12), and nothing says that Claude has it, or
   * that a question of Claude Code's own came over the box as it was typed, which does not show it: anybody's words, to be sent again once that is answered. Where
   * the node saw an Enter of theirs send both while Claude works, it is `queued`. `pictures`: the size of each picture that went with it, in bytes (session.pictured).
   */
  'session.submit': { accepted: boolean; queued?: true; cut?: true; reason?: string; pictures?: number[] };
  'session.note': { accepted: boolean; queued?: true; cut?: true; reason?: string };
  /**
   * The answer of session.submit; `refused`: nothing was typed, and why; `unknown`: the node ended with the message in its hands, or cannot
   * read which ones it had, so nobody can tell; null: it never had one with this mark (asked without `text` alone).
   */
  'session.marked': RpcResults['session.submit'] | { refused: string } | { unknown: true } | null;
  /** `got`: how much of it the node has; `done`: it is whole and kept. */
  'session.picture': { got: number; done: boolean };
  'session.pictured': NonNullable<RpcResults['session.marked']>;
  'session.interrupt': { ok: true };
  'session.answer': { ok: true };
  'session.resize': { ok: true };
  'session.snapshot': TermSnapshot;
  'session.screen': { text: string };
  'browser.hold': { held: boolean };
  /** `open: false`: no browser runs. Else the tab in front: its address, title and its content as an accessibility tree, cut at 20,000 characters (`cut`). */
  'browser.look': { open: boolean; url?: string; title?: string; text?: string; cut?: boolean; tabs?: number };
  'session.handoff': SessionInfo;
  'session.revive': SessionInfo;
  'session.update': SessionInfo;
  'account.create': AccountInfo;
  'account.login': SessionInfo;
  'account.refresh': AccountInfo;
  'account.probe': AccountInfo;
  'account.remove': { ok: true };
  'account.read': { answer: string };
  'workdirs.list': { dirs: string[]; items: WorkdirItem[] };
  'workdirs.resolve': { cwd: string; repository?: string };
  'session.check': { exists: boolean; bytes: number | null; contains: boolean | null; fresh: boolean | null; refused: string | null };
  /** started: the update is under way (its progress comes as node.update.* events); false: why not (already on it). */
  'node.update': { started: boolean; reason?: string };
}

export interface TermSnapshot { sessionId: string; seq: number; cols: number; rows: number; data: string }

export const HubToNode = z.discriminatedUnion('t', [
  // `release`: what the hub runs (ADR-006), null from a checkout; a node drops an update to any other (older hubs omit it).
  // `digest`: it answers `digest.ask`, and reads a supervisor's long prompt's `whole` (older hubs omit it: they are
  // neither asked nor sent it, which they would record).
  // `words`: it shows Claude's words as they come (ADR-043; older hubs omit it: they are sent none, and no `hook.MessageDisplay` event but what was filed for the hub before them).
  z.object({ t: z.literal('welcome'), hubVersion: z.string(), release: z.string().nullable().optional(), digest: z.boolean().optional(), words: z.boolean().optional() }),
  z.object({ t: z.literal('rpc'), id: z.number(), method: z.string(), params: z.unknown() }),
  z.object({ t: z.literal('term.sub'), sessionId: z.string() }),
  z.object({ t: z.literal('term.unsub'), sessionId: z.string() }),
  /**
   * Somebody watches a session's browser, or the last one left (W-2): between the two the node sends `view.state` and
   * picture frames of the tab in front, each new one in place of one not yet sent. `view.input`: the owner's hand, which
   * the node obeys only while the owner holds that browser (`browser.hold`). Sent only to a node whose hello has `views`.
   */
  z.object({ t: z.literal('view.sub'), sessionId: z.string() }),
  z.object({ t: z.literal('view.unsub'), sessionId: z.string() }),
  z.object({ t: z.literal('view.input'), sessionId: z.string(), ev: ViewInputMsg }),
  /** The answer to `digest.ask`: the text Claude Code adds to her conversation, or null for nothing (A-17). */
  z.object({ t: z.literal('digest'), id: z.number(), text: z.string().nullable() }),
]);
export type HubToNode = z.infer<typeof HubToNode>;

// ---------------------------------------------------------------- browser <-> hub
export const BrowserToHub = z.discriminatedUnion('t', [
  z.object({ t: z.literal('attach'), sessionId: z.string() }),
  z.object({ t: z.literal('detach'), sessionId: z.string() }),
  z.object({ t: z.literal('input'), sessionId: z.string(), data: z.string() }),
  z.object({ t: z.literal('resize'), sessionId: z.string(), cols: z.number().int(), rows: z.number().int() }),
  /** Watch a session's browser, stop watching it, and the owner's hand in it while they hold it (W-2, ADR-040). */
  z.object({ t: z.literal('view.attach'), sessionId: z.string() }),
  z.object({ t: z.literal('view.detach'), sessionId: z.string() }),
  z.object({ t: z.literal('view.input'), sessionId: z.string(), ev: ViewInputMsg }),
  /** Answered with `pong` on the same socket: a page cannot see the pings below it, and an answer over http says nothing of this socket. */
  z.object({ t: z.literal('ping') }),
]);
export type BrowserToHub = z.infer<typeof BrowserToHub>;

/** One node's part in a rollout (ADR-006). */
export interface RolloutNode { nodeId: string; name: string; state: 'pending' | 'updating' | 'done' | 'failed' | 'skipped'; detail?: string }

/** Moving every node to the hub's release, one at a time, the node with the least to lose first. */
export interface Rollout { release: string; state: 'running' | 'done' | 'failed'; startedAt: string; nodes: RolloutNode[] }

/**
 * What the hub runs (ADR-006): its release (null: a source checkout), whether fleet-keeper runs it, whether a release is
 * under way, the release branch (what a release defaults to, and all the supervisor may release), whether the owner lets
 * the supervisor release at all (off by default), and the last rollout.
 */
export interface HubInfo {
  release: string | null; keeper: boolean; releasing: boolean; branch: string; supervisor: boolean; rollout: Rollout | null;
  /** The id of the web UI build the hub serves (`dist/build.json`); a page whose own id differs offers to reload (never when either is unknown). */
  web?: string | null;
  /** What the release it runs brought over the one before; null when it is not known, absent from older hubs. */
  changes?: ReleaseChanges | null;
}

export interface FleetState {
  nodes: NodeInfo[];
  accounts: AccountInfo[];
  sessions: SessionInfo[];
  events: FleetEvent[];
  suggestions: Suggestion[];
  /** The domains the owner described, in their order, without DEFAULT_DOMAIN (ADR-021). Absent or empty: none. */
  domains?: DomainBrief[];
  /** Absent from hubs that predate releases. */
  hub?: HubInfo;
}

export type HubToBrowser =
  | ({ t: 'fleet' } & FleetState)
  | { t: 'node'; node: NodeInfo }
  | { t: 'account'; account: AccountInfo }
  | { t: 'account.removed'; accountId: string }
  | { t: 'session'; session: SessionInfo }
  | { t: 'session.removed'; sessionId: string }
  | { t: 'event'; event: FleetEvent }
  | { t: 'suggestion'; suggestion: Suggestion }
  | { t: 'hub'; hub: HubInfo }
  /** Every plugin with its connections and cards (ADR-017), on connect. Only a browser gets it, as the next one. */
  | { t: 'plugins'; plugins: PluginState[] }
  /** One plugin changed: it replaces what the page had of it. */
  | { t: 'plugin'; plugin: PluginState }
  /** The decision cards a page shows (H-9), on connect: the open ones, and those whose asker has not heard the answer yet. Only a browser gets it. */
  | { t: 'cards'; cards: DecisionCard[] }
  /** A card was asked, ended, or its asker heard how: it replaces what the page had of it; one neither open nor waiting to be told goes. */
  | { t: 'card'; card: DecisionCard }
  /** The owner's standing rules and those offered to them (H-10), on connect and whole again at each change. Only a browser gets it. */
  | ({ t: 'rules' } & Rules)
  | ({ t: 'term.snapshot' } & TermSnapshot)
  /** Its terminal is not there, or (`keys`) what the owner typed in it may not have arrived (its node was away, went away, did not answer in time or refused it); a hub from before `keys` leaves it out. */
  | { t: 'term.error'; sessionId: string; message: string; keys?: true }
  /** Keys typed after those of a `keys` error did arrive: that is over. */
  | { t: 'term.typed'; sessionId: string }
  /** What a watched browser shows, and why it cannot be watched (W-2). Picture frames come as binary (view.ts). Only a browser gets them. */
  | ViewState
  /** What Claude writes in running turns (ADR-043), on connect all there is of it, then what comes of it. Only a browser gets it. */
  | { t: 'words'; said: Array<{ sessionId: string; said: MoreWords[] }> }
  | { t: 'view.error'; sessionId: string; message: string }
  | { t: 'error'; message: string }
  | { t: 'pong' };
