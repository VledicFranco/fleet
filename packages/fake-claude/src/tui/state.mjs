// The TUI's state: which screen is up, the conversation, the input line, a pending permission, the queue. Plus the
// account folder's own facts (trusted folders, usage) and restoring a resumed conversation from its transcript.
import fs from 'node:fs';
import { opts, cwd, transcriptPath, FILES, readJson, COLOR } from './config.mjs';

export const S = {
  screen: 'main', themeSel: 0, loginSel: 0, code: '', trustSel: 0,
  input: '', conv: [], busy: false, mode: opts.mode || 'default', permission: null, usagePanel: false, agentView: false, moveTo: null, offer: null,
  startedAs: null, accountSel: 0, // account.mjs: the login a resumed conversation began under, and the marked answer
  hosts: new Set(), // the websites the sandbox lets commands reach
  statusText: null, turns: 0, queue: [], interrupt: null, started: false, exiting: false, ctrlCAt: 0, note: null,
  // context.mjs: what hooks told the model, what of it the transcript does not hold yet, whether hooks of a start run.
  context: [], unsaved: [], starting: false, compacted: false, lastReplyAt: null,
};

/** --resume: the transcript must exist in this config dir (that is what a handoff copies). */
export function restoreConversation() {
  const history = [];
  if (opts.resume) {
    if (!fs.existsSync(transcriptPath)) { process.stdout.write(`No conversation found with session ID: ${opts.resume}\n`); process.exit(1); }
    for (const line of fs.readFileSync(transcriptPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { history.push(JSON.parse(line)); } catch {}
    }
  }
  S.startedAs = history.find((h) => h.account)?.account ?? null;
  for (const h of history) {
    const content = typeof h.message?.content === 'string' ? h.message.content : '';
    if (h.type === 'compacted') { S.conv = []; S.context = []; }
    else if (h.type === 'context') S.context.push(content);
    else if (h.type === 'user') S.conv.push({ text: `❯ ${content}`, color: COLOR.gray });
    else if (h.type === 'assistant') {
      S.conv.push({ text: `⏺ ${content}` }, { text: '✻ Baked for 1s', color: COLOR.dim });
      S.lastReplyAt = Date.parse(h.timestamp) || null;
    }
  }
}

export const isTrusted = () => {
  const list = readJson(FILES.trusted, []);
  let real = cwd; try { real = fs.realpathSync(cwd); } catch {}
  return Array.isArray(list) && list.some((t) => { if (t === cwd || t === real) return true; try { return fs.realpathSync(t) === real; } catch { return false; } });
};
/** `refused`: its plan has ended or is unpaid, so every turn is refused and `/usage` has no figures. */
export const readUsage = () => ({ weekPct: 10, sessionPct: 5, refused: false, ...readJson(FILES.usage, {}) });
