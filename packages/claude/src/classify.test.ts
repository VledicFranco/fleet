// Fixtures are verbatim screen reads from real Claude Code 2.1.341 (docs/spikes/tui-web, 2026-12-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen, parseUsagePanel, buildClaudeArgs, buildClaudeEnv, buildSessionSettings, projectSlug, usageFromStatusline, mergeUsage } from './index.ts';

const TRUST = `────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 /private/tmp/claude-501/s/608948910429/scratchpad/tui-proto/work-a

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source
 project, or work from your team). If not, take a moment to review what's in this folder first.

 ❯ No, exit
   Yes, I trust this folder

 enter to confirm · esc to cancel`;

const LOGIN = ` Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.
 Select login method:
 ❯ 1. Claude account with subscription · Individual, Team, or Enterprise
   2. Anthropic Console account · API usage billing`;

const ONBOARD = ` Let's get started.
 Choose the text style that looks best with your terminal
 ❯ ✔ Auto (match terminal)`;

const IDLE = ` ▐▛███▛█   Claude Code v2.1.341
▝▜██████▀  Haiku 5.5 · Claude Ultra
❯ Reply with one short sentence confirming you can see this. Do not use any tools.
⏺ Yes, I can see this.
✻ Baked for 3s · done 1:41 PM
────────────────────────────────────────────────────────────────────────────────
❯
────────────────────────────────────────────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)`;

const PERMISSION = `⏺ Write(perm-test.txt)
────────────────────────────────────────────────────────────────────────────────
 Create file
 perm-test.txt
 Do you want to create perm-test.txt?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)
   3. No
 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel`;

const USAGE = `  Settings  Status   Config   Usage   Stats
  Current week (all models)
  ████████████                                       24% used
  Resets Dec 16 at 10pm (Etc/UTC)
  Current week (Fable)
                                                     0% used
  Resets Dec 16 at 10pm (Etc/UTC)
  Usage credits
  You're out of usage credits · /usage-credits to buy more
  ←/→ to switch · esc to close`;

test('gates', () => {
  assert.equal(classifyScreen(TRUST).gate, 'trust');
  assert.equal(classifyScreen(LOGIN).gate, 'login');
  assert.equal(classifyScreen(ONBOARD).gate, 'onboarding');
  assert.equal(classifyScreen(IDLE).gate, null);
});

test('idle prompt and busy', () => {
  const c = classifyScreen(IDLE);
  assert.equal(c.idlePrompt, true);
  assert.equal(c.busy, false);
  assert.equal(classifyScreen(TRUST).idlePrompt, false);
  assert.equal(classifyScreen('✻ Crunching… (esc to interrupt)').busy, true);
});

test('permission dialog', () => {
  assert.deepEqual(classifyScreen(PERMISSION).permission, { tool: 'Write', summary: 'Do you want to create perm-test.txt?' });
});

test('usage panel parse; "out of usage credits" is not a limit', () => {
  const c = classifyScreen(USAGE);
  assert.equal(c.usagePanel, true);
  assert.equal(c.limit, null);
  assert.deepEqual(parseUsagePanel(USAGE), { sessionPct: null, sessionResetsText: null, weekPct: 24, weekResetsText: 'Dec 16 at 10pm (Etc/UTC)' });
});

test('limit notice', () => {
  assert.equal(classifyScreen(`❯ hi\n  ⎿ You've hit your weekly limit · resets Dec 16 at 10pm`).limit, "You've hit your weekly limit · resets Dec 16 at 10pm");
});

test('args/env/settings', () => {
  assert.deepEqual(buildClaudeArgs({ sessionId: 'x', resume: true, name: 'w', settingsFile: '/s.json', model: 'haiku' }), ['--resume', 'x', '-n', 'w', '--settings', '/s.json', '--model', 'haiku']);
  const env = buildClaudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDECODE: '1' }, '/acct');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/acct');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  const s = buildSessionSettings({ hookUrl: 'http://127.0.0.1:1/hook/a', statuslineUrl: 'http://127.0.0.1:1/statusline/a', secret: 'z', nodeBin: '/usr/bin/node' }) as { hooks: Record<string, Array<{ hooks: Array<{ type: string }> }>> };
  assert.equal(s.hooks.Stop[0].hooks[0].type, 'http');
  assert.equal(s.hooks.SessionStart[0].hooks[0].type, 'command');
});

test('project slug matches Claude Code', () => {
  assert.equal(projectSlug('/private/tmp/claude-501/s/608948910429/scratchpad/tui-proto/work-a'), '-private-tmp-claude-501-s-608948910429-scratchpad-tui-proto-work-a');
});

test('usage from statusline + merge', () => {
  const u = usageFromStatusline({ rate_limits: { seven_day: { used_percentage: 15, resets_at: 1797480000 } } })!;
  assert.equal(u.weekPct, 15);
  assert.equal(u.sessionPct, undefined);
  const m = mergeUsage({ observedAt: 'a', source: 'probe', sessionPct: 3, weekPct: 10 }, u);
  assert.equal(m.sessionPct, 3);
  assert.equal(m.weekPct, 15);
});
