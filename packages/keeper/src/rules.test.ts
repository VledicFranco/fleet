import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterCrashLoop, buildEnv, childEnv, crashLoop, startAgainAfterRefusal, hubVerdict, keeperNumbers, label, releasesToDelete, restartDelay, startChain, unsupportedPlatform, validRef } from './rules.ts';

test('refs: branches, tags, shas and HEAD~n reach git; options and ranges never do', () => {
  for (const ok of ['main', 'origin/main', 'v1.2.0', 'HEAD~1', 'a'.repeat(40), 'feat/x-y_z', 'HEAD']) assert.equal(validRef(ok), true, ok);
  for (const bad of ['', '-x', 'main@{1}', '--upload-pack=evil', 'a..b', 'a b', 'x;rm', `${'a'.repeat(201)}`]) assert.equal(validRef(bad), false, bad);
});

test('at start: the committed release, the one before it, then the source checkout, each once', () => {
  assert.deepEqual(startChain('b', 'a'), ['b', 'a', null]);
  assert.deepEqual(startChain('b', null), ['b', null]);
  assert.deepEqual(startChain(null, null), [null]);
  assert.deepEqual(startChain('b', 'b'), ['b', null]);
});

test('a process that keeps dying waits longer each time, at most 30 s; three exits in two minutes is a crash loop', () => {
  assert.deepEqual([1, 2, 3, 4, 9].map(restartDelay), [1000, 2000, 4000, 8000, 30_000]);
  assert.equal(crashLoop([0, 1000, 2000], 3000), true);
  assert.equal(crashLoop([0, 1000], 3000), false);
  assert.equal(crashLoop([0, 1000, 200_000], 200_500), false, 'old exits do not count');
});

test('the hub canary: healthy, and every node the old hub had is linked to the new one', () => {
  assert.equal(hubVerdict(['n1', 'n2'], { ok: true, detail: '', nodes: ['n2', 'n1', 'n3'] }).ok, true);
  const lost = hubVerdict(['n1', 'n2'], { ok: true, detail: '', nodes: ['n1'] });
  assert.equal(lost.ok, false);
  assert.match(lost.reason, /1 of 2 node\(s\) did not reconnect/);
  assert.equal(lost.slow, false);
  const own = hubVerdict(['n1', 'n2', 'n3'], { ok: true, detail: '', nodes: ['n1'] }, ['n2', 'n3']);
  assert.deepEqual([own.ok, own.slow], [false, true], 'every missing node is restarting into its own release: wait longer');
  assert.match(own.reason, /restarting into a release of their own/);
  assert.equal(hubVerdict(['n1', 'n2', 'n3'], { ok: true, detail: '', nodes: ['n1'] }, ['n2']).slow, false, 'n3 has no excuse');
  assert.equal(hubVerdict([], { ok: false, detail: 'no answer within 5s' }).ok, false, 'no answer is a failure even with no nodes');
  assert.equal(hubVerdict([], { ok: true, detail: '' }).ok, true, 'a fleet with no node');
});

test('release cleanup keeps the three newest and every release in use', () => {
  const dirs = ['a', 'b', 'c', 'd', 'e'].map((name, i) => ({ name, mtimeMs: 100 - i }));
  assert.deepEqual(releasesToDelete(dirs, new Set()), ['d', 'e']);
  assert.deepEqual(releasesToDelete(dirs, new Set(['e'])), ['d'], 'a hub or node may go back to it');
  assert.deepEqual(releasesToDelete(dirs.slice(0, 3), new Set()), []);
  assert.equal(label(null), 'source');
  assert.equal(label('0123456789abcdef0123'), '0123456789ab');
});

test('a release that keeps dying goes back once: to the one before if it is here, else the checkout, never to it again', () => {
  const here = (r: string) => r === 'b';
  assert.deepEqual(afterCrashLoop('b', here), { run: 'b', save: { current: 'b', previous: null } });
  assert.deepEqual(afterCrashLoop('gone', here), { run: null, save: { current: null, previous: null } }, 'deleted: the checkout');
  assert.deepEqual(afterCrashLoop(null, here), { run: null, save: { current: null, previous: null } });
});

test('a build sees what git and npm need, and no credential (P-3)', () => {
  const env = buildEnv({
    PATH: '/bin', HOME: '/h', LANG: 'C', SSH_AUTH_SOCK: '/s', npm_config_cache: '/c', HTTPS_PROXY: 'http://p',
    ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', GEMINI_API_KEY: 'x', FLEET_NODE_TOKEN: 'x', FLEET_API_TOKEN: 'x',
    FLEET_OWNER_TOKEN: 'x', FLEET_HUB_PASSWORD: 'x', GITHUB_TOKEN: 'x', npm_config__authToken: 'x', NODE_OPTIONS: '--require=evil',
  });
  assert.deepEqual(Object.keys(env).sort(), ['GIT_GRAFT_FILE', 'GIT_NO_REPLACE_OBJECTS', 'GIT_TERMINAL_PROMPT', 'HOME', 'HTTPS_PROXY', 'LANG', 'PATH', 'npm_config_cache'], 'npm and the build: not even the ssh agent');
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  const git = buildEnv({ PATH: '/bin', SSH_AUTH_SOCK: '/s', GITHUB_TOKEN: 'x' }, true);
  assert.deepEqual([git.SSH_AUTH_SOCK, git.GIT_SSH_COMMAND, git.GITHUB_TOKEN], ['/s', 'ssh -o BatchMode=yes', undefined], 'git: the agent, never a prompt');
  assert.equal(buildEnv({ GIT_SSH_COMMAND: 'ssh -i k' }, true).GIT_SSH_COMMAND, 'ssh -i k');
});

test('the hub or node a keeper runs keeps its settings, never Claude\'s credentials (P-3), and knows its release', () => {
  const env = childEnv({ FLEET_NODE_TOKEN: 't', GEMINI_API_KEY: 'g', PATH: '/bin', ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x' }, 'a'.repeat(40));
  assert.deepEqual(env, { FLEET_NODE_TOKEN: 't', GEMINI_API_KEY: 'g', PATH: '/bin', FLEET_KEEPER: '1', FLEET_RELEASE: 'a'.repeat(40) });
  assert.equal(childEnv({}, null).FLEET_RELEASE, '', 'the checkout');
});

test('the hub or node a keeper runs compiles with its own release\'s tsconfig, not the checkout\'s', () => {
  assert.equal(childEnv({ TSX_TSCONFIG_PATH: '/checkout/tsconfig.json' }, 'a'.repeat(40), '/data/releases/aaa').TSX_TSCONFIG_PATH, '/data/releases/aaa/tsconfig.json');
  assert.equal(childEnv({}, null, '/checkout').TSX_TSCONFIG_PATH, '/checkout/tsconfig.json', 'the checkout, run from itself');
});

test('a node refusing to start is started again for a minute from its first refusal, then left stopped', () => {
  assert.equal(startAgainAfterRefusal(0, 0), true);
  assert.equal(startAgainAfterRefusal(0, 59_999), true, 'a node a killed keeper left stops within ~25 s');
  assert.equal(startAgainAfterRefusal(0, 60_000), false, 'bad configuration: restarting it cannot help');
});

test('fleet-keeper refuses Windows at start, saying why and where to look; macOS and Linux are fine', () => {
  assert.match(unsupportedPlatform('win32') ?? '', /does not run on Windows.*absolute junctions.*docs\/hosting\.md/);
  assert.equal(unsupportedPlatform('darwin'), null);
  assert.equal(unsupportedPlatform('linux'), null);
});


test('a watch or a port that makes no sense is said and its default holds: a typo never commits a release unwatched', () => {
  const read = (env: Record<string, string>) => { const said: string[] = []; return [keeperNumbers(env, (l) => said.push(l)), ...said]; };
  assert.deepEqual(read({}), [{ port: 7300, watchMs: 15_000 }]);
  assert.deepEqual(read({ FLEET_HUB_PORT: '7310', FLEET_KEEPER_WATCH_MS: '1000' }), [{ port: 7310, watchMs: 1000 }]);
  assert.deepEqual(read({ FLEET_HUB_PORT: '', FLEET_KEEPER_WATCH_MS: '' }), [{ port: 7300, watchMs: 15_000 }], 'an empty one is unset, not a watch of no time');
  assert.deepEqual(read({ FLEET_HUB_PORT: '73OO', FLEET_KEEPER_WATCH_MS: '15s' }), [{ port: 7300, watchMs: 15_000 },
    'FLEET_HUB_PORT=73OO is not a whole number from 0 to 65535: using the default', 'FLEET_KEEPER_WATCH_MS=15s is not a whole number of ms from 500 to 3600000: using the default']);
  // Under half a second is no watch, and past what a timer can count it ends at once.
  for (const ms of ['0', '499', '9999999999']) assert.deepEqual(read({ FLEET_KEEPER_WATCH_MS: ms })[0], { port: 7300, watchMs: 15_000 }, ms);
});
