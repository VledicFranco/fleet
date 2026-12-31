// Building the `claude` command line, environment and per-session --settings (RFC §4.1).
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_CREDENTIAL_ENV } from '@fleet/protocol';

export const hookRelayScript = fileURLToPath(new URL('../relay/hook-relay.mjs', import.meta.url));
export const statuslineRelayScript = fileURLToPath(new URL('../relay/statusline-relay.mjs', import.meta.url));

/**
 * Never inherited by a session: Claude credentials (P-3), Claude Code's own nesting markers, and Fleet's own secrets.
 * A session runs the owner's prompts and whatever a page or a file tells it, so it must not hold the node's or the
 * hub's credentials (FLEET_NODE_TOKEN would let it connect as the node; FLEET_API_TOKEN act as the supervisor, whose
 * MCP server gets that token in its own config instead), the owner's tokens (and FLEET_HUB_PASSWORD, unused since ADR-013 but perhaps still set by an old .env), the datastores' URLs (they
 * carry passwords), Fleet's Gemini key (the hub's alone: ADR-005), or another session's vault grant (its own is added back by the node, ADR-010).
 */
export const STRIPPED_ENV = [
  ...CLAUDE_CREDENTIAL_ENV, 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'GEMINI_API_KEY',
  'FLEET_VAULT_URL', 'FLEET_VAULT_TOKEN', 'FLEET_NODE_TOKEN', 'FLEET_API_TOKEN', 'FLEET_OWNER_TOKEN', 'FLEET_HUB_PASSWORD',
  'FLEET_MONGO_URL', 'FLEET_PG_URL',
];

/** Claude Code's default config dir (used when CLAUDE_CONFIG_DIR is unset). */
export const DEFAULT_CONFIG_DIR = path.join(os.homedir(), '.claude');

/**
 * True for the default dir. Claude Code keys its stored login (macOS keychain entry) on whether
 * CLAUDE_CONFIG_DIR is set at all, so `CLAUDE_CONFIG_DIR=~/.claude` is a *different*, logged-out
 * identity from plain `claude`. An adopted default dir must therefore run with the variable unset.
 */
export function isDefaultConfigDir(dir: string, home = os.homedir()): boolean {
  return path.resolve(dir) === path.resolve(home, '.claude');
}

/**
 * What every claude of Fleet's runs with. The last one turns off Claude Code's question «This session belongs to another account», at which a session that
 * goes on under another of the owner's logins (a handoff, a rotation, an account logged in anew) would wait for a person (ADR-036). Known of it is only what
 * Claude Code's changelog says (2.1.339). What a session starts has it too.
 */
const ALWAYS = { TERM: 'xterm-256color', COLORTERM: 'truecolor', CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1' };

export function buildClaudeEnv(base: NodeJS.ProcessEnv, configDir: string, extra: Record<string, string> = {}, home = os.homedir()): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !STRIPPED_ENV.includes(k) && k !== 'CLAUDE_CONFIG_DIR') env[k] = v;
  Object.assign(env, ALWAYS);
  if (!isDefaultConfigDir(configDir, home)) env.CLAUDE_CONFIG_DIR = configDir;
  return { ...env, ...extra };
}

/** Each at the start of a line: a conversation, which can hold the same words, is drawn behind a mark (`❯`, `⏺`) or indented. */
const IN_BACKGROUND = /^[A-Za-z].*\brunning (?:in the|as a) background\b/m, NONE = /^(?:Error: )?No conversation found\b/m;

/**
 * Why `claude --resume … --settings …` would not go on in that conversation, by what it printed before it ended with status 1: it runs in the background, which it says with the
 * command that opens it or lists it, or no transcript of it holds one (https://code.claude.com/docs/en/sessions, read 2026-12-24; the words of 2.1.177 in
 * https://github.com/anthropics/claude-code/issues/70170). Null: it says neither.
 */
export function resumeRefused(printed: string): 'background' | 'none' | null {
  const text = printed.replace(/\r|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[\d*(?:;1?)?H/g, '\n').replace(/\x1b\[[\d;]*[A-Hf]/g, ' ') // the cursor put at a line's start, or elsewhere
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  return IN_BACKGROUND.test(text) && /\bclaude (?:attach|agents)\b/.test(text) ? 'background' : NONE.test(text) ? 'none' : null;
}

export interface ClaudeArgsInput {
  /** The conversation's id: the session's own, until Claude Code goes on under another. */
  sessionId: string;
  resume: boolean;
  name?: string;
  model?: string | null;
  permissionMode?: string | null;
  settingsFile: string;
  mcpConfigFile?: string;
  appendSystemPrompt?: string;
  allowedTools?: string[];
  /** Nothing but words in and words out: no tools, no MCP server (the account's own included), no slash commands, whatever else is asked for here. */
  sealed?: boolean;
  /** Only its own screens are read: none of the MCP servers that the account, a plugin or a folder has configured is started. */
  check?: boolean;
}

export function buildClaudeArgs(i: ClaudeArgsInput): string[] {
  const a: string[] = [];
  a.push(i.resume ? '--resume' : '--session-id', i.sessionId);
  if (i.name) a.push('-n', i.name);
  a.push('--settings', i.settingsFile);
  if (i.model) a.push('--model', i.model);
  if (i.permissionMode) a.push('--permission-mode', i.permissionMode);
  if (i.sealed) return [...a, '--tools', '', '--strict-mcp-config', '--disable-slash-commands'];
  if (i.check) return [...a, '--strict-mcp-config'];
  if (i.mcpConfigFile) a.push('--mcp-config', i.mcpConfigFile);
  if (i.appendSystemPrompt) a.push('--append-system-prompt', i.appendSystemPrompt);
  if (i.allowedTools?.length) a.push('--allowedTools', ...i.allowedTools);
  return a;
}

/** Events delivered as HTTP hooks straight to the daemon. */
export const HTTP_HOOK_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop', 'StopFailure', 'Notification'] as const;
/** Real Claude Code (2.1.341) does not call HTTP hooks for these; they go through the command relay. */
export const COMMAND_HOOK_EVENTS = ['SessionStart', 'SessionEnd'] as const;

/**
 * Whether this Claude Code tells what it writes as it writes it (the `MessageDisplay` hook, ADR-043): from 2.1.152 on, by its changelog. An older one
 * is not given the hook: before 2.1.101 it left out a whole settings file for one hook it did not know, by the same changelog. Null: not known, so no.
 */
export function tellsWords(version: string | null): boolean {
  const [a, b, c] = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number) ?? [0, 0, 0];
  return a !== 2 ? a > 2 : b !== 1 ? b > 1 : c >= 152;
}
/** Claude Code draws each paragraph once this hook has answered, which the node does before anything else: one that does not answer in this (s, the least there is) is no use. */
const WORDS_TIMEOUT_S = 1;

/** Every tool of the `playwright` MCP server, as a hook's `matcher`: a regular expression, since a plain name would be compared whole and match none. */
export const BROWSER_TOOLS = '^mcp__playwright__.*';

/**
 * The folder a session's browser server writes into, in the session's working folder, anywhere: nothing in it is the project's instructions.
 * A page names the files it has a browser download, so one can be named `CLAUDE.md`, and Claude Code takes a `CLAUDE.md` (or
 * `CLAUDE.local.md`) beside a file it reads for the project's own words: the page as text lies in that same folder. Measured on Claude Code
 * 2.1.341 (Linux) and 2.1.358 (Windows), below a dot folder too: docs/spikes/tui-web/results/2026-12-27-planted-rules.md.
 * Claude Code holds a pattern against the path as a read spelled it, and a file system finds that folder under more spellings than one:
 * any letter case (Windows, macOS), and on Windows its short name (`PLAYWR~1`, or `PL<four hex digits>~1` where four folders beside it
 * begin alike) and its name with a stream's after it (`.playwright-mcp::$INDEX_ALLOCATION`). A read through each got past a pattern that
 * did not name it (same results). So: the name in every case with anything after it, and both shapes of short name. **A list of spellings
 * cannot be shown complete:** a link or junction to the folder under another name is not covered (ADR-040, Consequences).
 */
export const BROWSER_FILES = [
  '**/.[pP][lL][aA][yY][wW][rR][iI][gG][hH][tT]-[mM][cC][pP]*/**',
  '**/[pP][lL][aA][yY][wW][rR]~*/**',
  '**/[pP][lL][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]~*/**',
] as const;

export interface SettingsInput {
  hookUrl: string;          // http://127.0.0.1:<port>/hook/<sid>
  statuslineUrl: string;    // http://127.0.0.1:<port>/statusline/<sid>
  secret: string;
  nodeBin: string;          // absolute path of the node executable
  chainStatusline?: string | null;
  /**
   * A session with a browser (ADR-040): http://127.0.0.1:<port>/hold/<sid>, asked before each of its browser tools runs, and how long
   * Claude Code waits for the answer (s). The node answers once the owner, who can take that browser over, has let go of it.
   */
  holdUrl?: string;
  holdTimeoutS?: number;
  /** What it writes is told as it writes it: for a worker, and a Claude Code that can (`tellsWords`). */
  words?: boolean;
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function buildSessionSettings(i: SettingsInput): Record<string, unknown> {
  const hooks: Record<string, unknown> = {};
  for (const ev of HTTP_HOOK_EVENTS) {
    hooks[ev] = [{ hooks: [{ type: 'http', url: i.hookUrl, headers: { Authorization: `Bearer ${i.secret}` }, timeout: 5 }] }];
  }
  // (PostToolBatch: all the calls of one message are over, and which these were, those that were refused too, which nothing else tells: before the next words.)
  if (i.words) for (const ev of ['MessageDisplay', 'PostToolBatch']) hooks[ev] = [{ hooks: [{ type: 'http', url: i.hookUrl, headers: { Authorization: `Bearer ${i.secret}` }, timeout: WORDS_TIMEOUT_S }] }];
  // A second hook of the browser's tools alone, at its own address (two with one address count as one hook), with a limit as long as its wait:
  // a hook that is cut off does not stop its tool (https://code.claude.com/docs/en/hooks, «HTTP response handling», read 2026-12-26).
  if (i.holdUrl) (hooks.PreToolUse as unknown[]).push({ matcher: BROWSER_TOOLS, hooks: [{ type: 'http', url: i.holdUrl, headers: { Authorization: `Bearer ${i.secret}` }, timeout: i.holdTimeoutS ?? 600 }] });
  for (const ev of COMMAND_HOOK_EVENTS) {
    hooks[ev] = [{ hooks: [{ type: 'command', command: `${q(i.nodeBin)} ${q(hookRelayScript)} ${q(i.hookUrl)} ${q(i.secret)}`, timeout: 5 }] }];
  }
  const chain = i.chainStatusline ? ` ${q(Buffer.from(i.chainStatusline, 'utf8').toString('base64'))}` : '';
  return {
    hooks,
    statusLine: { type: 'command', command: `${q(i.nodeBin)} ${q(statuslineRelayScript)} ${q(i.statuslineUrl)} ${q(i.secret)}${chain}` },
    // After a turn Claude Code can suggest a next prompt, grey in the empty box, and asks a model for each. Fleet cannot tell it from a draft: its own notes wait
    // then, and with the terminal's own cursor in that box what Lysica sends is refused too (box.ts).
    promptSuggestionEnabled: false,
    // Every session, with a browser or without: two can share a working folder, and a file left there outlasts the session that browsed (ADR-040).
    claudeMdExcludes: [...BROWSER_FILES],
  };
}
