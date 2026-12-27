// What a session's browser server wrote by itself into the session's working folder, taken away when a session that
// had a git worktree of its own is removed (ADR-040, ADR-025). Playwright MCP writes `.playwright-mcp/` there: the
// page as text after each step, its console's lines, and a `.gitignore` of `*`. Git lists those as ignored files, and
// the owner's rule keeps a worktree for any ignored file: every session that browsed would leave its worktree behind.
// Only what the server names by itself and makes again by opening the page goes: a download, a screenshot or a file
// the agent named stays, and keeps the worktree as any other ignored file does. Nothing is reached through a link.
import fs from 'node:fs';
import path from 'node:path';

/** The server's folder in a working folder. */
export const OWN_DIR = '.playwright-mcp';

/** A file the server named by itself and makes again: a page as text or a console's lines, with its time (`page-2026-01-02T03-04-05-678Z.yml`). */
export function ownFile(name: string): boolean {
  return /^(?:page-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.yml|console-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.log)$/.test(name);
}

const plain = (p: string, what: 'file' | 'dir'): boolean => {
  try { const st = fs.lstatSync(p); return what === 'file' ? st.isFile() : st.isDirectory(); } catch { return false; }
};

/**
 * Takes those files out of `cwd`, and the folder with its `.gitignore` once nothing else is in it. Never throws: what
 * cannot be deleted stays, and the worktree's own verdict says so.
 */
export function removeOwnFiles(cwd: string): void {
  const dir = path.join(cwd, OWN_DIR);
  if (!plain(dir, 'dir')) return;
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return; }
  let left = 0;
  for (const name of names) {
    if (name === '.gitignore') continue;
    const file = path.join(dir, name);
    if (!ownFile(name) || !plain(file, 'file')) { left++; continue; }
    try { fs.rmSync(file, { force: true, maxRetries: 3, retryDelay: 100 }); } catch { left++; }
  }
  if (left) return;
  const ignore = path.join(dir, '.gitignore');
  try {
    // Only the server's own `.gitignore` (one line, `*`): another is somebody's file.
    if (plain(ignore, 'file')) { if (fs.readFileSync(ignore, 'utf8').trim() !== '*') return; fs.rmSync(ignore, { force: true }); }
    fs.rmdirSync(dir);
  } catch { /* it stays, and is named by the worktree's verdict */ }
}
