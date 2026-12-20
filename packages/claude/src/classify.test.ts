// The classifier against the screens in fixtures/<version>/: one <screen>.txt per screen, and an expected.json that says
// where the screens come from and what the classifier must answer for each, in full: a field it does not list must be
// neutral, so a screen that starts to match a second rule fails. Then this package's small rules (arguments, usage).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyScreen, parseUsagePanel, buildClaudeArgs, buildClaudeEnv, buildSessionSettings, projectSlug, usageFromStatusline, mergeUsage, RECORDED_VERSIONS, type ParsedUsage, type ScreenClass } from './index.ts';

interface Expected {
  /** `capture`: the terminal's own text, from a real run. `transcribed`: typed over from a picture, so never proof of a version. */
  source: 'capture' | 'transcribed';
  /** Where, when, on which system. */
  from: string;
  /** `fragment`: not the whole screen; its `note` says what is missing or unknown. `usage`: what parseUsagePanel answers. */
  screens: Record<string, { expect: Partial<ScreenClass>; usage?: ParsedUsage; fragment?: boolean; note?: string }>;
}

const NEUTRAL: ScreenClass = { gate: null, trust: null, idlePrompt: false, busy: false, permission: null, limit: null, usagePanel: false, loginUrl: null, loginSuccess: false };
/** What a version must have on record before Fleet says it knows it. Not busy or limit: hooks report those first. */
const REQUIRED = ['trust', 'onboarding', 'login', 'idle', 'permission', 'usage'];

const ROOT = new URL('../fixtures/', import.meta.url);
const read = (file: string): string => fs.readFileSync(new URL(file, ROOT), 'utf8').replace(/\r\n/g, '\n');
/** A screen as the node reads it: without the file's last line break. */
const screen = (version: string, name: string): string => read(`${version}/${name}.txt`).replace(/\n$/, '');
const versions = new Map(fs.readdirSync(ROOT).sort().map((v) => [v, JSON.parse(read(`${v}/expected.json`)) as Expected]));

for (const [version, { source, from, screens }] of versions) {
  test(`${version} · says where it comes from, and every screen has its expectation`, () => {
    assert.ok(source === 'capture' || source === 'transcribed', `fixtures/${version}/expected.json: source is "capture" or "transcribed", not ${JSON.stringify(source)}`);
    assert.ok(from, `fixtures/${version}/expected.json: "from" says where, when and on which system`);
    const files = fs.readdirSync(new URL(`${version}/`, ROOT)).filter((f) => f !== 'expected.json');
    const none = (names: string[], what: string) => assert.equal(names.length, 0, `fixtures/${version}: ${what}: ${names.join(', ')}`);
    none(files.filter((f) => !f.endsWith('.txt') || !(f.slice(0, -4) in screens)), 'files that expected.json does not list');
    none(Object.keys(screens).filter((s) => !files.includes(`${s}.txt`)), 'screens in expected.json with no .txt');
    none(Object.keys(screens).filter((s) => screens[s].fragment && !screens[s].note), 'fragments whose note does not say what is missing');
  });
  for (const [name, { expect, usage }] of Object.entries(screens)) {
    test(`${version} · ${name}`, () => {
      const text = screen(version, name);
      const same = (got: unknown, want: unknown, what: string) => assert.deepEqual(got, want, `fixtures/${version}/${name}.txt: ${what}\n  answers ${JSON.stringify(got)}\n  expected ${JSON.stringify(want)}`);
      same(classifyScreen(text), { ...NEUTRAL, ...expect }, 'classifyScreen');
      same(parseUsagePanel(text), usage ?? null, 'parseUsagePanel');
    });
  }
}

test('a version is recorded only with a capture of every required screen', () => {
  for (const v of RECORDED_VERSIONS) {
    const e = versions.get(v);
    assert.ok(e, `RECORDED_VERSIONS lists ${v}, but there is no fixtures/${v}/`);
    assert.equal(e.source, 'capture', `RECORDED_VERSIONS lists ${v}, whose screens are ${e.source}: only a capture proves a version`);
    const missing = REQUIRED.filter((s) => !(s in e.screens));
    assert.equal(missing.length, 0, `RECORDED_VERSIONS lists ${v}, but fixtures/${v}/ lacks: ${missing.join(', ')}`);
    // 2.1.341 was recorded before whole screens were asked for: its excerpts stand, and no other version may follow it.
    const cut = v === '2.1.341' ? [] : REQUIRED.filter((s) => e.screens[s].fragment);
    assert.equal(cut.length, 0, `RECORDED_VERSIONS lists ${v}, but of these it has only fragments: ${cut.join(', ')}`);
  }
});

test('the trust question is a gate only as a dialog, whichever option is selected', () => {
  assert.equal(classifyScreen(screen('2.1.341', 'idle').replace('⏺ Yes, I can see this.', screen('2.1.341', 'trust'))).gate, null, 'a folder, quoted');
  const trust = screen('2.1.353', 'trust');
  assert.deepEqual(classifyScreen(trust.replace('❯ No', '  No').replace('  Yes', '❯ Yes')).trust, { about: 'repository', yesSelected: true });
  assert.equal(classifyScreen(trust.slice(0, trust.indexOf('   Yes'))).gate, null, 'half drawn');
  for (const over of ['permission', 'usage']) assert.equal(classifyScreen(`${trust}\n${screen('2.1.341', over)}`).gate, null, `quoted above ${over}`);
  const idle = screen('2.1.341', 'idle');
  assert.deepEqual(classifyScreen(idle.replace('⏺ Yes, I can see this.', `⏺ Yes, I can see this.\n${trust}`)), { ...NEUTRAL, idlePrompt: true });
  assert.equal(classifyScreen('⏺ It asks "Trust this repository?" and offers "Yes, I trust this repository".').gate, null);
});

test('the Chrome question is a gate only as a dialog: not when a conversation quotes it, nor half drawn', () => {
  const chrome = screen('2.1.353', 'chrome');
  const quoting = (version: string, name: string, after: string): ScreenClass => {
    const text = screen(version, name);
    assert.ok(text.includes(after));
    return classifyScreen(text.replace(after, `${after}\n${chrome}`));
  };
  assert.deepEqual(quoting('2.1.341', 'idle', '⏺ Yes, I can see this.'), { ...NEUTRAL, idlePrompt: true });
  assert.equal(quoting('2.1.341', 'permission', '⏺ Write(perm-test.txt)').gate, null);
  assert.equal(classifyScreen(`${chrome}\n${screen('2.1.341', 'usage')}`).gate, null);
  const [title, ...rest] = chrome.split('\n');
  assert.equal(classifyScreen(title).gate, null);
  assert.equal(classifyScreen(rest.join('\n')).gate, null);
  assert.equal(classifyScreen(`⏺ It says "${title}" and offers "Yes, use my browser".`).gate, null);
  assert.equal(classifyScreen(chrome.replace('❯ No', '  No').replace('  Yes', '❯ Yes')).gate, 'onboarding', 'with the other option selected');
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
