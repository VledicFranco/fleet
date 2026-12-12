// Workdir picker: directories under the configured roots (depth 2). Git repos first, most recently
// touched first, so the repos the owner is actually working in are at the top.
import fs from 'node:fs';
import path from 'node:path';
import type { WorkdirItem } from '@fleet/protocol';

const SKIP = new Set(['node_modules', 'dist', 'build', 'target', '.git']);

export function listWorkdirItems(roots: string[], query = '', limit = 300): WorkdirItem[] {
  const out: WorkdirItem[] = [];
  const visit = (dir: string, depth: number, root: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const git = entries.some((e) => e.name === '.git');
    let mtime = 0;
    try { mtime = fs.statSync(git ? path.join(dir, '.git') : dir).mtimeMs; } catch { /* unreadable */ }
    out.push({ path: dir, name: path.basename(dir) || dir, git, root: depth === 0, parent: depth === 0 ? '' : path.relative(root, path.dirname(dir)), mtime });
    if (depth >= 2) return;
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) visit(path.join(dir, e.name), depth + 1, root);
  };
  for (const r of roots) visit(r, 0, r);
  const q = query.trim().toLowerCase();
  // Rank a query match: name starts with it, name contains it, path contains it.
  const rank = (d: WorkdirItem) => { const n = d.name.toLowerCase(); return n.startsWith(q) ? 0 : n.includes(q) ? 1 : 2; };
  return out
    .filter((d) => !q || d.path.toLowerCase().includes(q))
    // Without a query the roots come first, so "the whole folder" is always offered however many repos there are.
    .sort((a, b) => (q ? rank(a) - rank(b) : Number(b.root) - Number(a.root)) || Number(b.git) - Number(a.git) || b.mtime - a.mtime || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export function listWorkdirs(roots: string[], query = '', limit = 300): string[] {
  return listWorkdirItems(roots, query, limit).map((d) => d.path);
}
