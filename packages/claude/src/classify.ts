// Screen classifier: the ONLY screen-text logic in Fleet (RFC §6.3). It recognizes states that come
// before hooks fire (trust / onboarding / login gates) plus a few terminal states (limit, /usage
// panel, permission dialog fallback). Strings come from real Claude Code: fixtures/<version>/ holds them per version.
import type { GateKind } from '@fleet/protocol';

export interface ScreenClass {
  gate: GateKind | null;
  /** At the trust gate: what the question is about, and whether the cursor (❯) is on its "Yes". */
  trust: { about: 'folder' | 'repository'; yesSelected: boolean } | null;
  /** Prompt box visible and nothing modal on screen. */
  idlePrompt: boolean;
  busy: boolean;
  permission: { tool: string; summary: string } | null;
  limit: string | null;
  usagePanel: boolean;
  loginUrl: string | null;
  loginSuccess: boolean;
}

const RULE = /^\s*[─━]{10,}/;
/** The question about the Claude in Chrome extension before a session's first prompt (seen on 2.1.353): its title and an option line. */
const CHROME_TITLE = /Claude in Chrome extension detected/;
const CHROME_OPTION = /^\s*(?:❯\s*)?(?:No, keep browser tools off|Yes, use my browser)\s*$/m;

/** The trust question: about a folder (2.1.341), and about a repository (2.1.353). */
const FOLDER_WORDS = /Quick safety check|Yes, I trust this folder|Do you trust the files in this folder/;
const REPO_TITLE = /^\s*Trust this repository\?\s*$/m;
const REPO_OPTION = /^\s*(?:❯\s*)?Yes, I trust this repository\s*$/m;

export function classifyScreen(text: string): ScreenClass {
  const lines = text.split('\n');
  const usagePanel = /Current week \(all models\)/.test(text) && /esc to close|to switch/.test(text);
  let gate: GateKind | null = null;
  if (/Select login method:|Paste code here if prompted|Browse to the following URL to sign in|Login successful\. Press Enter/.test(text)) gate = 'login';
  else if (/Choose the text style that looks best with your terminal|Let's get started\./.test(text)) gate = 'onboarding';

  let permission: ScreenClass['permission'] = null;
  const pm = text.match(/Do you want to (create|make this edit to|edit|overwrite|proceed|run|allow|fetch)\s*([^\n]*?)\?/);
  if (pm && /1\.\s*Yes/.test(text)) {
    const verb = pm[1];
    const tool = verb === 'create' || verb === 'overwrite' ? 'Write' : verb.startsWith('make') || verb === 'edit' ? 'Edit' : verb === 'fetch' ? 'WebFetch' : 'Bash';
    permission = { tool, summary: pm[0].trim() };
  }

  let limit: string | null = null;
  if (!usagePanel) {
    const lm = text.match(/(You've hit your [\w-]+ limit[^\n]*|(?:Claude )?(?:usage|session|weekly|5-hour) limit reached[^\n]*)/i);
    if (lm) limit = lm[1].replace(/^[⎿\s]+/, '').trim();
  }

  const busy = /esc to interrupt/i.test(text);
  let promptBox = false;
  for (let i = 1; i < lines.length - 1; i++) {
    if (/^\s*❯/.test(lines[i]) && RULE.test(lines[i - 1]) && lines.slice(i + 1, i + 4).some((l) => RULE.test(l))) { promptBox = true; break; }
  }
  // These take the prompt box's place: with the box (or another dialog) on screen, the same words are a conversation quoting
  // them. The Chrome one is a setup question only the owner answers, so it is an onboarding gate.
  if (!promptBox && !permission && !usagePanel) {
    if (FOLDER_WORDS.test(text) || (REPO_TITLE.test(text) && REPO_OPTION.test(text))) gate = 'trust';
    else if (!gate && CHROME_TITLE.test(text) && CHROME_OPTION.test(text)) gate = 'onboarding';
  }
  const yes = gate === 'trust' ? text.match(/❯\s*(?:\d\.\s*)?Yes, I trust this (folder|repository)/) : null;
  const trust: ScreenClass['trust'] = gate === 'trust' ? { about: REPO_TITLE.test(text) ? 'repository' : 'folder', yesSelected: yes !== null } : null;
  const idlePrompt = promptBox && !gate && !permission && !usagePanel;

  const url = text.replace(/\n/g, '').match(/(https:\/\/[^\s]*oauth[^\s]*)/);
  return {
    gate,
    trust,
    idlePrompt,
    busy,
    permission,
    limit,
    usagePanel,
    loginUrl: url ? url[1] : null,
    loginSuccess: /Login successful/.test(text),
  };
}

export interface ParsedUsage { sessionPct: number | null; sessionResetsText: string | null; weekPct: number | null; weekResetsText: string | null }

/** Parses the `/usage` panel (RFC S-11). Returns null when the panel isn't fully rendered yet. */
export function parseUsagePanel(text: string): ParsedUsage | null {
  if (!/Current week \(all models\)/.test(text)) return null;
  const grab = (label: RegExp): { pct: number | null; resets: string | null } => {
    const lines = text.split('\n');
    const idx = lines.findIndex((l) => label.test(l));
    if (idx < 0) return { pct: null, resets: null };
    let pct: number | null = null;
    let resets: string | null = null;
    for (let i = idx + 1; i < Math.min(lines.length, idx + 5); i++) {
      const m = lines[i].match(/(\d{1,3})%\s*used/);
      if (m && pct === null) pct = Number(m[1]);
      const r = lines[i].match(/Resets\s+(.+?)\s*$/);
      if (r && resets === null) resets = r[1].trim();
      if (i > idx + 1 && /^\s*(Current|What's|Usage credits|Session)\b/.test(lines[i])) break;
    }
    return { pct, resets };
  };
  const week = grab(/^\s*Current week \(all models\)/);
  if (week.pct === null) return null;
  const sess = grab(/^\s*Current session\s*$/);
  return { sessionPct: sess.pct, sessionResetsText: sess.resets, weekPct: week.pct, weekResetsText: week.resets };
}
