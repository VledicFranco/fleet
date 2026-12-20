// The stand-in for GitHub alone: the questions its plugin asks (searches by alias, fragments, pages), two accounts, and
// how it refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { github } from './github.ts';
import { world, type Answer } from './provider.ts';

const provider = github(world(() => new Date('2026-12-19T10:00:00Z')));
const HEADERS = { authorization: 'Bearer anything', 'user-agent': 'a-test' };
interface Options { variables?: object; headers?: Record<string, string>; method?: string; path?: string }
const ask = async (query: string, o: Options = {}): Promise<Answer> => provider.answer({
  url: new URL(`https://api.github.com${o.path ?? '/graphql'}`), method: o.method ?? 'POST', headers: o.headers ?? HEADERS,
  body: JSON.stringify({ query, variables: o.variables ?? {} }),
});
interface Page { issueCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<Record<string, unknown>> }
const data = async (...a: Parameters<typeof ask>) => ((await ask(...a)).body as { data: Record<string, unknown> }).data;
const refused = async (query: string) => ((await ask(query)).body as { data?: unknown; errors: Array<{ type?: string; message: string }> });

const PAGE = 'issueCount pageInfo { hasNextPage endCursor }';
const QUESTION = `query Waiting($mine: String) {
  viewer { login }
  rateLimit { cost remaining resetAt }
  asked: search(type: ISSUE, query: "is:pr review-requested:@me -author:@me is:open archived:false sort:updated-desc", first: 50) { ${PAGE} nodes { ...thing } }
  mine: search(type: ISSUE, query: "is:pr author:@me is:open archived:false sort:updated-desc", first: 50, after: $mine) {
    ${PAGE} nodes { ...thing ...state }
  }
  issues: search(type: ISSUE, query: "is:issue assignee:@me is:open archived:false sort:updated-desc", first: 50) {
    ${PAGE} nodes { ...thing ... on Issue { number title } }
  }
}
fragment state on PullRequest {
  isDraft mergeable reviewDecision reviewRequests(first: 1) { totalCount }
  latestOpinionatedReviews(first: 20, writersOnly: true) { nodes { state } } statusCheckRollup { state }
}
fragment thing on PullRequest { id number title url updatedAt author { login } repository { nameWithOwner viewerPermission } }`;

test('a believable week: two reviews, five pull requests in different states, four issues', async () => {
  const d = await data(QUESTION) as { viewer: { login: string }; asked: Page; mine: Page; issues: Page };
  assert.deepEqual(d.viewer, { login: 'sam-quillfern' });
  assert.deepEqual([d.asked.issueCount, d.mine.issueCount, d.issues.issueCount], [2, 5, 4]);
  assert.deepEqual(Object.keys(d.asked.nodes[0]), ['id', 'number', 'title', 'url', 'updatedAt', 'author', 'repository'], 'only what was asked for');
  assert.deepEqual(Object.keys(d.issues.nodes[0]), ['number', 'title'], 'a fragment on another type gives nothing');
  assert.deepEqual(
    d.mine.nodes.map((n) => [n.reviewDecision, n.mergeable, n.statusCheckRollup]),
    [
      [null, 'MERGEABLE', { state: 'PENDING' }], ['APPROVED', 'MERGEABLE', { state: 'SUCCESS' }], ['REVIEW_REQUIRED', 'MERGEABLE', { state: 'FAILURE' }],
      [null, 'MERGEABLE', { state: 'SUCCESS' }], ['APPROVED', 'MERGEABLE', { state: 'SUCCESS' }],
    ],
  );
  assert.deepEqual(
    d.mine.nodes.map((n) => [(n.reviewRequests as { totalCount: number }).totalCount, (n.repository as { viewerPermission: string }).viewerPermission]),
    [[0, 'ADMIN'], [0, 'WRITE'], [1, 'WRITE'], [0, 'ADMIN'], [0, 'READ']], 'one waits for nobody, one is for others to merge',
  );
  for (const n of [...d.asked.nodes, ...d.mine.nodes]) assert.match(String(n.updatedAt), /^2026-12-1\dT\d\d:\d\d:00Z$/);
  assert.deepEqual(await data(QUESTION), d, 'asked again, it says the same');
});

test('a token with «other» in it is another account', async () => {
  const d = await data(QUESTION, { headers: { ...HEADERS, authorization: 'Bearer the-other-one' } }) as { viewer: { login: string }; mine: Page };
  assert.equal(d.viewer.login, 'sam-fernhollow');
  assert.deepEqual(d.mine.nodes.map((n) => [n.reviewDecision, n.mergeable]), [['CHANGES_REQUESTED', 'CONFLICTING']]);
});

test('a search comes page by page, and after the last page comes nothing', async () => {
  const q = `query($after: String) {
    search(type: ISSUE, query: "is:issue assignee:@me", first: 3, after: $after) { ${PAGE} nodes { ... on Issue { number } } }
  }`;
  const page = async (after?: string | null) => (await data(q, { variables: { after } })).search as Page;
  const one = await page(), two = await page(one.pageInfo.endCursor), three = await page(two.pageInfo.endCursor);
  assert.deepEqual([one, two, three].map((p) => [p.issueCount, p.nodes.length, p.pageInfo.hasNextPage]), [[4, 3, true], [4, 1, false], [4, 0, false]]);
  assert.equal(new Set([...one.nodes, ...two.nodes].map((n) => n.number)).size, 4);
});

test('a review asked of a team finds the work of its own members too, unless it is left out', async () => {
  const found = async (query: string) => {
    const d = await data(`{ search(type: ISSUE, query: "${query}", first: 9) { nodes { ... on PullRequest { number } } } }`);
    return (d.search as Page).nodes.map((n) => n.number);
  };
  assert.deepEqual(await found('is:pr review-requested:@me'), [212, 198, 58]);
  assert.deepEqual(await found('is:pr review-requested:@me -author:@me'), [212, 58]);
  assert.deepEqual(await found('is:pr user-review-requested:@me'), [212, 58]);
});

test('no token, no user agent, another address and a question that is not one are refused as GitHub refuses them', async () => {
  for (const authorization of ['', 'Bearer ', 'Bearer']) {
    const a = await ask(QUESTION, { headers: { ...HEADERS, authorization } });
    assert.deepEqual([a.status, (a.body as { message: string }).message], [401, 'Bad credentials']);
  }
  assert.equal((await ask(QUESTION, { headers: { authorization: 'Bearer x' } })).status, 403);
  assert.equal((await ask(QUESTION, { path: '/user' })).status, 404);
  assert.equal((await ask(QUESTION, { method: 'GET' })).status, 404);
  assert.equal((await provider.answer({ url: new URL('https://api.github.com/graphql'), method: 'POST', headers: HEADERS, body: 'not json' })).status, 400);
  assert.equal((await ask('{ viewer { login } }')).status ?? 200, 200);
  assert.match((await refused('{ viewer { shoeSize } }')).errors[0].message, /^Field 'shoeSize' doesn't exist on type 'User'$/);
  assert.match((await refused('{ viewer { login }')).errors[0].message, /^Parse error/);
  assert.match((await refused('{ viewer }')).errors[0].message, /must have selections/);
  assert.equal((await refused('{ search(type: ISSUE, query: "is:pr") { issueCount } }')).errors[0].type, 'MISSING_PAGINATION_BOUNDARIES');
  assert.equal((await refused('{ search(type: ISSUE, query: "is:pr", first: 500) { issueCount } }')).errors[0].type, 'EXCESSIVE_PAGINATION');
  assert.equal((await refused('mutation { addStar(input: 1) { clientMutationId } }')).errors[0].type, 'FORBIDDEN', 'its token can only read');
});

test('its login over, its limit reached (with a 200 and the time it ends) and its being down look like GitHub\'s', () => {
  const asked = { url: new URL('https://api.github.com/graphql'), method: 'POST', headers: HEADERS, body: '' };
  assert.equal(provider.fails!('auth', asked)!.status, 401);
  assert.equal(provider.fails!('down', asked)!.status, 502);
  const slow = provider.fails!('slow', asked)!;
  assert.equal(slow.status, undefined);
  assert.equal((slow.body as { errors: Array<{ type: string }> }).errors[0].type, 'RATE_LIMITED');
  assert.deepEqual(
    [slow.headers!['x-ratelimit-remaining'], Number(slow.headers!['x-ratelimit-reset']) >= Date.parse('2026-12-19T10:00:00Z') / 1000], ['0', true],
  );
});
