import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClaudeEnv, isDefaultConfigDir } from './launch.ts';

test('per-account config dirs are passed as CLAUDE_CONFIG_DIR; credentials-bearing env is stripped', () => {
  const env = buildClaudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'y', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/elsewhere' }, '/data/accounts/acc_1', {}, '/home/me');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/data/accounts/acc_1');
  assert.equal(env.PATH, '/bin');
  for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDECODE']) assert.equal(env[k], undefined);
});

test('the default ~/.claude dir runs with CLAUDE_CONFIG_DIR unset (its login is keyed to the unset variable)', () => {
  assert.equal(isDefaultConfigDir('/home/me/.claude/', '/home/me'), true);
  assert.equal(isDefaultConfigDir('/home/me/.claude-work', '/home/me'), false);
  const env = buildClaudeEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/home/me/.claude' }, '/home/me/.claude', {}, '/home/me');
  assert.equal('CLAUDE_CONFIG_DIR' in env, false);
});
