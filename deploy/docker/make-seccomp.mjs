// Writes seccomp-chrome.json: Docker's default seccomp profile plus one rule allowing clone, unshare and setns, the
// calls Chrome's sandbox makes its user namespaces with (Docker allows them only to CAP_SYS_ADMIN, which is far
// more than this). Made from Docker 29.5.3's; run it again from your engine's version when that profile changes:
//   curl -fsSL -o /tmp/default.json https://raw.githubusercontent.com/moby/moby/v29.5.3/profiles/seccomp/default.json
//   node deploy/docker/make-seccomp.mjs /tmp/default.json deploy/docker/seccomp-chrome.json
// tools/docker/compose.test.mjs checks the committed profile is exactly that.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Fleet's one rule, the only difference from Docker's default profile. */
export const FLEET_RULE = Object.freeze({
  comment: "Fleet: Chrome's sandbox makes user namespaces (deploy/docker/README.md)",
  names: Object.freeze(['clone', 'setns', 'unshare']),
  action: 'SCMP_ACT_ALLOW',
});

/** Docker's default `profile` (any earlier Fleet rule taken out) with FLEET_RULE first. Does not change `profile`. */
export function withFleetRule(profile) {
  if (!Array.isArray(profile?.syscalls) || profile.defaultAction !== 'SCMP_ACT_ERRNO') throw new Error("not Docker's default seccomp profile");
  const syscalls = profile.syscalls.filter((r) => !String(r.comment ?? '').startsWith('Fleet:'));
  return { ...profile, syscalls: [{ ...FLEET_RULE, names: [...FLEET_RULE.names] }, ...syscalls] };
}

export const serialize = (profile) => `${JSON.stringify(profile, null, '\t')}\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [src, out] = process.argv.slice(2);
  if (!src || !out) {
    console.error('usage: node make-seccomp.mjs <docker default.json> <seccomp-chrome.json>');
    process.exit(2);
  }
  fs.writeFileSync(out, serialize(withFleetRule(JSON.parse(fs.readFileSync(src, 'utf8')))));
}
