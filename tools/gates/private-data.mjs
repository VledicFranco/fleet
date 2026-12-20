// G-PRIVATE-DATA: the repository is public, so no secret and no personal detail is ever committed (CLAUDE.md, "No
// secrets or personal data"): no token or private key, no real email address, no home directory with a real user
// name, no time zone that places the owner. Fixtures copied from real Claude Code screens are where this slips in:
// replace the detail with a placeholder (`/home/me`, `someone@example.com`, `Etc/UTC`) before committing.
// Binary files (screenshots) cannot be read here: look at each one before committing it.
import { EXC, read, unreasonedExceptions } from './checkout.mjs';

const TEXT = /\.(ts|tsx|mts|mjs|cjs|js|jsx|json|ya?ml|md|txt|css|html|sh|toml|jsonl)$|(^|\/)(\.gitignore|\.npmrc|LICENSE|NOTICE)$|^[^.]+$/;
const SKIP = /(^|\/)(node_modules|dist)\/|package-lock\.json$/;
const PLACEHOLDER_USERS = new Set(['me', 'you', 'user', 'owner', 'runner', 'runneradmin', 'public', 'default', 'example', 'name', 'someone', 'username', '...']);
const EMAIL_OK = /@(example\.(com|org|net)|anthropic\.com|users\.noreply\.github\.com)$|^git@github\.com$/i;

const RULES = [
  { what: 'an Anthropic API key', re: /sk-ant-[A-Za-z0-9_-]{16,}/g },
  { what: 'a GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { what: 'a Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { what: 'an AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { what: 'a private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { what: 'an npm token', re: /\bnpm_[A-Za-z0-9]{30,}/g },
];

/** Pure: the findings in one file's text. */
export function privateDataFindings(rel, text) {
  const out = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    for (const r of RULES) if (r.re.test(line)) out.push(`${at}: looks like ${r.what}; never commit a secret (rotate it if it was real)`);
    for (const r of RULES) r.re.lastIndex = 0;
    for (const m of line.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g)) {
      if (!EMAIL_OK.test(m[0])) out.push(`${at}: an email address (${m[0]}); use someone@example.com`);
    }
    for (const m of line.matchAll(/(?:^|[^A-Za-z0-9_])(?:(?:\/(?:mnt|cygdrive))?\/[a-z](?=\/))?\/(Users|home)\/([A-Za-z0-9_.-]+)/g)) {
      if (!PLACEHOLDER_USERS.has(m[2].toLowerCase()) && !/^[<$]/.test(m[2])) out.push(`${at}: a home directory with a user name (/${m[1]}/${m[2]}); use /home/me or ~`);
    }
    for (const m of line.matchAll(/(?:^|[^A-Za-z0-9_])[A-Za-z]:\\+Users\\+([A-Za-z0-9_.-]+)/gi)) {
      if (!PLACEHOLDER_USERS.has(m[1].toLowerCase())) out.push(`${at}: a Windows home directory with a user name (${m[1]}); use /home/me or ~`);
    }
    for (const m of line.matchAll(/\b(America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Indian|Antarctica)\/[A-Z][A-Za-z_]+(\/[A-Z][A-Za-z_]+)?/g)) {
      out.push(`${at}: a time zone (${m[0]}) can place the owner; use Etc/UTC`);
    }
  });
  return out;
}

/** Pure: the errors for these texts ({ rel: text }) with these exceptions ({ "<file>:<line>": reason }). */
export function privateDataErrors(texts, excused) {
  const errors = [];
  const used = new Set();
  for (const [rel, text] of Object.entries(texts)) {
    for (const e of privateDataFindings(rel, text)) {
      const at = e.slice(0, e.indexOf(': '));
      if (excused[at]) used.add(at); else errors.push(e);
    }
  }
  // An entry that excuses nothing any more is stale: left in place it would hide the next leak on that line.
  for (const at of Object.keys(excused)) if (!used.has(at)) errors.push(`${at}: now passes; delete its G-PRIVATE-DATA entry from tools/gates/exceptions.json`);
  return errors;
}

export function gPrivateData(files) {
  const texts = {};
  for (const rel of files) {
    if (!TEXT.test(rel) || SKIP.test(rel)) continue;
    let text;
    try { text = read(rel); } catch { continue; }
    if (!text.includes('\0')) texts[rel] = text;
  }
  return [...unreasonedExceptions('G-PRIVATE-DATA'), ...privateDataErrors(texts, EXC['G-PRIVATE-DATA'] ?? {})];
}

export function privateDataSelftest(t) {
  const f = (s) => privateDataFindings('x.md', s);
  // The samples are assembled at run time, so this file never holds what it looks for.
  const j = (...parts) => parts.join('');
  t(f(j('key sk-', 'ant-api03-', 'A'.repeat(24))).length === 1, 'G-PRIVATE-DATA catches an Anthropic key');
  t(f(j('token gh', 'p_', 'abcdefghijklmnopqrstuvwxyz0123')).length === 1, 'G-PRIVATE-DATA catches a GitHub token');
  t(f(j('-----BEGIN OPENSSH ', 'PRIVATE KEY-----')).length === 1, 'G-PRIVATE-DATA catches a private key');
  t(f(j('mail jane.doe', '@', 'acme.io')).length === 1 && f('mail someone@example.com, noreply@anthropic.com').length === 0, 'G-PRIVATE-DATA catches a real email, not a placeholder');
  t(f(j('in /Users', '/jane/Repositories/x')).length === 1 && f('in /home/me/.claude and /Users/<name>').length === 0, 'G-PRIVATE-DATA catches a home path with a real user name, not a placeholder');
  for (const home of [j('C:\\Users', '\\jane\\x'), j('C:\\\\Users', '\\\\jane'), j('C:/Users', '/jane/x'), j('/c/Users', '/jane/x'), j('/mnt/c/Users', '/jane/x')]) t(f(`in ${home}`).length === 1, `G-PRIVATE-DATA catches a Windows home path (${home.replace('jane', '…')})`);
  t(f('in C:\\Users\\me\\x, C:\\Users\\...\\x, C:\\Users\\Public and /c/Users/<name>').length === 0, 'G-PRIVATE-DATA leaves a Windows placeholder alone');
  t(f(j('Resets 3pm (Pacific', '/Auckland)')).length === 1 && f('Resets 3pm (Etc/UTC)').length === 0, 'G-PRIVATE-DATA catches a time zone that places the owner');
  t(f("import x from '@fleet/protocol';").length === 0, 'G-PRIVATE-DATA leaves scoped package names alone');
  const leak = { 'a.md': j('ok\nmail jane.doe', '@', 'acme.io\n') };
  t(privateDataErrors(leak, { 'a.md:2': 'a fixture the owner approved' }).length === 0, 'G-PRIVATE-DATA honours an exception for that exact line');
  t(privateDataErrors({ 'a.md': 'clean\n' }, { 'a.md:2': 'a fixture the owner approved' }).some((e) => /now passes/.test(e)), 'G-PRIVATE-DATA fails an exception that excuses nothing');
}
