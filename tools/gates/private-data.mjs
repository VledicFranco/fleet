// G-PRIVATE-DATA: the repository is public, so no secret and no personal detail is ever committed (CLAUDE.md, "No
// secrets or personal data"): no token or private key, no real email address, no home directory with a real user
// name, no time zone that places the owner. Fixtures copied from real Claude Code screens are where this slips in:
// replace the detail with a placeholder (`/home/me`, `someone@example.com`, `Etc/UTC`) before committing.
// Every file is read but a binary one (a screenshot): look at each of those before committing it.
import { EXC, read, unreasonedExceptions } from './checkout.mjs';

const SKIP = /(^|\/)(node_modules|dist)\/|package-lock\.json$/;
const PLACEHOLDER_USERS = new Set(['me', 'you', 'user', 'owner', 'runner', 'runneradmin', 'public', 'default', 'example', 'name', 'someone', 'username', '...']);
/** Inside a web address the `@` is `%40`: a calendar's address holds its owner's email. */
const EMAIL_OK = /@(example\.(com|org|net)|anthropic\.com|users\.noreply\.github\.com)$|^git@github\.com$|%40([\w-]+\.)*example\.(com|org|net)$/i;

const RULES = [
  { what: 'an Anthropic API key', re: /sk-ant-[A-Za-z0-9_-]{16,}/g },
  { what: 'a GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g },
  // A browser's (xoxc, with its cookie xoxd, which is percent-encoded), an app's (xapp), a workflow's (xwfp) and one that
  // renews (xoxe) too, and the address that lets whoever has it write in a channel.
  { what: 'a Slack secret', re: /\b(xox[a-eoprs]|xapp|xwfp)-[A-Za-z0-9%+/=-]{10,}|\bhooks\.slack\.com\/(services|workflows|triggers)\/[\w/-]{20,}/g },
  // An access token (a service's has a dot in it), a refresh token, perhaps encoded for an address, an app's secret, an API
  // key of either shape, and a calendar's secret address.
  { what: 'a Google secret', re: /\bya29\.[\w.-]{20,}|\b1(\/\/|\\\/\\\/|%2[Ff]%2[Ff])0[\w-]{20,}|\bGOCSPX-[\w-]{20,}|\bAIza[\w-]{30,}|\bAQ\.Ab[\w-]{30,}|\/private-[0-9a-f]{20,}\//g },
  // A linked device's keys as its library writes them: on one line or several, as text inside text, or pasted into code.
  { what: 'a WhatsApp key', re: /\badvSecretKey\\*["']?\s*:\s*\\*["'][\w+/]{20,}|\bprivate\\*["']?\s*:\s*\{\s*\\*["']?type\\*["']?\s*:\s*\\*["']Buffer\b/g },
  { what: 'an AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { what: 'a private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { what: 'an npm token', re: /\bnpm_[A-Za-z0-9]{30,}/g },
];

/** Pure: the findings in one file's text. */
export function privateDataFindings(rel, text) {
  const out = [];
  for (const r of RULES) for (const m of text.matchAll(r.re)) out.push(`${rel}:${text.slice(0, m.index).split('\n').length}: looks like ${r.what}; never commit a secret (rotate it if it was real)`);
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    for (const m of line.matchAll(/[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g)) {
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

/** What is read of these files: all but dependencies, builds and what is binary (it holds a NUL). */
function textsOf(files, readOne) {
  const texts = {};
  for (const rel of files) {
    if (SKIP.test(rel)) continue;
    let text;
    try { text = readOne(rel); } catch { continue; }
    if (!text.includes('\0')) texts[rel] = text;
  }
  return texts;
}

export function gPrivateData(files) {
  return [...unreasonedExceptions('G-PRIVATE-DATA'), ...privateDataErrors(textsOf(files, read), EXC['G-PRIVATE-DATA'] ?? {})];
}

export function privateDataSelftest(t) {
  const f = (s) => privateDataFindings('x.md', s);
  // The samples are assembled at run time, so this file never holds what it looks for.
  const j = (...parts) => parts.join('');
  t(f(j('key sk-', 'ant-api03-', 'A'.repeat(24))).length === 1, 'G-PRIVATE-DATA catches an Anthropic key');
  t(f(j('token gh', 'p_', 'abcdefghijklmnopqrstuvwxyz0123')).length === 1, 'G-PRIVATE-DATA catches a GitHub token');
  const body = 'A1b2C3d4E5'.repeat(4);
  for (const start of ['gho_', 'github_pat_', 'ghs_123456_']) t(f(j('token ', start, body)).length === 1, `G-PRIVATE-DATA catches a GitHub token (${start})`);
  for (const start of ['xoxb-', 'xoxp-', 'xoxc-', 'xoxe-1-', 'xapp-1-', 'xwfp-', 'hooks.slack.com/services/']) t(f(j('token ', start, body)).length === 1, `G-PRIVATE-DATA catches a Slack secret (${start})`);
  t(f(j('d=xox', 'd-Ab%2Bcd%2Fef%3D')).length === 1, 'G-PRIVATE-DATA catches Slack\'s cookie, percent-encoded');
  for (const start of ['ya29.', 'ya29.c.', '1//0', '1%2F%2F0', '1\\/\\/0', 'GOCSPX-', 'AIza', 'AQ.Ab']) t(f(j('secret ', start, body)).length === 1, `G-PRIVATE-DATA catches a Google secret (${start})`);
  t(f(j('https://calendar.google.com/calendar/ical/a/private', '-', '0a1b2c3d'.repeat(4), '/basic.ics')).length === 1, 'G-PRIVATE-DATA catches a calendar\'s secret address');
  for (const [q, k, s] of [['"', '"', ''], ['\\"', '\\"', ''], ["'", '', ' '], ['"', '"', '\n  ']]) t(f(j('{', k, 'advSecret', 'Key', k, ':', s, q, body, q, '}')).length === 1 && f(j('{', k, 'private', k, ':', s, '{', s, k, 'type', k, ':', s, q, 'Buffer', q)).length === 1, `G-PRIVATE-DATA catches a linked WhatsApp device's keys (quoted ${q}, spaced «${s}»)`);
  t(f(j('ok\nok\nok xox', 'b-', body, '\n'))[0]?.startsWith('x.md:3: '), 'G-PRIVATE-DATA says the line of a secret');
  t(f('"private": { "type": "boolean" }, 50%40x, xoxp-…, a token that starts with xoxp-, xoxp-stand-in, GOCSPX-…, 1//0, private-abc/basic.ics, {"private":true}').length === 0, 'G-PRIVATE-DATA leaves a token\'s name and a short stand-in alone');
  t(f(j('-----BEGIN OPENSSH ', 'PRIVATE KEY-----')).length === 1, 'G-PRIVATE-DATA catches a private key');
  t(['@', '%40'].every((sign) => f(j('mail jane.doe', sign, 'acme.io')).length === 1) && f('mail someone@example.com, noreply@anthropic.com, ical/me%40example.com/').length === 0, 'G-PRIVATE-DATA catches a real email, also as a part of an address, not a placeholder');
  t(f(j('in /Users', '/jane/Repositories/x')).length === 1 && f('in /home/me/.claude and /Users/<name>').length === 0, 'G-PRIVATE-DATA catches a home path with a real user name, not a placeholder');
  for (const home of [j('C:\\Users', '\\jane\\x'), j('C:\\\\Users', '\\\\jane'), j('C:/Users', '/jane/x'), j('/c/Users', '/jane/x'), j('/mnt/c/Users', '/jane/x')]) t(f(`in ${home}`).length === 1, `G-PRIVATE-DATA catches a Windows home path (${home.replace('jane', '…')})`);
  t(f('in C:\\Users\\me\\x, C:\\Users\\...\\x, C:\\Users\\Public and /c/Users/<name>').length === 0, 'G-PRIVATE-DATA leaves a Windows placeholder alone');
  t(f(j('Resets 3pm (Pacific', '/Auckland)')).length === 1 && f('Resets 3pm (Etc/UTC)').length === 0, 'G-PRIVATE-DATA catches a time zone that places the owner');
  t(f("import x from '@fleet/protocol';").length === 0, 'G-PRIVATE-DATA leaves scoped package names alone');
  t(Object.keys(textsOf(['.env.example', 'a/Dockerfile', 'b.py', 'c.svg', 'd.png', 'dist/e.js'], (rel) => (rel === 'd.png' ? 'PNG\0' : 'x'))).join() === '.env.example,a/Dockerfile,b.py,c.svg', 'G-PRIVATE-DATA reads a file of any name, unless it is binary or built');
  const leak = { 'a.md': j('ok\nmail jane.doe', '@', 'acme.io\n') };
  t(privateDataErrors(leak, { 'a.md:2': 'a fixture the owner approved' }).length === 0, 'G-PRIVATE-DATA honours an exception for that exact line');
  t(privateDataErrors({ 'a.md': 'clean\n' }, { 'a.md:2': 'a fixture the owner approved' }).some((e) => /now passes/.test(e)), 'G-PRIVATE-DATA fails an exception that excuses nothing');
}
