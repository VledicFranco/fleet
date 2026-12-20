// Drawing the screens real Claude Code shows (docs/spec.md «Screens fake-claude must reproduce»; all from 2.1.341 but
// the Chrome question and the trust question in a git repository): onboarding, login, trust, that question, the main screen with its prompt box, a permission dialog and the /usage panel. Keep the strings verbatim.
import fs from 'node:fs';
import path from 'node:path';
import { VERSION, cwd, mcpLine, opts, modelDisplay, settings, COLOR } from './config.mjs';
import { S, readUsage } from './state.mjs';

const cols = () => process.stdout.columns || 80;
const rows = () => process.stdout.rows || 24;
/** The main checkout of the git repository `cwd` is the root of, or null. A worktree's .git is a file: gitdir: <main>/.git/worktrees/<name>. */
function repository() {
  const git = path.join(cwd, '.git');
  try { return fs.statSync(git).isDirectory() ? cwd : path.resolve(cwd, fs.readFileSync(git, 'utf8').replace(/^gitdir:\s*/, '').trim(), '../../..'); } catch { return null; }
}
const L = (text = '', color) => ({ text, color });

function wrap(line, width) {
  const { text, color } = line;
  if (text.length <= width) return [line];
  const out = [];
  let rest = text;
  while (rest.length > width) {
    let cut = rest.lastIndexOf(' ', width);
    if (cut <= 0) cut = width;
    out.push({ text: rest.slice(0, cut), color });
    rest = rest.slice(cut).replace(/^ /, ' ');
    if (rest.trim() === '') { rest = ''; break; }
  }
  if (rest) out.push({ text: rest, color });
  return out;
}

function screenLines() {
  const W = cols();
  const rule = (ch = '─') => L(ch.repeat(W), COLOR.dim);
  const sel = (on, text) => L(`${on ? ' ❯ ' : '   '}${text}`, on ? COLOR.blue : undefined);
  switch (S.screen) {
    case 'onboarding':
      return [
        L(' Welcome to Claude Code v' + VERSION, COLOR.bold), L('.'.repeat(Math.min(58, W)), COLOR.dim),
        L('       █████████', COLOR.orange), L('      ██▄█████▄██', COLOR.orange), L('       █████████', COLOR.orange), L('.......█ █   █ █' + '.'.repeat(Math.max(0, Math.min(58, W) - 16)), COLOR.orange),
        L(), L(" Let's get started."), L(), L(' Choose the text style that looks best with your terminal', COLOR.bold), L(' To change this later, run /theme', COLOR.gray), L(),
        ...['✔ Auto (match terminal)', '  Dark mode', '  Light mode', '  Dark mode (colorblind-friendly)', '  Light mode (colorblind-friendly)'].map((t, i) => sel(S.themeSel === i, t)),
      ];
    case 'login-method':
      return [
        L(' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.'), L(),
        L(' Select login method:', COLOR.bold), L(),
        ...['1. Claude account with subscription · Individual, Team, or Enterprise', '2. Anthropic Console account · API usage billing', '3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI'].map((t, i) => sel(S.loginSel === i, t)),
      ];
    case 'login-code':
      return [L(' Browse to the following URL to sign in:'), L(), L(' https://claude.ai/oauth/authorize?fake=1&code=true', COLOR.blue), L(), L(` Paste code here if prompted > ${S.code}`)];
    case 'login-done':
      return [L(' Login successful. Press Enter to continue…', COLOR.bold)];
    case 'trust':
      // From 2.1.353, in a git worktree (packages/claude/fixtures/2.1.353).
      if (repository()) return [
        rule(), L(' Trust this repository?', COLOR.yellow), L(), L(` ${repository()}`, COLOR.bold), L(),
        L(' Files here can run code without asking. Learn more'), L(),
        sel(S.trustSel === 0, 'No, exit'), sel(S.trustSel === 1, 'Yes, I trust this repository'), L(), L(' enter to confirm · esc to cancel', COLOR.gray),
      ];
      return [
        rule(), L(' Accessing workspace:', COLOR.yellow), L(), L(` ${cwd}`, COLOR.bold), L(),
        L(" Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first."),
        L(), L(" Claude Code'll be able to read, edit, and execute files here."), L(), L(' Security guide', COLOR.gray), L(),
        sel(S.trustSel === 0, 'No, exit'), sel(S.trustSel === 1, 'Yes, I trust this folder'), L(), L(' enter to confirm · esc to cancel', COLOR.gray),
      ];
    case 'chrome':
      // From 2.1.353, transcribed from a screenshot and incomplete (packages/claude/fixtures/2.1.353): the second line was
      // cut where the «…» is, and the real blank lines and indentation are unknown.
      return [
        L('Claude in Chrome extension detected'),
        L('Claude will use your Chrome browser by default — navigating sites, filling forms, and capt…'),
        L("Browser actions still go through Claude's regular permission prompts before they run."),
        ...['No, keep browser tools off', 'Yes, use my browser'].map((t, i) => L(`${S.chromeSel === i ? '❯ ' : '  '}${t}`, S.chromeSel === i ? COLOR.blue : undefined)),
        L('enter to confirm · esc to keep browser tools off', COLOR.gray),
      ];
    default:
      return mainLines(W, rule);
  }
}

function mainLines(W, rule) {
  const top = [
    L(` ▐▛███▜▌   Claude Code v${VERSION}`, COLOR.orange),
    L(`▝▜█████▛▘  ${modelDisplay} · Claude Max`, COLOR.gray),
    L(`  ▘▘ ▝▝    ${cwd}`, COLOR.gray),
  ];
  if (mcpLine) top.push(L(mcpLine, COLOR.gray));
  if (opts.appendSystemPrompt != null) top.push(L(`System prompt appended (${opts.appendSystemPrompt.length} chars)`, COLOR.gray));
  top.push(L());
  let bottom;
  let cursorLine = -1;
  let cursorCol = 1;
  if (S.usagePanel) {
    const u = readUsage();
    const bar = (pct) => '█'.repeat(Math.max(0, Math.min(50, Math.round(pct / 2)))).padEnd(50);
    bottom = [
      rule('▔'), L('  Settings  Status   Config   Usage   Stats', COLOR.bold), L(),
      L('  Current session', COLOR.bold), L(`  ${bar(u.sessionPct)} ${u.sessionPct}% used`), L('  Resets 3pm (Etc/UTC)', COLOR.gray), L(),
      L('  Current week (all models)', COLOR.bold), L(`  ${bar(u.weekPct)} ${u.weekPct}% used`), L('  Resets Dec 16 at 10pm (Etc/UTC)', COLOR.gray), L(),
      L('  ←/→ to switch · esc to close', COLOR.gray),
    ];
  } else if (S.permission) {
    const p = S.permission;
    const opt = (i, t) => L(`${p.sel === i ? ' ❯ ' : '   '}${t}`, p.sel === i ? COLOR.blue : undefined);
    bottom = [
      rule(), L(' Create file', COLOR.blue), L(` ${p.file}`), L('╌'.repeat(W), COLOR.dim), L('  1 ok'), L('╌'.repeat(W), COLOR.dim),
      L(` Do you want to create ${p.file}?`, COLOR.bold),
      opt(0, '1. Yes'), opt(1, '2. Yes, and switch to accept edits (auto-approve file edits) for this session (shift+tab)'), opt(2, '3. No'),
      L(), L(' esc to cancel', COLOR.gray),
    ];
  } else {
    const inputLines = S.input.split('\n');
    bottom = [];
    if (S.busy) bottom.push(L('✻ Thinking… (esc to interrupt)', COLOR.orange));
    else if (S.note) bottom.push(L(S.note, COLOR.gray));
    bottom.push(rule());
    cursorLine = bottom.length + inputLines.length - 1;
    inputLines.forEach((t, i) => bottom.push(L(`${i === 0 ? '❯ ' : '  '}${t}`)));
    cursorCol = 3 + inputLines[inputLines.length - 1].length;
    bottom.push(rule());
    if (S.statusText != null && settings.statusLine?.command) bottom.push(L(`  ${S.statusText}`));
    bottom.push(S.mode === 'default' ? L('  ? for shortcuts', COLOR.gray) : L(`  ⏵⏵ ${S.mode} mode on (shift+tab to cycle)`, COLOR.yellow));
  }
  const wrapAll = (ls) => ls.flatMap((l) => wrap(l, W));
  const topW = wrapAll(top);
  const bottomW = wrapAll(bottom);
  const room = Math.max(0, rows() - topW.length - bottomW.length);
  const visibleConv = room === 0 ? [] : wrapAll(S.conv).slice(-room);
  const filler = Array.from({ length: Math.max(0, room - visibleConv.length) }, () => L());
  const lines = [...topW, ...visibleConv, ...filler, ...bottomW].slice(-rows());
  const row = Math.max(0, lines.length - bottomW.length + cursorLine);
  return { lines, cursor: cursorLine >= 0 ? { row, col: cursorCol } : null };
}

function render() {
  if (S.exiting) return;
  const W = cols();
  const res = screenLines();
  const lines = Array.isArray(res) ? res.flatMap((l) => wrap(l, W)).slice(0, rows()) : res.lines;
  const cursor = Array.isArray(res) ? null : res.cursor;
  const body = lines.map((l) => (l.color ? `${l.color}${l.text.slice(0, W)}${COLOR.reset}` : l.text.slice(0, W))).join('\r\n');
  const cur = cursor ? `\x1b[${Math.min(rows(), cursor.row + 1)};${Math.min(W, cursor.col)}H` : '';
  try { process.stdout.write(`\x1b[H\x1b[2J${body}${cur}`); } catch {}
}

export { L, render };
