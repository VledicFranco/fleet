// A domain (A-14, ADR-021): one of the owner's lives (a job, a side business, the home), as the owner writes it in the one
// JSON file the hub reads when it starts: which folders are its, and which Claude accounts, vault secrets, tools and
// channels it has. Here are the file's shape and every reason to refuse one. Whether a file is right depends on the file
// alone, never on what is connected, and each problem carries the path of what is wrong, which the hub turns into a line.
// A name of something that may not exist yet (a computer, an account, a secret, a tool, a channel) is never refused: the
// hub warns. The file grows by optional keys only: the files owners have must go on being read.
import { z } from 'zod';
import { VaultName } from './model.ts';

/**
 * The domain of a worker no other domain has: what no domain of the file lists is here, so without a file this is
 * everything. It is not in the file nor in any list of domains, and it has no name of its own.
 */
export const DEFAULT_DOMAIN = 'default';

/**
 * What everything else refers to a domain by (a session, a connection, a note, a contact): it stays when the name
 * changes. Never give one to another life later: what the first one left would be the second one's.
 */
export const DomainId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'an id has only lowercase letters, digits and -, starts with a letter, and is at most 32 long');

/** A full path as Windows writes it: `C:\code`, `C:/code` or `\\server\share`. */
const WINDOWS = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/**
 * A full path as two of them are compared, the one home of this rule: no `/` at the end or twice (`/` itself is the empty
 * key, so `key + '/'` starts everything inside a folder), accents in one form, and on Windows `/` for `\`. `ignoreCase`
 * for a computer whose file system does (Windows, macOS). Links are not followed here: the computer has done that to a
 * session's folder, and the file holds the folder itself.
 */
export function folderKey(path: string, ignoreCase: boolean): string {
  const slashes = WINDOWS.test(path) ? path.replace(/\\/g, '/') : path;
  const key = (path.startsWith('\\\\') ? '/' : '') + slashes.normalize('NFC').replace(/\/+/g, '/').replace(/\/$/, '');
  return ignoreCase ? key.toLowerCase() : key;
}

/** A folder of a domain, with everything inside it but what is listed deeper in another domain (the deepest one has it). */
export const DomainFolder = z.object({
  path: z.string().max(1000)
    // "D:\bakery" is JSON for D:, a backspace and "akery": it would be a folder no computer has, and nobody would see why.
    .refine((p) => !/[\u0000-\u001f]/.test(p), 'a folder has no control characters: in JSON each \\ of a path is written \\\\')
    .refine((p) => p.startsWith('/') || WINDOWS.test(p), 'a folder is a full path, such as /home/me/code or C:\\code, without ~ or variables')
    // On Windows this would be the server's folder `\\server\share` in a spelling no computer reports, elsewhere /server/share.
    .refine((p) => !p.startsWith('//'), 'a folder starts with one /; one on a server is "\\\\\\\\server\\\\share" in JSON')
    .refine((p) => !p.split(/[\\/]/).some((part) => part === '.' || part === '..'), 'a folder is written without . or ..')
    .refine((p) => !p.includes('*'), 'a folder is written without *: it has everything inside it'),
  /** Only on the computer of this name (its FLEET_NODE_NAME); left out, on every computer that has the path. */
  node: z.string().min(1).max(100).optional(),
}).strict();
export type DomainFolder = z.infer<typeof DomainFolder>;

const Names = z.array(z.string().min(1).max(64)).default(() => []);
const QUIET = 'whole days, 1 to 90';

/**
 * One domain. What it does not list it does not have, and a list left out is an empty one. A folder is one domain's; an
 * account, a secret, a tool or a channel may be listed by several.
 */
export const Domain = z.object({
  id: DomainId.refine((id) => id !== DEFAULT_DOMAIN, `${DEFAULT_DOMAIN} is what no domain has; give this one another id`),
  /** How Fleet shows it and Lysica says it. */
  name: z.string().trim().min(1).max(60),
  folders: z.array(DomainFolder).default(() => []),
  /** Claude accounts, by the name they have in Fleet: on every computer that has one of that name. */
  accounts: Names,
  /** Vault secrets its sessions may be granted (ADR-010): names, never values. */
  secrets: z.array(VaultName).default(() => []),
  /** What its sessions may use besides Claude Code's own tools, by name. */
  tools: Names,
  /** Where it hears from and speaks to people, by name. */
  channels: Names,
  /** Its own patience (V-17): after so many whole days without a word one of its workstreams comes back to Lysica. Left out, after 3. */
  quietDays: z.number().int(QUIET).min(1, QUIET).max(90, QUIET).optional(),
}).strict();
export type Domain = z.infer<typeof Domain>;

/** The whole file. A key it does not know is refused: a misspelt list would be an empty one, and nobody would see it. */
export const DomainsFile = z.object({ domains: z.array(Domain) }).strict().superRefine((file, ctx) => {
  const ids = new Set<string>();
  const claims: Array<{ key: string; node?: string; domain: number }> = [];
  file.domains.forEach((d, domain) => {
    if (ids.has(d.id)) ctx.addIssue({ code: 'custom', path: ['domains', domain, 'id'], message: `another domain already has the id ${d.id}` });
    ids.add(d.id);
    d.folders.forEach(({ path, node }, i) => {
      // Upper and lower case count as one here even for Linux: which computer has the path is not known from the file.
      const key = folderKey(path, true);
      const other = claims.find((c) => c.domain !== domain && c.key === key && (c.node === undefined || node === undefined || c.node === node));
      if (other) ctx.addIssue({ code: 'custom', path: ['domains', domain, 'folders', i, 'path'], message: `the domain ${file.domains[other.domain].id} already has this folder` });
      claims.push({ key, node, domain });
    });
  });
});
export type DomainsFile = z.infer<typeof DomainsFile>;

/** A domain as everyone with access to the hub sees it (FleetState), Lysica included. */
export type DomainBrief = Pick<Domain, 'id' | 'name'>;

/** `GET /api/domains`, the owner's only: it names secrets Lysica may not know of. */
export interface DomainsReport {
  /** The file this hub read when it started; null: there was none. */
  file: string | null;
  domains: Domain[];
  /**
   * In sentences: what the file names and this Fleet does not have now or gives to no session, folders that are spelled
   * otherwise there, are not there, can be on no computer of Fleet or were not found out about in time, and the sessions on
   * record in another domain than the file gives their folder now.
   */
  warnings: string[];
}
