// What the domains file names that this Fleet does not have (ADR-021), in sentences: never a reason to refuse the file,
// since an account may be added and a computer connected later. A folder is asked of the computers connected now: one that
// is a link there would match no session, because a computer gives a session's folder with its links followed.
import { folderKey, type Domain, type DomainFolder, type NodeInfo } from '@fleet/protocol';
import { ignoresCase } from '../rules/index.ts';

/** The names Fleet has; `secrets` left out: they are not checked. */
export interface KnownNames { nodes: ReadonlySet<string>; accounts: ReadonlySet<string>; secrets?: ReadonlySet<string> }

export function nameWarnings(domains: readonly Domain[], known: KnownNames): string[] {
  const all = domains.flatMap((d) => [
    ...d.folders.flatMap((f) => (f.node === undefined || known.nodes.has(f.node) ? [] : [`${d.id} has a folder on the computer ${f.node}, and no computer of Fleet has that name`])),
    ...d.accounts.filter((a) => !known.accounts.has(a)).map((a) => `${d.id} has the account ${a}, and Fleet has none of that name`),
    ...d.secrets.filter((s) => known.secrets && !known.secrets.has(s)).map((s) => `${d.id} has the secret ${s}, and the vault has none of that name`),
  ]);
  return [...new Set(all)];
}

/** The folder a computer resolves `path` to, or why it runs no session there. */
export type AskFolder = (nodeId: string, path: string) => Promise<{ cwd: string } | { refused: string } | null>;

/** `connected`: the computers to ask; `ask` answers null for one that did not answer. */
export async function folderWarnings(domains: readonly Domain[], connected: readonly NodeInfo[], ask: AskFolder): Promise<string[]> {
  const all = await Promise.all(domains.flatMap((d) => d.folders.map((f) => folderWarning(d.id, f, connected, ask))));
  return [...new Set(all.flat())];
}

async function folderWarning(domain: string, f: DomainFolder, connected: readonly NodeInfo[], ask: AskFolder): Promise<string[]> {
  // Without a computer's name it may be on any that writes paths this way, and need not be on each.
  const there = connected.filter((n) => (f.node === undefined ? n.os.startsWith('win32') === !f.path.startsWith('/') : n.name === f.node));
  const answers = await Promise.all(there.map(async (n) => ({ n, a: await ask(n.id, f.path) })));
  const links = answers.flatMap(({ n, a }) => (a && 'cwd' in a && folderKey(a.cwd, ignoresCase(n.os)) !== folderKey(f.path, ignoresCase(n.os))
    ? [`${domain} has the folder ${f.path}, which on ${n.name} is a link to ${a.cwd}: write that one, or its sessions are in another domain`] : []));
  const refused = answers.flatMap(({ a }) => (a && 'refused' in a ? [a.refused] : []));
  if (!refused.length || answers.some(({ a }) => a && 'cwd' in a)) return links;
  return [f.node === undefined ? `${domain} has the folder ${f.path}, and no computer connected now runs sessions there` : `${domain} has the folder ${f.path} on ${f.node}, which runs no session there: ${refused[0]}`];
}
