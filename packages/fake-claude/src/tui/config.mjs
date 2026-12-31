// What this fake-claude run is: its version, the flags it was started with, the account folder it plays in, the
// session and transcript it serves (a /clear changes both), the test knobs from the environment, and small file helpers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VERSION, argv, configDir, email, FILES, readJson } from './identity.mjs';

const LIMIT_MSG = "You've hit your weekly limit · resets Dec 16 at 10pm";
/** What it says where the account's plan has ended or is unpaid (`refused` in .fake-usage.json), as real Claude Code did on 2026-12-31. */
const REFUSED_MSG = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due · Pay or renew at https://claude.ai/settings/billing (if you just paid, try again shortly)";
const LOG = process.env.FAKE_CLAUDE_LOG;
const log = (...a) => { if (LOG) try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`); } catch {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const fileOrJson = (v) => { if (v == null) return null; const s = String(v).trim(); try { return s.startsWith('{') ? JSON.parse(s) : JSON.parse(fs.readFileSync(s, 'utf8')); } catch { return null; } };

const opts = { sessionId: null, resume: null, name: null, model: null, mode: null, settings: null, mcp: null, appendSystemPrompt: null, sealed: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === '--session-id') opts.sessionId = next();
  else if (a === '--resume' || a === '-r') opts.resume = next();
  else if (a === '-n' || a === '--name') opts.name = next();
  else if (a === '--model') opts.model = next();
  else if (a === '--permission-mode') opts.mode = next();
  else if (a === '--settings') opts.settings = fileOrJson(next());
  else if (a === '--mcp-config') opts.mcp = next();
  else if (a === '--append-system-prompt') opts.appendSystemPrompt = next();
  else if (a === '--tools') opts.sealed = next() === ''; // no tools at all: words in, words out
}
let sessionId = opts.resume || opts.sessionId || crypto.randomUUID();
const cwd = process.cwd();
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
let transcriptPath = path.join(configDir, 'projects', slug, `${sessionId}.jsonl`);
/** /clear, or a copy of the conversation: another session id, and a transcript of its own (importers see both change). */
export function newSession() {
  sessionId = crypto.randomUUID();
  transcriptPath = path.join(path.dirname(transcriptPath), `${sessionId}.jsonl`);
}
const settings = opts.settings || {};
const modelId = opts.model || 'claude-opus-5-5';
const modelDisplay = /haiku/i.test(modelId) ? 'Haiku 5.5' : /sonnet/i.test(modelId) ? 'Sonnet 5.5' : 'Opus 5.5';
const DELAY = Number(process.env.FAKE_CLAUDE_DELAY_MS ?? 400);
/** What it answers, in place of the echo, to a prompt that holds these words; a list is a turn, step by step (words.mjs). */
const ANSWERS = Object.entries(JSON.parse(process.env.FAKE_CLAUDE_ANSWERS ?? '{}'));
const PCT_PER_PROMPT = Number(process.env.FAKE_CLAUDE_PCT_PER_PROMPT ?? 1);
let mcpLine = null;
/** The servers its --mcp-config names, each as Claude Code reads a stdio one: `{command, args, env}`. */
let mcpServers = {};
if (opts.mcp != null) {
  const m = fileOrJson(opts.mcp);
  if (m && m.mcpServers && typeof m.mcpServers === 'object') mcpServers = m.mcpServers;
  mcpLine = m && m.mcpServers ? `MCP servers: ${Object.keys(m.mcpServers).join(', ')}` : 'MCP servers: (invalid config)';
}

const COLOR = { orange: '\x1b[38;2;215;119;87m', gray: '\x1b[38;5;245m', dim: '\x1b[38;5;240m', red: '\x1b[38;2;255;107;128m', yellow: '\x1b[38;2;255;193;7m', blue: '\x1b[38;2;177;185;249m', bold: '\x1b[1m', reset: '\x1b[0m' };
const MODES = ['default', 'acceptEdits', 'plan', 'auto'];

export { VERSION, LIMIT_MSG, REFUSED_MSG, argv, configDir, email, FILES, log, sleep, readJson, writeJson, opts, sessionId, cwd, transcriptPath, settings, modelId, modelDisplay, DELAY, ANSWERS, PCT_PER_PROMPT, mcpLine, mcpServers, COLOR, MODES };
