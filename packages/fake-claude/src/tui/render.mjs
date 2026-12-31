// Drawing the screens real Claude Code 2.1.341 shows (docs/spec.md «Screens fake-claude must reproduce»): onboarding,
// login, trust, the main screen with its prompt box, a permission dialog and the /usage panel. Keep the strings verbatim. (The plan
// dialog and what «/cd» asks are not from recorded screens: their words are the program's own strings.) The prompt box is drawn as
// 2.1.358 drew it in a run recorded raw, where it was told to show the terminal's own cursor (docs/spikes/tui-web/results/2026-12-24-hint-windows,
// dark-native), as the owner's computer had it that day: that cursor behind what stands in the box, and before the first prompt a hint, dim to its last letter, the
// cursor on its first. Everywhere else the cursor is hidden, and in the agent view the caret is an inverse cell: its hint is grey (24 bits, not dim) with its first letter under that.
import path from 'node:path';
import { VERSION, cwd, email, mcpLine, opts, modelDisplay, settings, COLOR } from './config.mjs';
import { S, readUsage } from './state.mjs';
import { options } from './account.mjs';
import { usageLines } from './usage.mjs';

const cols = () => process.stdout.columns || 80;
const rows = () => process.stdout.rows || 24;
const L = (text = '', color) => ({ text, color });
/** Where the terminal's cursor is to stand, as a line is written (it is put there, and shown, once all is). */
const CARET = '\x1b7';
/** The hint of an empty box before the first prompt: one of those 2.1.358 was seen to draw. Too long for the terminal it is cut, never broken into lines. */
const HINT = 'Try "how does <filepath> work?"';
/** The grey of a hint and of the agent view's lines. */
const GREY = '\x1b[38;2;168;168;168m';
/** The agent view's hint: its first letter under the caret, the rest grey. */
const AGENT_HINT = 'describe a task for a new session';

/** What the offer over the prompt box has to choose from. */
const OFFERED = ['Yes', 'Not now', "Don't show again"];

/** A line broken at its words. `edge`: where the lines it goes on in are set in, of a text that stands behind a sign (else they begin with one blank). */
function wrap(line, width) {
  const { text, color, edge = 1 } = line;
  if (text.length <= width) return [line];
  const out = [];
  let rest = text;
  while (rest.length > width) {
    let cut = rest.lastIndexOf(' ', width);
    if (cut <= 0 || !rest.slice(0, cut).trim()) cut = width; // a word longer than the line
    out.push({ text: rest.slice(0, cut), color });
    rest = rest.slice(cut).replace(/^ /, ' '.repeat(edge));
    if (rest.trim() === '') { rest = ''; break; }
  }
  if (rest) out.push({ text: rest, color });
  if (line.caret) out[out.length - 1].caret = true;
  return out;
}

/** The lines of the screen up, each no wider than the terminal. */
function screenLines(W) {
  const rule = (ch = '─') => L(ch.repeat(W), COLOR.dim);
  const sel = (on, text) => L(`${on ? ' ❯ ' : '   '}${text}`, on ? COLOR.blue : undefined);
  const gate = (ls) => ls.flatMap((l) => wrap(l, W)).slice(0, rows());
  switch (S.screen) {
    case 'onboarding':
      return gate([
        L(' Welcome to Claude Code v' + VERSION, COLOR.bold), L('.'.repeat(Math.min(58, W)), COLOR.dim),
        L('       █████████', COLOR.orange), L('      ██▄█████▄██', COLOR.orange), L('       █████████', COLOR.orange), L('.......█ █   █ █' + '.'.repeat(Math.max(0, Math.min(58, W) - 16)), COLOR.orange),
        L(), L(" Let's get started."), L(), L(' Choose the text style that looks best with your terminal', COLOR.bold), L(' To change this later, run /theme', COLOR.gray), L(),
        ...['✔ Auto (match terminal)', '  Dark mode', '  Light mode', '  Dark mode (colorblind-friendly)', '  Light mode (colorblind-friendly)'].map((t, i) => sel(S.themeSel === i, t)),
      ]);
    case 'login-method':
      return gate([
        L(' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.'), L(),
        L(' Select login method:', COLOR.bold), L(),
        ...['1. Claude account with subscription · Individual, Team, or Enterprise', '2. Anthropic Console account · API usage billing', '3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI'].map((t, i) => sel(S.loginSel === i, t)),
      ]);
    case 'login-code':
      return gate([L(' Browse to the following URL to sign in:'), L(), L(' https://claude.ai/oauth/authorize?fake=1&code=true', COLOR.blue), L(), L(` Paste code here if prompted > ${S.code}`)]);
    case 'login-done':
      return gate([L(' Login successful. Press Enter to continue…', COLOR.bold)]);
    case 'trust':
      return gate([
        rule(), L(' Accessing workspace:', COLOR.yellow), L(), L(` ${cwd}`, COLOR.bold), L(),
        L(" Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first."),
        L(), L(" Claude Code'll be able to read, edit, and execute files here."), L(), L(' Security guide', COLOR.gray), L(),
        sel(S.trustSel === 0, 'No, exit'), sel(S.trustSel === 1, 'Yes, I trust this folder'), L(), L(' enter to confirm · esc to cancel', COLOR.gray),
      ]);
    case 'another-account':
      return gate([
        rule('▔'), L('  This session belongs to another account', COLOR.bold), L(), L(`  Started as    ${S.startedAs}`), L(`  Logged in as  ${email()}`), L(),
        ...options().map(({ text, on }) => ({ ...L(`  ${on ? '❯' : ' '} ${text}`, on ? COLOR.blue : undefined), edge: 4 })), L(), L('  enter to confirm · esc to exit', COLOR.gray),
      ]);
    default:
      return S.agentView ? agentLines(W) : mainLines(W, rule);
  }
}

function mainLines(W, rule) {
  const page = S.usagePanel ? usageLines(W) : null;
  if (page) return page.flatMap((l) => wrap(l, W)).slice(0, rows());
  const top = [
    L(` ▐▛███▜▌   Claude Code v${VERSION}`, COLOR.orange),
    L(`▝▜█████▛▘  ${modelDisplay} · Claude Max`, COLOR.gray),
    L(`  ▘▘ ▝▝    ${cwd}`, COLOR.gray),
  ];
  if (mcpLine) top.push(L(mcpLine, COLOR.gray));
  if (opts.appendSystemPrompt != null) top.push(L(`System prompt appended (${opts.appendSystemPrompt.length} chars)`, COLOR.gray));
  top.push(L());
  let bottom;
  if (S.usagePanel) {
    const u = readUsage();
    const bar = (pct) => '█'.repeat(Math.max(0, Math.min(50, Math.round(pct / 2)))).padEnd(50);
    bottom = [
      rule('▔'), L('  Settings  Status   Config   Usage   Stats', COLOR.bold), L(),
      ...(u.refused ? [L('  No usage to show', COLOR.gray), L()] : [
      L('  Current session', COLOR.bold), L(`  ${bar(u.sessionPct)} ${u.sessionPct}% used`), L('  Resets 3pm (Etc/UTC)', COLOR.gray), L(),
      L('  Current week (all models)', COLOR.bold), L(`  ${bar(u.weekPct)} ${u.weekPct}% used`), L('  Resets Dec 16 at 10pm (Etc/UTC)', COLOR.gray), L(),
      ]),
      L('  ←/→ to switch · esc to close', COLOR.gray),
    ];
  } else if (S.moveTo) {
    const option = (i, text) => L(`${S.moveTo.sel === i ? ' ❯ ' : '   '}${text}`, S.moveTo.sel === i ? COLOR.blue : undefined);
    bottom = [
      rule(), L(' Moving to a new directory:', COLOR.yellow), L(), L(` ${S.moveTo.folder}`, COLOR.bold), L(),
      L(" This session hasn't worked here before. Is this a directory you created or one you trust?"), L(),
      option(0, 'No, stay put'), option(1, 'Yes, move here'), L(), L(' enter to confirm · esc to cancel', COLOR.gray),
    ];
  } else if (S.permission) {
    const p = S.permission;
    const framed = (text) => [rule('╌'), L(text), rule('╌')];
    // The sandbox's own question, as 2.1.341 drew it (packages/claude/src/screens.testkit.ts): beside its title, at the right, which of how many it is.
    const title = ' Network request outside of sandbox';
    const [asked, options, footer = ' esc to cancel'] = p.host !== undefined
      ? [
        [L(`${title}${p.count && ` ${p.count}`.padStart(W - 1 - title.length)}`, COLOR.blue), L(), ...framed(` Host: ${p.host}`), L(), L(' Do you want to allow this connection?', COLOR.bold)],
        ['Yes', `Yes, and don't ask again for ${p.host}`, 'No, and tell Claude what to do differently'], ' enter to confirm · esc to cancel',
      ]
      : p.command !== undefined
      ? [
        [L(' Bash command', COLOR.blue), L(' Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', COLOR.bold), L(), L(`   ${p.command}`), L(`   ${p.description}`, COLOR.gray), L(), L(' Do you want to proceed?')],
        ['Yes', `Yes, and always allow access to ${path.basename(cwd)} from this project`, 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No'],
      ]
      : p.plan === undefined
      ? [
        [L(' Create file', COLOR.blue), L(` ${p.file}`), ...framed('  1 ok'), L(` Do you want to create ${p.file}?`, COLOR.bold)],
        ['Yes', 'Yes, and switch to accept edits (auto-approve file edits) for this session (shift+tab)', 'No'],
      ]
      : [
        [L(' Ready to code?', COLOR.blue), L(), L(" Here is Claude's plan:"), ...framed(` ${p.plan}`), L(), L(' Would you like to proceed?', COLOR.bold), L()],
        ['Yes, and use auto mode', 'Yes, manually approve edits', 'No, keep planning'],
      ];
    bottom = [rule(), ...asked, ...options.map((t, i) => L(`${p.sel === i ? ' ❯ ' : '   '}${i + 1}. ${t}`, p.sel === i ? COLOR.blue : undefined)), L(), L(footer, COLOR.gray)];
  } else {
    const inputLines = S.input.split('\n');
    bottom = [];
    if (S.busy) bottom.push(L('✻ Thinking… (esc to interrupt)', COLOR.orange));
    else if (S.note) bottom.push(L(S.note, COLOR.gray));
    // An offer of Claude Code's own, right over the box, as 2.1.358 drew one once a turn had ended (docs/spec.md); its title and its line are made up here.
    if (S.offer) {
      bottom.push(rule(), L('  Shorter answers on a small screen?', COLOR.bold), L(), L('  Claude can keep what it says short there. Takes about a minute.'), L(),
        ...OFFERED.map((t, i) => L(`  ${S.offer.sel === i ? '❯' : ' '} ${i + 1}. ${t}`, S.offer.sel === i ? COLOR.blue : undefined)), L(), L('  enter to confirm · esc to cancel', COLOR.gray));
    }
    bottom.push(rule());
    // Shell mode: a «!» typed first stands where the mark was. The caret stands behind the last line.
    const shell = S.input.startsWith('!');
    if (shell) inputLines[0] = inputLines[0].slice(1);
    const mark = shell ? '! ' : '❯ ', hint = mark.length + HINT.length > W ? `${HINT.slice(0, W - mark.length - 1)}…` : HINT;
    if (inputLines.join('') === '' && inputLines.length === 1 && !S.conv.length) bottom.push({ text: mark + hint, styled: `${mark}${CARET}\x1b[2m${hint}\x1b[22m` });
    else inputLines.forEach((t, i) => bottom.push({ ...L(`${i === 0 ? mark : '  '}${t}`), caret: i === inputLines.length - 1 }));
    bottom.push(rule());
    if (S.statusText != null && settings.statusLine?.command) bottom.push(L(`  ${S.statusText}`));
    bottom.push(S.pasting ? L('  Pasting…', COLOR.gray) : S.mode === 'default' ? L('  ? for shortcuts', COLOR.gray) : L(`  ⏵⏵ ${S.mode} mode on (shift+tab to cycle)`, COLOR.yellow));
  }
  const wrapAll = (ls) => ls.flatMap((l) => wrap(l, W));
  const topW = wrapAll(top);
  const bottomW = wrapAll(bottom);
  const room = Math.max(0, rows() - topW.length - bottomW.length);
  const visibleConv = room === 0 ? [] : wrapAll(S.conv).slice(-room);
  const filler = Array.from({ length: Math.max(0, room - visibleConv.length) }, () => L());
  return [...topW, ...visibleConv, ...filler, ...bottomW].slice(-rows());
}

/** The agent view (← on an empty box), its sections empty but for this session, and its own box. */
function agentLines(W) {
  const grey = (text) => L(text, GREY);
  const top = [
    L(` ▐▛███▜▌   Claude Code v${VERSION}`, COLOR.orange), L(`▝▜█████▛▘  New sessions: ${modelDisplay} · medium effort`, COLOR.gray), L(`  ▘▘ ▝▝    ${cwd}`, COLOR.gray),
    L('           1 awaiting input'), L(),
    grey('  Your session moved to the background · enter to open · esc to return · ctrl+c twice to exit and end it'), L(),
    L('  Needs input', COLOR.bold), grey('  Sessions that have a question or need your decision land here'), L('❯ ✻ current session', COLOR.blue), L(),
    L('  Working', COLOR.bold), grey('  Sessions at work, even after you exit. New ones default to a git worktree'), L(),
    L('  Completed', COLOR.bold), grey('  Finished sessions wait here for you to review'),
  ];
  const rule = { text: '─'.repeat(W), styled: `\x1b[2m${'─'.repeat(W)}\x1b[22m` };
  const box = { text: `❯ ${AGENT_HINT}`, styled: `${GREY}❯ ${COLOR.reset}\x1b[7m${AGENT_HINT[0]}\x1b[27m${GREY}${AGENT_HINT.slice(1)}${COLOR.reset}` };
  const bottom = [rule, box, rule, grey('  enter to return · space to reply · ctrl+x to remove · ? for shortcuts')];
  const topW = top.flatMap((l) => wrap(l, W)), room = Math.max(0, rows() - topW.length - bottom.length);
  return [...topW, ...Array.from({ length: room }, () => L()), ...bottom].slice(-rows());
}

function render() {
  if (S.exiting) return;
  const W = cols();
  const lines = screenLines(W);
  const drawn = (l) => (l.color ? `${l.color}${l.text.slice(0, W)}${COLOR.reset}` : l.text.slice(0, W)) + (l.caret ? CARET : '');
  const body = lines.map((l) => l.styled ?? drawn(l)).join('\r\n');
  try { process.stdout.write(`\x1b[?25l\x1b[H\x1b[2J${body}${body.includes(CARET) ? '\x1b8\x1b[?25h' : ''}`); } catch {}
}

export { L, OFFERED, render };
