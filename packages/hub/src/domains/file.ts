// The domains file (ADR-021): one JSON file the owner writes, read once, when the hub starts. Its shape and what is
// refused in it are @fleet/protocol's `DomainsFile`; here each problem gets its line, and a file with any ends the start
// before the hub has opened its database or a port, with the exit code its keeper knows (HUB_EXIT_REFUSED).
import fs from 'node:fs';
import path from 'node:path';
import { DomainsFile, HUB_EXIT_REFUSED, type Domain } from '@fleet/protocol';
import { readChecked } from '../json.ts';

/** What the hub knows of the owner's domains while it runs; `file` null: there is none, and every worker is in DEFAULT_DOMAIN. */
export interface DomainsConfig { file: string | null; domains: Domain[] }

/** The file is not taken: every problem found, each as `<file>:<line>: <what>`. */
export class DomainsRefused extends Error { constructor(readonly problems: string[]) { super(problems.join('\n')); } }

/**
 * The domains of the file `named` (FLEET_DOMAINS), or of `<dataDir>/domains.json`. Only that second one may be missing: a
 * path the owner named that leads nowhere would otherwise put every session in DEFAULT_DOMAIN, unseen.
 */
export function loadDomains(named: string | undefined, dataDir: string): DomainsConfig {
  const file = path.resolve(named || path.join(dataDir, 'domains.json'));
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
    if (missing && !named) return { file: null, domains: [] };
    throw new DomainsRefused([`${file}: ${missing ? 'FLEET_DOMAINS names this file, and it is not there' : (e as Error).message}`]);
  }
  const read = readChecked(text, DomainsFile);
  if ('problems' in read) throw new DomainsRefused(read.problems.map((p) => `${file}:${p.line}: ${p.what}`));
  return { file, domains: read.value.domains };
}

/** What the hub starts with; a file with a mistake in it is told, line by line, and ends this process. */
export function domainsOrExit(named: string | undefined, dataDir: string): DomainsConfig {
  try { return loadDomains(named, dataDir); } catch (e) {
    if (!(e instanceof DomainsRefused)) throw e;
    // Written before it returns: what console.error still holds for a pipe would be lost to the exit.
    fs.writeSync(2, [...e.problems, 'the hub does not start until its domains file is right (docs/spec.md «Domains»)'].map((l) => `[fleet-hub] ${l}\n`).join(''));
    process.exit(HUB_EXIT_REFUSED);
  }
}
