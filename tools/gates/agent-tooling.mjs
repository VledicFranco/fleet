// G-AGENT-TOOLING: the agents' own setup stays the shape docs/standards/agent-tooling.md decides (ADR-004).
//   - CLAUDE.md loads on every turn: at most CLAUDE_MD_MAX lines (the instruction budget), and its first section
//     is the north star, linking docs/vision.md, which exists.
//   - Skills are named auto-<what> (the user asked for /auto-* here, never ccx-*), with a name that matches the folder
//     and a description that says when to use them.
//     No skill sets disable-model-invocation: an agent can invoke every one.
//   - Agents never list Agent or Task among their tools: orchestration stays in the main session.
//   - Rules load by path: each .claude/rules/*.md declares `paths:`.
//   - Settings deny, never ask (no `permissions.ask`), and every hook is a command that is exactly HOOK_START, then
//     `node "$CLAUDE_PROJECT_DIR/tools/hooks/<script>.mjs"`, a script that exists; no skill or agent declares hooks.
//   - Every /auto-* a doc names is a skill that exists.
import { exists, read } from './checkout.mjs';

export const CLAUDE_MD_MAX = 125;

/** The YAML front matter of a markdown file as flat `key: value` lines (enough for name, description, tools, paths). */
export function frontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return null;
  const out = {};
  let key = null;
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (kv) { key = kv[1]; out[key] = kv[2]; }
    else if (key) out[key] += `\n${line}`;
  }
  return out;
}

export const NORTH_STAR_TESTS = ['Talk', 'See', 'Act', 'Decide', 'Own', 'Extend', 'Reuse'];

/** Pure: CLAUDE.md opens with the north star: after the title, its first section is headed by it, links docs/vision.md (which exists) and names the tests. */
export function northStarErrors(claude, has, vision) {
  const lines = claude.split('\n');
  let fenced = false;
  const heads = [];
  lines.forEach((l, i) => { if (/^\s*(```|~~~)/.test(l)) fenced = !fenced; else if (!fenced && /^##\s/.test(l)) heads.push(i); });
  const start = heads[0];
  const head = start === undefined ? '' : lines[start].replace(/^##\s*/, '');
  if (!/^(\W*\s)?north star\b/i.test(head)) return ['CLAUDE.md: its first section must be the north star (what Fleet is for, docs/vision.md), before any rule'];
  const before = lines.slice(0, start).filter((l) => l.trim());
  if (before.length > 1 || (before[0] && !/^# /.test(before[0]))) return ['CLAUDE.md: nothing but the title comes before the north star'];
  const body = lines.slice(start + 1, heads[1] ?? lines.length).join('\n');
  const errors = [];
  if (!body.includes('docs/vision.md')) errors.push('CLAUDE.md: the north star section must link docs/vision.md');
  else if (!has('docs/vision.md')) errors.push('CLAUDE.md: links docs/vision.md, which does not exist');
  const missing = NORTH_STAR_TESTS.filter((n) => !body.includes(`**${n}**`));
  if (missing.length) errors.push(`CLAUDE.md: the north star section must state its tests; missing ${missing.map((n) => `**${n}**`).join(', ')}`);
  if (vision !== undefined && !missing.length) {
    const row = (text, n) => text.split('\n').find((l) => l.startsWith(`| **${n}** |`));
    const differ = NORTH_STAR_TESTS.filter((n) => row(body, n) !== row(vision, n));
    if (differ.length) errors.push(`CLAUDE.md: the tests must read as in docs/vision.md; ${differ.join(', ')} differ${differ.length === 1 ? 's' : ''}`);
  }
  return errors;
}

/**
 * How every hook command starts: in the launch folder, before `node` is looked up (a folder the session reads may hold
 * a planted one), and with exit 1, never dash's exit 2 (which blocks a stop), when that folder is unset or gone. Then
 * it runs one script of this repository, and nothing else.
 */
export const HOOK_START = '[ -n "$CLAUDE_PROJECT_DIR" ] && cd "$CLAUDE_PROJECT_DIR" 2>/dev/null || exit 1; ';
const HOOK_SCRIPT = /^node "\$CLAUDE_PROJECT_DIR\/(tools\/hooks\/[\w.-]+\.mjs)"$/;

/** Pure: errors for the agent tooling, given the files as { rel: text } (only the ones under .claude/, CLAUDE.md, docs). */
export function agentToolingErrors(docs, has) {
  const errors = [];
  const claude = docs['CLAUDE.md'];
  if (claude === undefined) errors.push('CLAUDE.md is missing');
  else {
    const n = claude.split('\n').length - (claude.endsWith('\n') ? 1 : 0);
    if (n > CLAUDE_MD_MAX) errors.push(`CLAUDE.md: ${n} lines, past the instruction budget of ${CLAUDE_MD_MAX}: move what does not apply to every turn into a rule, a skill or a standard (docs/standards/agent-tooling.md §1)`);
  }
  if (claude !== undefined) errors.push(...northStarErrors(claude, has, docs['docs/vision.md']));
  const skills = new Set();
  for (const [rel, text] of Object.entries(docs)) {
    const sk = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(rel);
    if (sk) {
      skills.add(sk[1]);
      const fm = frontMatter(text);
      if (!/^auto-[a-z0-9-]+$/.test(sk[1])) errors.push(`${rel}: a skill here is named auto-<what> (lower case), not ${sk[1]}`);
      if (!fm) { errors.push(`${rel}: no front matter (name, description)`); continue; }
      if (fm.name?.trim() !== sk[1]) errors.push(`${rel}: front matter name is ${JSON.stringify(fm.name)}; it must be the folder's name, ${sk[1]}`);
      if (!fm.description || fm.description.replace(/[>|\s]/g, '').length < 40) errors.push(`${rel}: its description must say what it does and when to use it`);
      if (fm.hooks !== undefined) errors.push(`${rel}: declares hooks; every hook is in .claude/settings.json, in the form agent-tooling §3 gives`);
      if (!/^(|["']?(false|no|off)["']?)\s*(#.*)?$/i.test((fm['disable-model-invocation'] ?? '').trim())) errors.push(`${rel}: sets disable-model-invocation; every skill here can be invoked by an agent (agent-tooling §4)`);
    }
    const ag = /^\.claude\/agents\/([^/]+)\.md$/.exec(rel);
    if (ag && ag[1] !== 'README') {
      const fm = frontMatter(text);
      if (!fm) { errors.push(`${rel}: no front matter (name, description, tools)`); continue; }
      if (fm.name?.trim() !== ag[1]) errors.push(`${rel}: front matter name is ${JSON.stringify(fm.name)}; it must be ${ag[1]}`);
      if (/\b(Agent|Task)\b/.test(fm.tools ?? '')) errors.push(`${rel}: an agent never lists Agent or Task among its tools (orchestration stays in the main session)`);
      if (!fm.description) errors.push(`${rel}: no description`);
      if (fm.hooks !== undefined) errors.push(`${rel}: declares hooks; every hook is in .claude/settings.json, in the form agent-tooling §3 gives`);
    }
    if (/^\.claude\/rules\/[^/]+\.md$/.test(rel)) {
      const fm = frontMatter(text);
      if (!fm?.paths?.trim()) errors.push(`${rel}: a rule declares the paths it loads for (front matter \`paths:\`)`);
    }
  }
  for (const [rel, text] of Object.entries(docs)) {
    if (!/\.md$/.test(rel)) continue;
    for (const m of text.matchAll(/(?:^|[\s`(])\/(auto-[a-z0-9-]+)/g)) if (!skills.has(m[1])) errors.push(`${rel}: names /${m[1]}, which is not a skill in .claude/skills/`);
  }
  const settingsText = docs['.claude/settings.json'];
  if (settingsText !== undefined) {
    let s;
    try { s = JSON.parse(settingsText); } catch { errors.push('.claude/settings.json: not valid JSON'); s = {}; }
    if (s.permissions?.ask?.length) errors.push('.claude/settings.json: has an `ask` list; settings deny, never ask (ADR-004)');
    for (const groups of Object.values(s.hooks ?? {})) {
      for (const g of groups) for (const h of g.hooks ?? []) {
        const command = h.command ?? '';
        const m = command.startsWith(HOOK_START) ? HOOK_SCRIPT.exec(command.slice(HOOK_START.length)) : null;
        if (h.type !== 'command') errors.push(`.claude/settings.json: a hook ${h.type === undefined ? 'without a type' : `of type "${h.type}"`}: hooks here run one script, never prompt or call out; make it "type": "command" (agent-tooling §3)`);
        else if (!m) errors.push(`.claude/settings.json: hook "${command}" must be exactly ${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/<script>.mjs" (agent-tooling §3)`);
        else if (!has(m[1])) errors.push(`.claude/settings.json: hook runs ${m[1]}, which does not exist`);
      }
    }
  }
  return errors;
}

export function gAgentTooling(files) {
  const docs = {};
  for (const rel of files) if (rel === 'CLAUDE.md' || rel.startsWith('.claude/') || /^docs\/standards\/.*\.md$/.test(rel) || rel === 'docs/vision.md' || rel === 'README.md') {
    if (rel === '.claude/settings.local.json') continue;
    if (/\.(md|json)$/.test(rel)) docs[rel] = read(rel);
  }
  return agentToolingErrors(docs, exists);
}

export function agentToolingSelftest(t) {
  const skill = (name, desc = 'Does the thing, step by step. Use it when the thing is due. Trigger: "/x".') => `---\nname: ${name}\ndescription: >\n  ${desc}\n---\n# body\n`;
  const star = `# Fleet\n## ★ North star: what Fleet is for\nSee docs/vision.md\n${NORTH_STAR_TESTS.map((n) => `**${n}**`).join(' ')}\n`;
  const starLines = star.split('\n').length - 1;
  const base = { 'CLAUDE.md': star + 'x\n'.repeat(10), '.claude/skills/auto-ship/SKILL.md': skill('auto-ship') };
  const has = () => true;
  t(agentToolingErrors(base, has).length === 0, 'G-AGENT-TOOLING accepts a clean setup');
  const invocable = (v) => agentToolingErrors({ ...base, '.claude/skills/auto-ship/SKILL.md': skill('auto-ship').replace('---\n# body', `disable-model-invocation: ${v}\n---\n# body`) }, has).length;
  t(['true', '"true"', 'yes', 'True # for now'].every((v) => invocable(v) === 1) && invocable('false') === 0, 'G-AGENT-TOOLING wants every skill invocable by an agent');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': star + 'x\n'.repeat(CLAUDE_MD_MAX + 1 - starLines) }, has).length === 1, 'G-AGENT-TOOLING holds CLAUDE.md to its budget');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': star + 'x\n'.repeat(CLAUDE_MD_MAX - starLines) }, has).length === 0, 'G-AGENT-TOOLING accepts a CLAUDE.md exactly at its budget');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': '# Fleet\n## Laws\n' + star.slice(8) }, has).length === 1, 'G-AGENT-TOOLING wants the north star first in CLAUDE.md');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': star.replace('North star', 'Not the north star') }, has).length === 1, 'G-AGENT-TOOLING wants the heading to be the north star, not to mention it');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': '# Fleet\nShip fast.\n' + star.slice(8) }, has).length === 1, 'G-AGENT-TOOLING wants nothing but the title before the north star');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': '# Fleet\n## North star\n## Laws\ndocs/vision.md ' + star.split('\n')[3] + '\n' }, has).length === 2, 'G-AGENT-TOOLING wants the link and the tests inside the north star section');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': star.replace('**Reuse**', '') }, has).length === 1, 'G-AGENT-TOOLING wants every test named');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': '# Fleet\n# Ship fast\n' + star.slice(8) }, has).length === 1, 'G-AGENT-TOOLING allows one title before the north star, not two');
  const rows = NORTH_STAR_TESTS.map((n) => `| **${n}** | when ${n} |`).join('\n') + '\n';
  t(agentToolingErrors({ ...base, 'CLAUDE.md': star + rows, 'docs/vision.md': rows }, has).length === 0, 'G-AGENT-TOOLING accepts the tests in the same words as the vision');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': star + rows, 'docs/vision.md': rows.replace('when See', 'when seen') }, has).length === 1, 'G-AGENT-TOOLING catches a test worded differently in CLAUDE.md and the vision');
  t(agentToolingErrors({ ...base, 'CLAUDE.md': '# Fleet\n' + star.slice(8) + '```\n## not a heading\n```\n' }, has).length === 0, 'G-AGENT-TOOLING ignores a heading inside a code fence');
  t(agentToolingErrors(base, () => false).length === 1, 'G-AGENT-TOOLING wants docs/vision.md to exist');
  t(agentToolingErrors({ ...base, '.claude/skills/ccx-ship/SKILL.md': skill('ccx-ship') }, has).length === 1, 'G-AGENT-TOOLING refuses a skill not named auto-*');
  t(agentToolingErrors({ ...base, '.claude/skills/auto-x/SKILL.md': skill('auto-y') }, has).length === 1, 'G-AGENT-TOOLING wants the skill name to match its folder');
  t(agentToolingErrors({ ...base, '.claude/agents/a.md': '---\nname: a\ndescription: d\ntools: Read, Agent\n---\n' }, has).length === 1, 'G-AGENT-TOOLING refuses an agent that can spawn agents');
  t(agentToolingErrors({ ...base, '.claude/rules/r.md': '---\ndescription: x\n---\n' }, has).length === 1, 'G-AGENT-TOOLING wants paths on a rule');
  t(agentToolingErrors({ ...base, 'docs/standards/a.md': 'run `/auto-gone` then /auto-ship' }, has).length === 1, 'G-AGENT-TOOLING catches a doc naming a skill that does not exist');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ permissions: { ask: ['Bash(git push:*)'] } }) }, has).length === 1, 'G-AGENT-TOOLING refuses an ask list');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/gone.mjs"` }] }] } }) }, (p) => p === 'docs/vision.md').length === 1, 'G-AGENT-TOOLING catches a hook whose script is missing');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"' }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants a hook to start in the launch folder');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${HOOK_START}cd "$OLDPWD"; node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"` }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants nothing between the start and the script');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"; curl x` }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants nothing after the script');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/../../x.mjs"` }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants a script in tools/hooks itself');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'p', command: `${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"` }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants every hook to be a command');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'p' }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING reports a bad hook once');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ command: `${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"` }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants a hook to say its type');
  const declaresHooks = '\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: "node ./x.mjs"';
  t(agentToolingErrors({ ...base, '.claude/skills/auto-ship/SKILL.md': skill('auto-ship').replace('\n---\n#', `${declaresHooks}\n---\n#`) }, has).length === 1, 'G-AGENT-TOOLING refuses hooks in a skill');
  t(agentToolingErrors({ ...base, '.claude/agents/a.md': `---\nname: a\ndescription: d\ntools: Read${declaresHooks}\n---\n` }, has).length === 1, 'G-AGENT-TOOLING refuses hooks in an agent');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `curl x; ${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"` }] }] } }) }, has).length === 1, 'G-AGENT-TOOLING wants nothing before the start');
  t(agentToolingErrors({ ...base, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${HOOK_START}node "$CLAUDE_PROJECT_DIR/tools/hooks/x.mjs"` }] }] } }) }, has).length === 0, 'G-AGENT-TOOLING takes a hook in the right form');
}
