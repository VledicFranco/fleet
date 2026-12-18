// Writes seccomp-chrome.json: Docker's default seccomp profile plus one rule allowing clone, unshare and setns, the
// calls Chrome's sandbox makes its user namespaces with (Docker allows them only to CAP_SYS_ADMIN, which is far
// more than this). Made from Docker 29.5.3's; run it again from your engine's version when that profile changes:
//   curl -fsSL -o /tmp/default.json https://raw.githubusercontent.com/moby/moby/v29.5.3/profiles/seccomp/default.json
//   node deploy/docker/make-seccomp.mjs /tmp/default.json deploy/docker/seccomp-chrome.json
import fs from 'node:fs';

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error('usage: node make-seccomp.mjs <docker default.json> <seccomp-chrome.json>');
  process.exit(2);
}
const profile = JSON.parse(fs.readFileSync(src, 'utf8'));
if (!Array.isArray(profile.syscalls) || profile.defaultAction !== 'SCMP_ACT_ERRNO') throw new Error(`${src} is not Docker's default seccomp profile`);
profile.syscalls = profile.syscalls.filter((r) => !String(r.comment ?? '').startsWith('Fleet:'));
profile.syscalls.unshift({
  comment: "Fleet: Chrome's sandbox makes user namespaces (deploy/docker/README.md)",
  names: ['clone', 'setns', 'unshare'],
  action: 'SCMP_ACT_ALLOW',
});
fs.writeFileSync(out, `${JSON.stringify(profile, null, '\t')}\n`);
