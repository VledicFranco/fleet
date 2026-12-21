// Which domain a folder is in (ADR-021), pure: the one with the deepest folder around it, on that computer or on any.
import { DEFAULT_DOMAIN, folderKey, type Domain } from '@fleet/protocol';
import { ignoresCase } from '../rules/index.ts';

/** `cwd` as its computer resolved it (links followed); `node` is that computer's name, `os` what it reports as its system. */
export function domainOf(domains: readonly Domain[], at: { cwd: string; node?: string; os?: string }): string {
  const key = (p: string) => `${folderKey(p, ignoresCase(at.os))}/`;
  const cwd = key(at.cwd);
  let deepest = { id: DEFAULT_DOMAIN, length: 0 };
  for (const d of domains) for (const f of d.folders) {
    if (f.node !== undefined && f.node !== at.node) continue;
    const folder = key(f.path);
    if (cwd.startsWith(folder) && folder.length > deepest.length) deepest = { id: d.id, length: folder.length };
  }
  return deepest.id;
}
