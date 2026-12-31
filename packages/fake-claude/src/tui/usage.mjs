// The `/usage` page as Claude Code 2.1.358 drew it on 2026-12-31 (packages/claude/src/usage-panel.test.ts has the recorded screens), where `.fake-usage.json` asks for one of its ways:
// `"tall": true`: a page of 38 lines that reads the computer's sessions for ever and first shows an older figure for a moment; `"limitedUntil": "9:12am"`: the page told to ask no more;
// `"workMs"`: how long the command is at work before any page comes. With none of them it is the page of 2.1.341 (render.mjs). The figures, the times and the zone are made up.
import { COLOR } from './config.mjs';
import { S, readUsage } from './state.mjs';

const L = (text = '', color) => ({ text, color });
/** How long the older figure stands, with «Refreshing usage…» under it. */
const REFRESH_MS = 700;
const SCANS = ['✢', '✳', '✶', '✻', '✽'];
const ART = ['  ⠉⠒⠢⡤⠤⢄⣀⣀⣀⣀⠤⠤⠤⠒⠊⠉⠒⠢⡤⠤⢄⣀⣀⣀⣀⠤⠔⠒⠉⠑⠒⢤⠤⠤⣀⣀⣀⣀⡠⠤', '   ⡰⢏●⡦⠣ ⣂⠶●⡴⣠    ⢈⣨●⠧⠃ ⣂⣋●⣢⠥  ⣐⠮●⢣⠲', '   ⠈⠋⠙⠥⠂ ⠐⠙⠚⠥     ⠐⠩⠹⠕⠂ ⠈⠍⠝⠥⠂  ⠐⠍⠹⠇⠁'];
let drawing = null, openedAt = 0;

/** `/usage` was typed: its page stands there, at once or after `workMs` at work. */
export function openUsage(render) {
  const { workMs = 0 } = readUsage();
  const open = () => {
    S.usagePanel = true;
    openedAt = Date.now();
    // Its scan is drawn anew all the time.
    drawing ??= setInterval(() => { if (S.usagePanel) render(); else { clearInterval(drawing); drawing = null; } }, 120);
    render();
  };
  if (!workMs || S.busy) { open(); return; }
  S.conv.push(L('❯ /usage', COLOR.gray));
  S.busy = true;
  const over = () => { clearTimeout(timer); S.busy = false; S.interrupt = null; }, timer = setTimeout(() => { over(); open(); }, workMs);
  S.interrupt = () => { over(); render(); };
  render();
}

/** The page's lines on a terminal of this width, or null where the file asks for none of its ways. What has no room is cut at the foot, by whoever draws them. */
export function usageLines(W) {
  const { weekPct, tall = false, limitedUntil } = readUsage();
  if (!tall && !limitedUntil) return null;
  const old = Date.now() - openedAt < REFRESH_MS, pct = old ? Math.max(0, weekPct - 1) : weekPct;
  const bar = (p) => `  ${'█'.repeat(Math.round(p / 2)).padEnd(50)} ${p}% used`;
  const session = [
    L('  Session', COLOR.bold), L('  Estimated cost:         $0.0000'), L('  Total duration (API):   0s'), L('  Total duration (wall):  14s'), L('  Total code changes:     0 lines added, 0 lines removed'),
    L('  Usage:                  0 input, 0 output, 0 cache read, 0 cache write'), L(),
  ];
  const head = [
    L(), L("  ✉ You've got mail · a letter from the Claude Code team · /letter to open", COLOR.gray), L('▔'.repeat(W), COLOR.dim), L('  Settings  Status   Config   Usage   Stats', COLOR.bold), L(), L(),
    ...ART.map((l) => L(l, COLOR.dim)), L(), L(),
  ];
  if (limitedUntil) return [...head, L(`  ✘ The usage page is rate limited until ${limitedUntil}.`, COLOR.red), L(), ...session, L('  ←/→ to switch · r to retry · esc to close', COLOR.gray)];
  return [
    ...head, L('  Current week (all models) · Up to 2x', COLOR.bold), L(bar(pct)), L('  Resets Jan 5, 2027, 9pm (Etc/UTC) · day 3 of 7', COLOR.gray), L('  Up to 2x usage until Jan 3, 4pm PT · Terms apply: clau.de/2x-terms', COLOR.gray), L(),
    ...(old ? [] : [L('  Current week (Fable)', COLOR.bold), L(bar(31)), L('  Resets Jan 5, 2027, 9pm (Etc/UTC)', COLOR.gray), L()]),
    L("  What's contributing to your usage?", COLOR.bold), L('  Approximate · sessions on this computer only', COLOR.gray), L(), L(`  ${SCANS[Math.floor(Date.now() / 120) % SCANS.length]} Scanning local sessions…`), L(),
    ...(old ? [] : [L('  Usage credits', COLOR.bold), L("  You're out of usage credits · /usage-credits to buy more", COLOR.gray), L()]), L('  Fast mode draws from usage credits, even if your plan has usage left.', COLOR.gray), L(),
    ...(old ? [L('  Refreshing usage…', COLOR.gray), L()] : []), ...session, L('  ←/→ to switch · esc to close', COLOR.gray),
  ];
}
