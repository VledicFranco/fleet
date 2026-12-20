// A stand-in for GitHub's GraphQL API (POST https://api.github.com/graphql): it reads the question as GitHub does (names,
// arguments, variables, fragments), answers with only what was asked for, page by page, and refuses as GitHub refuses. The
// people, the repositories and the work in it are invented. A token with «other» in it is a second account.
import type { Answer, Asked, Provider, World } from './provider.ts';

const DOCS = 'https://docs.github.com/graphql';
const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, 'Z');

// ------------------------------------------------------------ the made-up work
type Value = string | number | boolean | null | Value[] | ((args: Args) => Value) | { [field: string]: Value };
/** Something a search finds: what can be searched for, and the thing itself. */
interface Found { is: string[]; updatedAt: string; node: { [field: string]: Value } }
interface Account { login: string; found: Found[] }

const thing = (kind: 'PullRequest' | 'Issue', repo: string, number: number, title: string, author: string, updatedAt: Date) => ({
  __typename: kind, id: `${kind === 'Issue' ? 'I' : 'PR'}_${Buffer.from(`${repo}#${number}`).toString('base64url')}`,
  number, title, state: 'OPEN', updatedAt: iso(updatedAt), url: `https://github.com/${repo}/${kind === 'Issue' ? 'issues' : 'pull'}/${number}`,
  author: { __typename: 'User', login: author }, repository: { __typename: 'Repository', nameWithOwner: repo, viewerPermission: 'WRITE' },
});

interface State {
  draft?: boolean;
  /** How many are asked to review it and have not. */
  asked?: number;
  /** What the owner may do in its repository; the others are ones they can write to. */
  may?: 'ADMIN' | 'READ';
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  decision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  checks?: 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | null;
}
/** One person's decision, where there is one: what counts of the reviews is all of them. */
const reviewed = ({ decision }: State) => {
  const nodes = decision === 'APPROVED' || decision === 'CHANGES_REQUESTED'
    ? [{ __typename: 'PullRequestReview', state: decision, author: { __typename: 'User', login: 'ines-quillfern' } }] : [];
  return { __typename: 'PullRequestReviewConnection', totalCount: nodes.length, nodes };
};
const pull = (is: string[], t: ReturnType<typeof thing>, s: State = {}): Found => ({
  is: ['is:pr', 'is:open', 'archived:false', ...is], updatedAt: t.updatedAt,
  node: {
    ...t, repository: { ...t.repository, viewerPermission: s.may ?? 'WRITE' },
    isDraft: s.draft ?? false, mergeable: s.mergeable ?? 'MERGEABLE', reviewDecision: s.decision ?? null,
    reviewRequests: { __typename: 'ReviewRequestConnection', totalCount: s.asked ?? (s.decision === 'REVIEW_REQUIRED' ? 1 : 0) },
    latestOpinionatedReviews: reviewed(s), reviews: reviewed(s),
    statusCheckRollup: s.checks ? { __typename: 'StatusCheckRollup', state: s.checks } : null,
  },
});
const issue = (node: ReturnType<typeof thing>): Found => ({ is: ['is:issue', 'is:open', 'archived:false', 'assignee:@me'], updatedAt: node.updatedAt, node });

const ASKED = ['review-requested:@me', 'user-review-requested:@me'];
const MINE = ['author:@me'];
/** The owner is in a team that is asked about everything in some repositories, their own work too. */
const TEAM = 'review-requested:@me';

/** What it says when a question took it more than ten seconds. */
const TIMED_OUT = 'We couldn\'t respond to your request in time. Sorry about that. '
  + 'Please try resubmitting your request and contact us if the problem persists.';

/** Nothing here changes from one minute to the next: a change is news to who reads it. */
function accounts(w: World): Record<'first' | 'other', Account> {
  const app = 'quillfern/orchard-app', pump = 'quillfern/pump-control', house = 'sam-quillfern/house', choir = 'fernhollow/choir-site';
  return {
    first: { login: 'sam-quillfern', found: [
      pull(
        ASKED, thing('PullRequest', app, 212, 'Show the harvest calendar week by week', 'nils-quillfern', w.at(-1, '15:20')),
        { decision: 'REVIEW_REQUIRED', checks: 'SUCCESS' },
      ),
      pull(
        ASKED, thing('PullRequest', pump, 58, 'Try again when the pump is offline', 'ines-quillfern', w.at(-2, '09:45')),
        { decision: 'REVIEW_REQUIRED', checks: 'PENDING' },
      ),
      pull(
        MINE, thing('PullRequest', app, 205, 'Sort the seed orders by supplier', 'sam-quillfern', w.at(-1, '17:05')),
        { decision: 'APPROVED', checks: 'SUCCESS' },
      ),
      pull(
        [...MINE, TEAM], thing('PullRequest', app, 198, 'Move the price list to the new importer', 'sam-quillfern', w.at(-1, '11:30')),
        { decision: 'REVIEW_REQUIRED', checks: 'FAILURE' },
      ),
      pull(
        MINE, thing('PullRequest', house, 14, 'Meal plan: remember what the children liked', 'sam-quillfern', w.at(-1, '20:10')),
        { checks: 'PENDING', may: 'ADMIN' },
      ),
      // Nobody else works there: no review is needed, and none can come.
      pull(
        MINE, thing('PullRequest', house, 12, 'Remind us of the bins the evening before', 'sam-quillfern', w.at(-2, '21:20')),
        { checks: 'SUCCESS', may: 'ADMIN' },
      ),
      // Somebody else's project, for its own people to merge.
      pull(
        MINE, thing('PullRequest', choir, 22, 'Fix the link to the rehearsal plan', 'sam-quillfern', w.at(-5, '18:00')),
        { decision: 'APPROVED', checks: 'SUCCESS', may: 'READ' },
      ),
      issue(thing('Issue', app, 187, 'The invoice is wrong when a crate comes back', 'tomas-quillfern', w.at(-1, '14:00'))),
      issue(thing('Issue', pump, 61, 'Write down how to restart the pump by hand', 'ines-quillfern', w.at(-3, '10:15'))),
      issue(thing('Issue', app, 176, 'Upgrade the map before spring', 'nils-quillfern', w.at(-5, '16:40'))),
      issue(thing('Issue', house, 9, 'Boiler check: collect three quotes', 'sam-quillfern', w.at(-6, '19:30'))),
    ] },
    other: { login: 'sam-fernhollow', found: [
      pull(
        ASKED, thing('PullRequest', choir, 31, 'Put the spring concert on the front page', 'ada-fernhollow', w.at(-1, '18:30')),
        { decision: 'REVIEW_REQUIRED', checks: 'SUCCESS' },
      ),
      pull(
        MINE, thing('PullRequest', choir, 27, 'Print the song sheets two to a page', 'sam-fernhollow', w.at(-4, '21:00')),
        { decision: 'CHANGES_REQUESTED', checks: 'SUCCESS', mergeable: 'CONFLICTING' },
      ),
      issue(thing('Issue', choir, 25, 'The sign-up form forgets the voice part', 'ada-fernhollow', w.at(-2, '12:20'))),
    ] },
  };
}

// ------------------------------------------------------------ the question, as GitHub reads one
type Args = Record<string, unknown>;
type Part = { field: string; as: string; args: Record<string, Arg>; inside: Part[] | null } | { on: string; inside: Part[] } | { spread: string };
type Arg = { value: unknown } | { variable: string };
/** An `errors` entry: GitHub sends these with a 200. */
class Refused extends Error { constructor(message: string, readonly more: object = {}) { super(message); } }

/** One operation and its fragments. Enough of the language for a read: no directives, no lists or objects as arguments. */
function parse(text: string): { kind: string; parts: Part[]; fragments: Map<string, { on: string; inside: Part[] }> } {
  const tokens = text.replace(/#.*$/gm, '').match(/"(?:[^"\\]|\\.)*"|\.\.\.|-?\d+|\$?\w+|[^\s,]/g) ?? [];
  let i = 0;
  const wrong = () => new Refused(`Parse error on ${JSON.stringify(tokens[i] ?? 'end of file')}`);
  const eat = (t: string): void => { if (tokens[i] !== t) throw wrong(); i++; };
  const name = (): string => { if (!/^[A-Za-z_]\w*$/.test(tokens[i] ?? '')) throw wrong(); return tokens[i++]; };
  const arg = (): Arg => {
    const t = tokens[i++] ?? '';
    if (t.startsWith('$')) return { variable: t.slice(1) };
    return { value: /^["\d-]/.test(t) ? JSON.parse(t) : t === 'true' ? true : t === 'false' ? false : t === 'null' ? null : t };
  };
  const inside = (): Part[] => {
    const parts: Part[] = [];
    eat('{');
    while (tokens[i] !== '}') {
      if (tokens[i] === '...') {
        i++;
        if (tokens[i] === 'on') { i++; parts.push({ on: name(), inside: inside() }); } else parts.push({ spread: name() });
        continue;
      }
      const first = name();
      const field = tokens[i] === ':' ? (i++, name()) : first;
      const args: Record<string, Arg> = {};
      if (tokens[i] === '(') { i++; while (tokens[i] !== ')') { const a = name(); eat(':'); args[a] = arg(); } i++; }
      parts.push({ field, as: first, args, inside: tokens[i] === '{' ? inside() : null });
    }
    i++;
    if (!parts.length) throw wrong();
    return parts;
  };
  const fragments = new Map<string, { on: string; inside: Part[] }>();
  let kind = 'query', parts: Part[] | null = null;
  while (i < tokens.length) {
    if (tokens[i] === 'fragment') { i++; const of = name(); eat('on'); fragments.set(of, { on: name(), inside: inside() }); continue; }
    if (tokens[i] !== '{') { kind = name(); while (i < tokens.length && tokens[i] !== '{') i++; } // its name and its variables
    parts = inside();
  }
  if (!parts) throw wrong();
  return { kind, parts, fragments };
}

/** What was asked for of `value`, and nothing more. */
function pick(value: Value, parts: Part[] | null, q: ReturnType<typeof parse>, variables: Args): Value {
  if (Array.isArray(value)) return value.map((v) => pick(v, parts, q, variables));
  if (value === null || typeof value !== 'object') return value;
  const type = String(value.__typename);
  if (!parts) throw new Refused(`Field must have selections (returns ${type} but has no selections)`, { extensions: { code: 'selectionMismatch' } });
  const out: { [field: string]: Value } = {};
  for (const p of parts) {
    if (!('field' in p)) {
      const f = 'spread' in p ? q.fragments.get(p.spread) : p;
      if (!f) throw new Refused(`Fragment ${'spread' in p ? p.spread : ''} was used, but not defined`, { extensions: { code: 'useAndDefineFragment' } });
      if (f.on === type) Object.assign(out, pick(value, f.inside, q, variables));
      continue;
    }
    const unknown = { extensions: { code: 'undefinedField', typeName: type, fieldName: p.field } };
    if (!Object.hasOwn(value, p.field)) throw new Refused(`Field '${p.field}' doesn't exist on type '${type}'`, unknown);
    const args = Object.fromEntries(Object.entries(p.args).map(([k, a]) => [k, 'variable' in a ? variables[a.variable] ?? null : a.value]));
    const v = value[p.field];
    out[p.as] = pick(typeof v === 'function' ? v(args) : v, p.inside, q, variables);
  }
  return out;
}

/** Search: what carries every word asked for and none with a minus before it, newest first, a page at a time. */
function search(found: readonly Found[], args: Args): Value {
  const first = Number(args.first ?? 0);
  const none = 'You must provide a `first` or `last` value to properly paginate the `search` connection.';
  if (!first) throw new Refused(none, { type: 'MISSING_PAGINATION_BOUNDARIES' });
  const tooMany = `Requesting ${first} records on the \`search\` connection exceeds the \`first\` limit of 100 records.`;
  if (first > 100) throw new Refused(tooMany, { type: 'EXCESSIVE_PAGINATION' });
  const words = String(args.query).split(/\s+/).filter((x) => x && x !== 'sort:updated-desc');
  const fits = (f: Found) => words.every((x) => (x.startsWith('-') ? !f.is.includes(x.slice(1)) : f.is.includes(x)));
  const all = found.filter(fits).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const from = Number(/^cursor:(\d+)$/.exec(Buffer.from(String(args.after ?? ''), 'base64').toString())?.[1] ?? 0);
  const page = all.slice(from, from + first);
  return {
    __typename: 'SearchResultItemConnection', issueCount: all.length, nodes: page.map((f) => f.node),
    pageInfo: {
      __typename: 'PageInfo', hasNextPage: from + page.length < all.length,
      endCursor: page.length ? Buffer.from(`cursor:${from + page.length}`).toString('base64') : null,
    },
  };
}

// ------------------------------------------------------------ the service
const LIMIT = 5000;
const HOUR = 3_600_000;

export const github = (w: World): Provider => {
  const resets = () => Math.ceil(w.now().getTime() / HOUR) * 3600;
  const limits = (remaining: number) => ({
    'x-ratelimit-limit': String(LIMIT), 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-used': String(LIMIT - remaining),
    'x-ratelimit-reset': String(resets()), 'x-ratelimit-resource': 'graphql',
  });
  const noAgent = 'Request forbidden by administrative rules. Please make sure your request has a User-Agent header';
  const plainly = (status: number, message: string): Answer => ({ status, body: { message, documentation_url: DOCS, status: String(status) } });
  const badCredentials = plainly(401, 'Bad credentials');

  const answer = ({ url, method, headers, body }: Asked): Answer => {
    if (url.pathname !== '/graphql' || method !== 'POST') return plainly(404, 'Not Found');
    if (!headers['user-agent']) return { status: 403, body: noAgent };
    const token = /^(?:bearer|token)\s+(\S+)$/i.exec(headers.authorization ?? '')?.[1];
    if (!token) return badCredentials;
    let asked: { query?: unknown; variables?: Args | null };
    try { asked = JSON.parse(body) as typeof asked; } catch { return plainly(400, 'Problems parsing JSON'); }
    const me = accounts(w)[token.includes('other') ? 'other' : 'first'];
    try {
      const q = parse(String(asked.query ?? ''));
      // The token can only read.
      if (q.kind !== 'query') throw new Refused('Resource not accessible by personal access token', { type: 'FORBIDDEN', extensions: { saml_failure: false } });
      const root: Value = {
        __typename: 'Query', viewer: { __typename: 'User', login: me.login }, search: (args: Args) => search(me.found, args),
        rateLimit: { __typename: 'RateLimit', limit: LIMIT, cost: 1, used: 1, remaining: LIMIT - 1, resetAt: iso(new Date(resets() * 1000)) },
      };
      return { headers: limits(LIMIT - 1), body: { data: pick(root, q.parts, q, asked.variables ?? {}) } };
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return { headers: limits(LIMIT - 1), body: { errors: [{ message: e.message, ...e.more }] } };
    }
  };

  return {
    name: 'github', hosts: ['api.github.com'], answer,
    seeds: [{ plugin: 'github', title: 'GitHub', values: { token: 'stand-in-seed' } }],
    fails: (mode) => (mode === 'auth' ? badCredentials
      // Its own limit is said with a 200.
      : mode === 'slow' ? { headers: limits(0), body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }] } }
        : { status: 502, body: { message: TIMED_OUT } }),
  };
};
