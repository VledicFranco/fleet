// How GitHub is read (its GraphQL API): one constant query, what its answers and its refusals mean, and its shapes turned
// into the model's. A part GitHub would not show is said, never taken for an empty one.
import { AuthNeeded, linkAllowed, NeedsSetup, plain, ref, RetryAfter, z, type PluginContext } from '@fleet/plugin-kit';
import { manifest } from '../index.ts';
import type { Asked, Mine, Read, Thing } from './model.ts';

const MINUTE = 60_000;
/** GitHub gives up on a question after ten seconds, and each pull request's checks take it a while. */
const PAGE = 50;
const MAX_PAGES = 4;

/**
 * `review-requested` also finds what a team of the owner's was asked, their own work included, which is in `mine`;
 * `user-review-requested` says which named them.
 */
const LISTS = {
  asked: ['is:pr review-requested:@me -author:@me', '...thing'],
  direct: ['is:pr user-review-requested:@me', '... on PullRequest { id }'],
  mine: ['is:pr author:@me', '...thing ...state'],
  issues: ['is:issue assignee:@me', '... on Issue { id number title url updatedAt author { login } repository { nameWithOwner } }'],
} as const;
type List = keyof typeof LISTS;
const NAMES = Object.keys(LISTS) as List[];

/** Read only, and the same text each time: its only variables are the pages' cursors. */
export const QUERY = `query Waiting(${NAMES.map((n) => `$${n}: String`).join(', ')}) {
  viewer { login }
  rateLimit { cost remaining }
${NAMES.map((n) => `  ${n}: search(type: ISSUE, query: "${LISTS[n][0]} is:open archived:false sort:updated-desc", first: ${PAGE}, after: $${n}) {
    issueCount pageInfo { hasNextPage endCursor } nodes { ${LISTS[n][1]} }
  }`).join('\n')}
}
fragment thing on PullRequest { id number title url updatedAt author { login } repository { nameWithOwner viewerPermission } }
fragment state on PullRequest {
  isDraft mergeable reviewDecision reviewRequests(first: 1) { totalCount }
  latestOpinionatedReviews(first: 20, writersOnly: true) { nodes { state } } statusCheckRollup { state }
  reviews(last: 20) { totalCount nodes { author { __typename login } } }
}`;

const Page = z.object({
  issueCount: z.number(), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }), nodes: z.array(z.unknown()).nullish(),
}).nullish();
const Problem = z.object({
  type: z.string().nullish(), code: z.string().nullish(), message: z.string().nullish(), path: z.array(z.union([z.string(), z.number()])).nullish(),
  extensions: z.object({ saml_failure: z.unknown() }).nullish(),
}).catch({});
type Problem = z.infer<typeof Problem>;
const Answer = z.object({
  data: z.object({
    viewer: z.object({ login: z.string() }).nullish(), rateLimit: z.object({ cost: z.number(), remaining: z.number() }).nullish(),
    asked: Page, direct: Page, mine: Page, issues: Page,
  }).nullish(),
  errors: z.array(Problem).nullish(),
});
type Answer = z.infer<typeof Answer>;

const Node = z.object({
  id: z.string(), number: z.number(), title: z.string(), url: z.string(), updatedAt: z.iso.datetime({ offset: true }),
  author: z.object({ login: z.string() }).nullish(), repository: z.object({ nameWithOwner: z.string() }).nullish(),
});
const MineNode = Node.extend({
  repository: z.object({ nameWithOwner: z.string(), viewerPermission: z.string().nullish() }).nullish(),
  isDraft: z.boolean(), mergeable: z.string(), reviewDecision: z.string().nullish(), reviewRequests: z.object({ totalCount: z.number() }).nullish(),
  latestOpinionatedReviews: z.object({ nodes: z.array(z.object({ state: z.string() }).nullable()).nullish() }).nullish(),
  statusCheckRollup: z.object({ state: z.string() }).nullish(),
  reviews: z.object({
    totalCount: z.number(), nodes: z.array(z.object({ author: z.object({ __typename: z.string(), login: z.string() }).nullish() }).nullable()),
  }).nullish(),
});

const thingOf = (n: z.infer<typeof Node>): Thing => ({
  id: ref(n.id), number: n.number, title: plain(n.title, 300), repo: plain(n.repository?.nameWithOwner, 140), author: plain(n.author?.login, 80),
  url: n.url.length <= 2000 && linkAllowed(n.url, manifest.links) ? n.url : '', at: n.updatedAt,
});

/**
 * Whether nobody looked at it, for certain. Who answers with comments is no longer asked and decides nothing, so only their review
 * tells of them. A program's review, or the author's own answer in a thread, is nobody's look.
 */
function unseen(n: z.infer<typeof MineNode>): boolean {
  const { reviews: r, reviewRequests } = n;
  if (reviewRequests?.totalCount !== 0 || !r || r.totalCount > r.nodes.length) return false;
  return r.nodes.every((x) => x !== null && (x.author?.__typename === 'Bot' || (!!x.author && x.author.login === n.author?.login)));
}

const CHECKS: Record<string, Mine['checks']> = { SUCCESS: 'passed', FAILURE: 'failed', ERROR: 'failed', PENDING: 'running', EXPECTED: 'running' };

function mineOf(n: z.infer<typeof MineNode>, unread: boolean): Mine {
  // GitHub decides only where a branch asks for reviews; elsewhere the reviews themselves say it.
  const said = n.latestOpinionatedReviews?.nodes?.map((r) => r?.state) ?? [];
  const review = n.reviewDecision ?? (said.includes('CHANGES_REQUESTED') ? 'CHANGES_REQUESTED' : said.includes('APPROVED') ? 'APPROVED' : null);
  const permission = n.repository?.viewerPermission;
  return {
    ...thingOf(n), draft: n.isDraft, ...(permission === 'READ' || permission === 'TRIAGE' ? { mayMerge: false } : {}),
    merges: n.mergeable === 'MERGEABLE' ? 'yes' : n.mergeable === 'CONFLICTING' ? 'conflicts' : 'unknown',
    // No rule asks for a review, and nobody was asked or gave one: nobody can approve their own, so it waits for no one else.
    review: review === 'APPROVED' ? 'approved' : review === 'CHANGES_REQUESTED' ? 'changes' : review === null && unseen(n) ? 'unneeded' : 'none',
    checks: n.statusCheckRollup ? CHECKS[n.statusCheckRollup.state] ?? 'unread' : unread ? 'unread' : 'none',
  };
}

/** How long GitHub asks to be left alone: what it says, or a minute, as its documentation asks. */
function waitOf(h: Headers, now: Date): number {
  const after = Number(h.get('retry-after'));
  if (after > 0) return after * 1000;
  const reset = Number(h.get('x-ratelimit-reset'));
  return h.get('x-ratelimit-remaining') === '0' && reset > 0 ? Math.max(MINUTE, reset * 1000 - now.getTime()) : MINUTE;
}

const slowDown = (p: Problem): boolean => /^RATE_LIMIT/.test(p.type ?? '') || p.code === 'graphql_rate_limit' || /rate limit/i.test(p.message ?? '');
const forbidden = (p: Problem): boolean => ['FORBIDDEN', 'INSUFFICIENT_SCOPES'].includes(p.type ?? '');
const noSignOn = (p: Problem): boolean => p.extensions?.saml_failure === true;
const NO_LEAVE = 'This token may not read your pull requests and issues: make one with read access to Pull requests, Issues and Commit statuses';
const NO_SIGN_ON = 'An organization there asks for single sign-on: allow it for this token in GitHub\'s token settings';

/** The body as JSON; null when it is not (a proxy's page). */
async function bodyOf(res: Response): Promise<unknown> { try { return await res.json(); } catch { return null; } }

/** An answer with something in it, or the error that says why there is none. GitHub also refuses with a 200. */
async function answered(res: Response, now: Date): Promise<{ data: NonNullable<Answer['data']>; errors: Problem[] }> {
  if (res.status === 401) throw new AuthNeeded('GitHub no longer accepts this token: make a new one and paste it here');
  const body = await bodyOf(res);
  if (res.status === 403 || res.status === 429) {
    const message = z.object({ message: z.string() }).safeParse(body).data?.message ?? '';
    const limited = res.headers.has('retry-after') || res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(message);
    if (res.status === 429 || limited) throw new RetryAfter(waitOf(res.headers, now));
    if (/^required/.test(res.headers.get('x-github-sso') ?? '')) throw new NeedsSetup(NO_SIGN_ON);
    if (/not accessible by personal access token/i.test(message)) throw new NeedsSetup(NO_LEAVE);
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const parsed = Answer.safeParse(body);
  if (!parsed.success) throw new Error('GitHub answered something else');
  const { data } = parsed.data, errors = parsed.data.errors ?? [];
  if (errors.some(slowDown)) throw new RetryAfter(waitOf(res.headers, now));
  if (!data?.asked && !data?.mine && !data?.issues) {
    if (errors.length && errors.every(forbidden)) throw new NeedsSetup(errors.some(noSignOn) ? NO_SIGN_ON : NO_LEAVE);
    throw new Error('GitHub answered without data');
  }
  return { data, errors };
}

/** Whether the model says this gap by itself: a list, one of its things, or the checks of one. */
const accounted = ({ path }: Problem): boolean => {
  if (!path || path[0] === 'direct' || !NAMES.some((n) => n === path[0])) return false;
  return path.length === 1 || (path[1] === 'nodes' && (path.length === 3 || path[3] === 'statusCheckRollup'));
};

/** Keeps a thing under its id. One GitHub would not show, or this cannot read, is missing from its list's total. */
const keepIn = (into: Map<string, Thing>) => (raw: unknown): void => {
  const n = Node.safeParse(raw);
  if (n.success) into.set(ref(n.data.id), thingOf(n.data));
};

/** Everything that waits or is open, at most two hundred of each kind: in one request, unless a list is longer than a page. */
export async function read(ctx: Pick<PluginContext, 'fetch' | 'now' | 'secret' | 'log'>): Promise<Read> {
  const token = ctx.secret('token');
  if (!token) throw new AuthNeeded('It needs an access token');
  // A character no header can carry (a hidden one, pasted with it) would fail for ever as if GitHub were down.
  if (!/^[!-~]+$/.test(token)) throw new AuthNeeded('That is not an access token: copy it again from GitHub and paste it here');
  const asked = new Map<string, Thing>(), direct = new Set<string>(), mine = new Map<string, Mine>(), issues = new Map<string, Thing>();
  const total: Partial<Record<List, number>> = {};
  const cursor: Partial<Record<List, string>> = {};
  const left = new Set<List>(NAMES);
  let login = '', partial = false, sso = false;
  let noChecks = new Set<string | number>();
  const take: Record<List, (raw: unknown, i: number) => void> = {
    asked: keepIn(asked), issues: keepIn(issues),
    direct: (raw) => { const n = Node.pick({ id: true }).safeParse(raw); if (n.success) direct.add(ref(n.data.id)); },
    mine: (raw, i) => { const n = MineNode.safeParse(raw); if (n.success) mine.set(ref(n.data.id), mineOf(n.data, noChecks.has(i))); },
  };
  for (let page = 1; left.size && page <= MAX_PAGES; page++) {
    const res = await ctx.fetch('https://api.github.com/graphql', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'fleet' },
      body: JSON.stringify({ query: QUERY, variables: cursor }),
    });
    const { data, errors } = await answered(res, ctx.now());
    login = data.viewer?.login ?? login;
    sso ||= /^partial-results/.test(res.headers.get('x-github-sso') ?? '') || errors.some(noSignOn);
    partial ||= errors.some((p) => !accounted(p));
    noChecks = new Set(errors.filter((p) => p.path?.[0] === 'mine' && p.path[3] === 'statusCheckRollup').map((p) => p.path![2]));
    for (const name of [...left]) {
      const got = data[name];
      // A list that stops half way keeps what it gave: its total says that there is more. Half of who was asked says nothing.
      if (!got) { left.delete(name); if (name === 'direct') delete total.direct; continue; }
      total[name] = got.issueCount;
      (got.nodes ?? []).forEach(take[name]);
      if (got.pageInfo.hasNextPage && got.pageInfo.endCursor) cursor[name] = got.pageInfo.endCursor; else left.delete(name);
    }
    ctx.log('read', { page, cost: data.rateLimit?.cost ?? 0, remaining: data.rateLimit?.remaining ?? 0, errors: errors.length });
  }
  const list = <T>(name: List, items: T[]) => (total[name] === undefined ? null : { items, total: Math.max(total[name], items.length) });
  // Not knowing who was asked, each counts as asked of the owner: better one too many than one hidden.
  const theirs = [...asked.values()].map((t): Asked => ({ ...t, direct: total.direct === undefined || direct.has(t.id) }));
  return {
    login: plain(login, 80), asked: list('asked', theirs), mine: list('mine', [...mine.values()]), issues: list('issues', [...issues.values()]),
    partial, sso,
  };
}
