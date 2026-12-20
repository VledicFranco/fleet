// Drawing the screens real Claude Code 2.1.341 shows (docs/spec.md «Screens fake-claude must reproduce»): onboarding,
// login, trust, the main screen with its prompt box, a permission dialog and the /usage panel. Keep the strings verbatim. (The plan
// dialog is not from a recorded screen: its words are the program's own strings.)
import { VERSION, cwd, mcpLine, opts, modelDisplay, settings, COLOR } from './config.mjs';
import { S, readUsage } from './state.mjs';

const cols = () => process.stdout.columns || 80;
const rows = () => process.stdout.rows || 24;
const L = (text = '', color) => ({ text, color });
/** The hint of an empty prompt box, as 2.1.112's code draws it (not yet seen in a capture of a run): dim, its first letter inverse under the caret, cut with «…» to fit. */
const HINT = { first: 'Try "write a test for the login page"', after: 'check that it works' };
function hinted(W) {
  const hint = S.turns ? HINT.after : HINT.first, room = W - 2;
  const text = hint.length > room ? `${hint.slice(0, room - 1)}…` : hint, cut = text.endsWith('…') && hint.length > room;
  const rest = cut ? text.slice(1, -1) : text.slice(1);
  return { text: `❯ ${text}`, styled: `❯ \x1b[7m${text[0]}\x1b[27m\x1b[2m${rest}\x1b[22m${cut ? '…' : ''}` };
}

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
      return [
        rule(), L(' Accessing workspace:', COLOR.yellow), L(), L(` ${cwd}`, COLOR.bold), L(),
        L(" Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first."),
        L(), L(" Claude Code'll be able to read, edit, and execute files here."), L(), L(' Security guide', COLOR.gray), L(),
        sel(S.trustSel === 0, 'No, exit'), sel(S.trustSel === 1, 'Yes, I trust this folder'), L(), L(' enter to confirm · esc to cancel', COLOR.gray),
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
    const framed = (text) => [rule('╌'), L(text), rule('╌')];
    const [asked, options] = p.plan === undefined
      ? [
        [L(' Create file', COLOR.blue), L(` ${p.file}`), ...framed('  1 ok'), L(` Do you want to create ${p.file}?`, COLOR.bold)],
        ['Yes', 'Yes, and switch to accept edits (auto-approve file edits) for this session (shift+tab)', 'No'],
      ]
      : [
        [L(' Ready to code?', COLOR.blue), L(), L(" Here is Claude's plan:"), ...framed(` ${p.plan}`), L(), L(' Would you like to proceed?', COLOR.bold), L()],
        ['Yes, and use auto mode', 'Yes, manually approve edits', 'No, keep planning'],
      ];
    bottom = [rule(), ...asked, ...options.map((t, i) => L(`${p.sel === i ? ' ❯ ' : '   '}${i + 1}. ${t}`, p.sel === i ? COLOR.blue : undefined)), L(), L(' esc to cancel', COLOR.gray)];
  } else {
    const inputLines = S.input.split('\n');
    bottom = [];
    if (S.busy) bottom.push(L('✻ Thinking… (esc to interrupt)', COLOR.orange));
    else if (S.note) bottom.push(L(S.note, COLOR.gray));
    bottom.push(rule());
    cursorLine = bottom.length + inputLines.length - 1;
    // Shell mode: a «!» typed first stands where the mark was.
    const shell = S.input.startsWith('!');
    if (shell) inputLines[0] = inputLines[0].slice(1);
    if (!S.input) bottom.push(hinted(W));
    else inputLines.forEach((t, i) => bottom.push(L(`${i === 0 ? (shell ? '! ' : '❯ ') : '  '}${t}`)));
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
  const body = lines.map((l) => l.styled ?? (l.color ? `${l.color}${l.text.slice(0, W)}${COLOR.reset}` : l.text.slice(0, W))).join('\r\n');
  const cur = cursor ? `\x1b[${Math.min(rows(), cursor.row + 1)};${Math.min(W, cursor.col)}H` : '';
  try { process.stdout.write(`\x1b[H\x1b[2J${body}${cur}`); } catch {}
}

export { L, render };
