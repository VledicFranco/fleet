// `prod look`: what whoever checks a release needs to see, and nothing that is the owner's own. It only reads. The hub's pod
// picks the fields (in-pod.mjs `look`); of a line of the log only its fixed beginning and the kind of its error are said,
// because what follows can be anything: a path, an address, words somebody wrote.
import os from 'node:os';
import { inPod } from './env.mjs';
import { Failure, kubeJson, kubectl } from './kube.mjs';

const HOUR = 3_600_000;
/** How many kinds of failure are listed, the latest ones. */
const MOST = 20;
const FAILED = /\b(fail\w*|\w*error|could not|cannot|not|lost|refused|ignored|exited|killing|dying|gone|is down|missed|unhandled|stopped answering|left out|going back|no (digest|schedule))\b/i;
const CODES = new Set([...Object.keys(os.constants.errno), 'ENOTFOUND', 'EAI_AGAIN']);
/** Taken out of a line first: a process's pid, which would end its beginning before what became of it, and what the owner called a secret, a schedule or a threshold of the weather. */
const NOT_SAID = [[/ \(pid [\d?]+\)/g, ''], [/^(vault: the secret) .* (cannot be decrypted)\b/, '$1 … $2'], [/^(schedule|weather) [^:]*/, '$1 …']];
/** The beginning of a line: up to its first detail, or past it where the code writes what follows and nobody else. */
const BEGINNING = /^(datastores: \w+ is \w+|plugins: [\w-]+(?: \w+)?: [^:=("{«“`]*|vault: the secret … cannot be decrypted|task [\w-]+: (?:spawn failed|the check could not run|could not send the retry|could not tell its worker the task|its worker is not stopped yet)|[^:=("{«“`]*)/;
/** Why a hub does not start, in lines that hold nobody's name. */
const NAMELESS = /^(the hub does not start until its domains file is right|cannot listen|fatal error|unhandled rejection)\b/;

/** How long since then, in one unit. */
export function age(at, now) {
  const s = Math.round((now - Date.parse(at)) / 1000);
  if (!Number.isFinite(s)) return 'an unknown time';
  const [unit, size] = [['d', 86_400], ['h', 3600], ['min', 60]].find(([, n]) => s >= n * 2) ?? ['s', 1];
  return `${Math.max(0, Math.floor(s / size))} ${unit}`;
}

/** The kinds of error a text names (TypeError, ECONNREFUSED) and how a process of the keeper's ended (killed by SIGKILL), and nothing else of it. */
function kindsIn(text = '') {
  const found = (what) => String(text).match(what) ?? [];
  return [...new Set([...found(/\b[A-Z][A-Za-z]*Error\b|\bE[A-Z0-9_]{3,}\b/g).filter((x) => x.endsWith('Error') || CODES.has(x)), ...found(/\bkilled by SIG[A-Z0-9]+\b|\bexit code \d+\b/g)])];
}

/**
 * One line of the log without what may be the owner's: its beginning, up to the first detail, and the kinds of error in it.
 * `names`: the accounts' and sessions'. While the hub cannot be asked for them, no beginning of a line of its own is said but
 * the NAMELESS; the keeper, whose lines are in the same log, knows none.
 */
function bare(line, names) {
  const [, who, whole] = /^(?:\[fleet-(hub|keeper)\] (?:hub: )?)?(.*)$/s.exec(line), text = NOT_SAID.reduce((t, [what, instead]) => t.replace(what, instead), whole);
  const hidden = who === 'hub' && !names && !NAMELESS.test(text);
  let head = !who || hidden ? '' : BEGINNING.exec(text)[0];
  for (const n of [...names ?? []].sort((a, b) => b.length - a.length)) head = head.replace(new RegExp(`(?<![\\p{L}\\p{N}])${RegExp.escape(n)}(?![\\p{L}\\p{N}])`, 'giu'), '…');
  const words = head.replace(/\/api\/([a-z-]+)\S*/g, '/api/$1…').trim().split(' '), detail = words.findIndex((w) => /[\\/@]/.test(w) && !w.startsWith('/api/'));
  head = (detail === -1 ? words : [...words.slice(0, detail), '…']).join(' ').slice(0, 120);
  const kinds = kindsIn(text).filter((k) => !head.includes(k));
  // A beginning that only names something says at least that it failed.
  const said = hidden ? 'a line of the hub' : !head ? 'an error' : FAILED.test(head) ? head : `${head}: an error`;
  return `${said}${kinds.length ? ` (${kinds.join(', ')})` : ''}`;
}

/** The failures in a log written with its times: each kind once, the latest first, with how often and when last. `lines`: how many lines were read. */
export function failuresIn(log, names) {
  const found = new Map(), all = log.split('\n').filter(Boolean);
  for (const l of all) {
    const [, at, line] = /^(\S+) (.*)$/s.exec(l) ?? [];
    // Fleet's own lines, and an error node itself wrote as the process ended; not the lines of a stack below them.
    if (!line || !/^(\[fleet-(hub|keeper)\] |(Uncaught )?\w*Error\b)/.test(line) || !FAILED.test(line.replace(/ \{".*$/s, ''))) continue; // the counts of a plugin, `"errors":0`, are no failure
    const what = bare(line, names);
    found.set(what, { what, at, times: (found.get(what)?.times ?? 0) + 1 });
  }
  return { lines: all.length, failures: [...found.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) };
}

const sha = (release) => release?.slice(0, 12) ?? 'a checkout';

/** What the hub says of itself, as lines. */
export function told({ hub, computers, sessions, lysica }, now) {
  const out = [`hub        ${sha(hub.release)}${hub.releasing ? ' (releasing)' : ''}`];
  // The hub pings one that is online every few seconds; its lastSeen is then only when it was last written down.
  for (const c of computers) out.push(`computer   ${c.name}: ${c.online ? `online for ${age(c.connectedAt, now)}` : `OFFLINE, last contact ${age(c.lastSeen, now)} ago`}, ${sha(c.release)}`);
  const shown = sessions.filter((s) => s.state !== 'exited' || now - Date.parse(s.at) < HOUR), rest = sessions.length - shown.length;
  for (const s of shown.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) out.push(`session    ${s.id} ${s.role} on ${s.computer ?? 'a computer that is gone'}: ${s.state}${s.gate ? ` (${s.gate})` : ''} for ${age(s.at, now)}`);
  if (rest || !sessions.length) out.push(`session    ${rest ? `${rest} more ended over an hour ago` : 'none'}`);
  const kinds = kindsIn(lysica.lastError), tried = lysica.lastError ? `; her last start failed${kinds.length ? ` (${kinds.join(', ')})` : ''}${lysica.nextTryAt ? ', and is tried again' : ''}` : '';
  out.push(`Lysica     ${lysica.state === 'awake' ? `awake, session ${lysica.session ?? 'unknown'}` : `NOT AWAKE (${lysica.state}): ${lysica.asleep ? 'the owner put her to sleep' : lysica.reason ?? (lysica.enabled === false ? 'Fleet is set not to keep her awake' : 'no reason given')}`}${tried}`);
  return out;
}

export async function look(ns, { kube = kubectl, say = console.log, now = Date.now() } = {}) {
  const pods = kubeJson(['-n', ns, 'get', 'pod', '-l', 'app=hub'], kube).items, pod = pods.find((p) => !p.metadata.deletionTimestamp) ?? pods[0];
  if (!pod) throw new Failure(`${ns} has no pod of the hub`);
  let state;
  try { state = JSON.parse(inPod(ns, ['look'], { show: false, kube })); } catch { /* said below: the log is wanted all the more */ }
  if (state) for (const line of told(state, now)) say(line);
  const { restartCount = 0, state: runs } = pod.status.containerStatuses?.[0] ?? {}, started = runs?.running?.startedAt;
  say(`container  ${started ? `runs for ${age(started, now)}` : 'DOES NOT RUN'}, restarts: ${restartCount}`);
  let log;
  try { log = kube(['-n', ns, 'logs', pod.metadata.name, '--since=1h', '--timestamps']); } catch { throw new Failure(`${state ? '' : 'the hub did not answer, and '}its log could not be read`); }
  const { lines, failures } = failuresIn(log, state?.names);
  // The log is the running container's alone.
  say(`log        the last hour${started && now - Date.parse(started) < HOUR ? ', from when the container started' : ''}: ${lines} lines, ${failures.length ? `${failures.reduce((n, f) => n + f.times, 0)} say that something failed` : 'none says that something failed'}`);
  for (const f of failures.slice(0, MOST)) say(`           ${age(f.at, now)} ago${f.times > 1 ? `, ${f.times} times` : ''}: ${f.what}`);
  if (failures.length > MOST) say(`           and ${failures.length - MOST} older kinds`);
  if (!state) throw new Failure('the hub did not answer, so only its container and its log were looked at');
}
