// Transcript location helpers for handoff (RFC §4.6). Transcripts are an internal Claude Code format;
// Fleet only copies the files between account config dirs — it never parses them.
import fs from 'node:fs';
import path from 'node:path';

/** Claude Code's project directory name: cwd with every non-alphanumeric char replaced by '-'. */
export function projectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

export function transcriptPath(configDir: string, cwd: string, sessionId: string): string {
  return path.join(configDir, 'projects', projectSlug(cwd), `${sessionId}.jsonl`);
}

/** An id as Claude Code gives a conversation. It goes on a command line and into a path: nothing else is one. */
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The conversation a transcript is of, by its file's name (what a hook's `transcript_path` holds), or null: it names none. */
export function conversationId(transcript: unknown): string | null {
  if (typeof transcript !== 'string' || !transcript.endsWith('.jsonl')) return null;
  const id = path.basename(transcript, '.jsonl');
  return ID.test(id) ? id : null;
}

/** The folder a transcript is in, where that is one of this account's own projects, or null: it lies elsewhere. */
export function projectFolder(configDir: string, transcript: string): string | null {
  const folder = path.dirname(path.resolve(transcript));
  return path.relative(path.join(configDir, 'projects'), folder) === path.basename(folder) ? folder : null;
}

/** Copies `<id>.jsonl` (and the sibling `<id>/` dir if present) into another account. Returns the new path or null. */
export function copyTranscript(fromFile: string, toConfigDir: string, cwd: string, sessionId: string): string | null {
  if (!fs.existsSync(fromFile)) return null;
  const dest = transcriptPath(toConfigDir, cwd, sessionId);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(fromFile, dest);
  const sideDir = fromFile.replace(/\.jsonl$/, '');
  if (fs.existsSync(sideDir) && fs.statSync(sideDir).isDirectory()) fs.cpSync(sideDir, dest.replace(/\.jsonl$/, ''), { recursive: true });
  return dest;
}
