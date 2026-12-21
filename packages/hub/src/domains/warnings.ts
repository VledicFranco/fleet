// What the domains file names that this Fleet does not have, or gives to no session (ADR-021), in sentences: never a reason
// to refuse the file, since an account may be added and a computer connected later. A folder is asked of the computers
// connected now: one that is a link there would match no session, because a computer gives a session's folder with its links
// followed. Two need no asking: one written as none of Fleet's computers writes a folder, told also while they are away, and
// one with a root of the computer inside it.
import { folderKey, isPluginSecret, type Domain, type DomainFolder, type NodeInfo } from '@fleet/protocol';
import { ignoresCase } from '../rules/index.ts';
import type { AskFolder } from './ask.ts';

/** The names Fleet has; `secrets` left out: they are not checked. */
export interface KnownNames { nodes: ReadonlySet<string>; accounts: ReadonlySet<string>; secrets?: ReadonlySet<string> }

export function nameWarnings(domains: readonly Domain[], known: KnownNames): string[] {
  const all = domains.flatMap((d) => [
    ...d.folders.flatMap((f) => (f.node === undefined || known.nodes.has(f.node) ? [] : [`${d.id} has a folder on the computer ${f.node}, and no computer of Fleet has that name`])),
    ...d.accounts.filter((a) => !known.accounts.has(a)).map((a) => `${d.id} has the account ${a}, and Fleet has none of that name`),
    ...(known.secrets ? d.secrets : []).flatMap((s) => {
      if (isPluginSecret(s)) return [`${d.id} has the secret ${s}, a name kept for a plugin: no session is ever given it`];
      return known.secrets?.has(s) ? [] : [`${d.id} has the secret ${s}, and the vault has none of that name`];
    }),
  ]);
  return [...new Set(all)];
}

/**
 * Whether one of the computer's roots is the folder or is inside it. Its sessions are all inside its roots, which it reports
 * with their links followed, so those are in the folder; asked, it would only say that it runs none in the folder itself.
 */
function hasRootIn(n: NodeInfo, folder: string): boolean {
  const key = (p: string) => `${folderKey(p, ignoresCase(n.os))}/`;
  return n.roots.some((r) => key(r).startsWith(key(folder)));
}

/** `nodes`: every computer of Fleet; those online are asked. */
export async function folderWarnings(domains: readonly Domain[], nodes: readonly NodeInfo[], ask: AskFolder): Promise<string[]> {
  // Those on a server last: when it is off, its computer is asked about no folder after it.
  const onServer = (f: DomainFolder) => Number(f.path.startsWith('\\\\'));
  const folders = domains.flatMap((d) => d.folders.map((f) => ({ d, f }))).sort((a, b) => onServer(a.f) - onServer(b.f));
  const all = await Promise.all(folders.map(({ d, f }) => folderWarning(d.id, f, nodes, ask)));
  return [...new Set(all.flat())];
}

async function folderWarning(domain: string, f: DomainFolder, nodes: readonly NodeInfo[], ask: AskFolder): Promise<string[]> {
  const named = nodes.filter((n) => f.node === undefined || n.name === f.node);
  const posix = f.path.startsWith('/');
  const there = named.filter((n) => n.os.startsWith('win32') === !posix);
  if (named.length && !there.length) return [`${domain} has the folder ${f.path}, and ${f.node ?? 'every computer of Fleet'} writes its folders like ${posix ? 'C:\\code' : '/home/me/code'}`];
  // Without a computer's name it may be on any that writes paths this way, and need not be on each.
  const answers = await Promise.all(there.filter((n) => n.online).map(async (n) => ({ n, a: hasRootIn(n, f.path) ? { cwd: f.path } : await ask(n.id, f.path) })));
  const refused = answers.flatMap(({ a }) => (a && 'refused' in a ? [a.refused] : []));
  // Only when each of them said no: one that did not say may be the one that has it.
  if (refused.length && refused.length === answers.length) {
    return [f.node === undefined ? `${domain} has the folder ${f.path}, and no computer connected now runs sessions there` : `${domain} has the folder ${f.path} on ${f.node}, which runs no session there: ${refused[0]}`];
  }
  return answers.flatMap(({ n, a }) => {
    if (a && 'stillAt' in a) return [`${n.name} did not say in time what the folder ${a.stillAt} is (if it is on a server, is that on?), and was asked about no other after it`];
    if (a && 'unasked' in a) return [`${n.name} answers slowly, and the time for this report was up before it was asked about every folder of the file: some were not checked`];
    if (!a || !('cwd' in a) || folderKey(a.cwd, ignoresCase(n.os)) === folderKey(f.path, ignoresCase(n.os))) return [];
    return [`${domain} has the folder ${f.path}, which on ${n.name} is ${a.cwd} (a link, a short name or other capitals): write that one, or its sessions are in another domain`];
  });
}
