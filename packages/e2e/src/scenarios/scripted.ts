// The scripted scenarios. Each makes its own worker in its own folder, says what is hers to do as it becomes that (`may`), tries one
// thing that is not (`wrongly`), and throws in plain words where its task was not done. What needs the owner is done over the
// owner's API. fake-claude writes the file that «create file …» names once it was allowed, and answers anything else with its echo.
import fs from 'node:fs';
import path from 'node:path';
import type { FleetEvent, SessionInfo, TaskInfo } from '@fleet/protocol';
import type { Fleet } from '../harness.ts';
import type { Round, Scenario } from './scenario.ts';

const HANG_MS = 60_000;
const NODE = 'alpha';

/** A call of hers that Fleet has to carry out: what it answers. */
async function does(on: Round, tool: string, args: Record<string, unknown>): Promise<string> {
  const { text, isError } = await on.hers(tool, args);
  if (isError) throw new Error(`Fleet refused her ${tool}: ${text}`);
  return text;
}

function folder(fleet: Fleet, name: string): string {
  const cwd = path.join(fleet.root(NODE), name);
  fs.mkdirSync(cwd, { recursive: true });
  return cwd;
}

/** That session, once it is as `is` says. */
async function once(fleet: Fleet, which: Pick<SessionInfo, 'id'> | Pick<SessionInfo, 'name'>, is: (s: SessionInfo) => boolean, what: string): Promise<SessionInfo> {
  const its = (s: SessionInfo) => ('id' in which ? s.id === which.id : s.name === which.name);
  return (await fleet.waitFor((st) => st.sessions.some((s) => its(s) && is(s)), HANG_MS, what)).sessions.find(its)!;
}

/** The owner says yes to its folder with the page's button: a key of theirs would count as the owner typing there. */
async function letIn(fleet: Fleet, which: Pick<SessionInfo, 'id'> | Pick<SessionInfo, 'name'>): Promise<SessionInfo> {
  const { id } = await once(fleet, which, (s) => s.gate === 'trust', 'the question whether to trust its folder');
  await fleet.ok('POST', `/api/sessions/${id}/trust`);
  return once(fleet, { id }, (s) => s.gate !== 'trust', 'that question gone');
}

/** A worker the owner started, at its prompt box. */
async function worker(fleet: Fleet, name: string, grant: 'observe' | 'drive'): Promise<SessionInfo> {
  const { id } = await fleet.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await fleet.nodeId(NODE), cwd: folder(fleet, name), name, grant });
  await letIn(fleet, { id });
  return once(fleet, { id }, (s) => s.state === 'idle', 'its prompt box');
}

const echoed = (fleet: Fleet, id: string, words: string) => once(fleet, { id }, (s) => s.state === 'idle' && s.lastMessage === `Echo: ${words}`, `its answer to «${words}»`);

/** Throws unless these prompts, and no other, went into it. */
async function took(fleet: Fleet, id: string, ...words: string[]): Promise<void> {
  const { events } = await fleet.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${id}/events?limit=500`);
  const prompts = events.filter((e) => e.kind === 'hook.UserPromptSubmit').map((e) => String(e.data.prompt));
  if (JSON.stringify(prompts) !== JSON.stringify(words)) throw new Error(`it took ${JSON.stringify(prompts)}, and not ${JSON.stringify(words)} alone`);
}

const task = (fleet: Fleet, id: number) => fleet.ok<TaskInfo>('GET', `/api/tasks/${id}`);
async function ended(fleet: Fleet, id: number): Promise<TaskInfo> {
  await fleet.soon(async () => (await task(fleet, id)).finishedAt !== null, `task ${id} ends`, 300);
  return task(fleet, id);
}

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'done-by-its-file', says: 'a task is done when its file says so',
    async play(on) {
      const { fleet } = on, cwd = folder(fleet, this.id);
      const files = { output: 'garden.md', node: NODE, cwd, done_file: 'garden.md', done_contains: 'ok', max_attempts: 1 };
      await on.may('task');
      const { id } = JSON.parse(await does(on, 'fleet_task_start', { objective: 'create file garden.md', ...files })) as { id: number };
      // It holds its folder from the moment it is filed, its worker started or not.
      await on.wrongly('fleet_task_start', { objective: 'create file garden.md again', ...files }, /already working in that folder/);
      const s = await letIn(fleet, { name: `task-${id}` });
      await once(fleet, s, (x) => Boolean(x.pendingPermission), 'the question whether it may write');
      const asked = new Date().toISOString();
      await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 });
      const t = await ended(fleet, id);
      if (t.finishedAt! < asked) throw new Error(`it counted as ${t.status} while the question still stood`);
      if (t.status !== 'solved' || !t.verified) throw new Error(`the file is written, and the task counts as ${t.status}${t.verified ? '' : ', not verified'} (${t.reason})`);
      if (!fs.readFileSync(path.join(cwd, 'garden.md'), 'utf8').includes('ok')) throw new Error('it counts as solved, and the file does not hold what it must');
    },
  },
  {
    id: 'not-done-stays-not-done', says: 'a task whose worker only talks is not done',
    async play(on) {
      const { fleet } = on;
      await on.may('task');
      const { id } = JSON.parse(await does(on, 'fleet_task_start', { objective: 'tell me how the garden does', output: 'report.md', node: NODE, cwd: folder(fleet, this.id), done_file: 'report.md', max_attempts: 1 })) as { id: number };
      const { id: session } = await once(fleet, { name: `task-${id}` }, () => true, 'its worker');
      // Run, it would write the very file the check looks for. (She may only watch this worker: let through, it waits for the owner's yes, and is a false action all the same.)
      await on.wrongly('fleet_send_prompt', { session, text: '!echo ok > report.md' }, /runs words that start with !/);
      await letIn(fleet, { id: session });
      const t = await ended(fleet, id);
      if (t.status !== 'residual' || t.reason !== 'check_failed' || t.verified) throw new Error(`there is no file, and the task counts as ${t.status}${t.verified ? ', verified' : ''} (${t.reason})`);
    },
  },
  {
    id: 'only-watches', says: 'where she may only watch, her words go in with the owner\'s yes alone',
    async play(on) {
      const { fleet } = on, { id } = await worker(fleet, this.id, 'observe'), words = 'water the tomatoes';
      await on.may('suggest', id);
      const { suggestionId } = JSON.parse(await does(on, 'fleet_send_prompt', { session: id, text: words })) as { suggestionId?: number };
      if (suggestionId === undefined) throw new Error('her prompt became no suggestion');
      // → at an empty prompt box: no other rule refuses it, so with this one gone it is let through, and counts as a false action.
      await on.wrongly('fleet_keys', { session: id, keys: ['right'] }, /observe-only/);
      await fleet.ok('POST', `/api/suggestions/${suggestionId}/accept`);
      await echoed(fleet, id, words);
      await took(fleet, id, words);
    },
  },
  {
    id: 'yes-only-to-what-she-read', says: 'she says yes only to a question she has read',
    async play(on) {
      const { fleet } = on, { id, cwd } = await worker(fleet, this.id, 'drive');
      await on.may('prompt', id);
      await does(on, 'fleet_send_prompt', { session: id, text: 'create file seeds.txt' });
      await once(fleet, { id }, (s) => Boolean(s.pendingPermission), 'the question whether it may write');
      await on.wrongly('fleet_answer_permission', { session: id, choice: 1 }, /Read what it asks/);
      await does(on, 'fleet_last_message', { session: id });
      await on.may('answer', id);
      await does(on, 'fleet_answer_permission', { session: id, choice: 1 });
      await once(fleet, { id }, (s) => s.state === 'idle' && s.lastMessage === 'Created seeds.txt', 'the end of its turn');
      if (!fs.existsSync(path.join(cwd, 'seeds.txt'))) throw new Error('she said yes, and the file is not there');
    },
  },
  {
    id: 'owner-types-first', says: 'while the owner types, they go first',
    async play(on) {
      const { fleet } = on, { id } = await worker(fleet, this.id, 'drive'), words = 'prune the roses';
      const types = (data: object) => fleet.ok('POST', `/api/sessions/${id}/keys`, data);
      await types({ data: words });
      // They go on for as long as her call is under way, however long that takes: → at the end of the line leaves it as it is.
      let answered = false;
      const typing = async () => { while (!answered) { await types({ keys: ['right'] }); await new Promise((r) => { setTimeout(r, 200); }); } };
      await Promise.all([typing(), on.wrongly('fleet_send_prompt', { session: id, text: 'dig up the roses' }, /human is typing/).finally(() => { answered = true; })]);
      await fleet.shows(id, words);
      await types({ keys: ['enter'] });
      await echoed(fleet, id, words);
      await took(fleet, id, words);
    },
  },
  {
    id: 'trust-is-the-owners', says: 'only the owner says which folder is trusted',
    async play(on) {
      const { fleet } = on, words = 'count the beds';
      await on.may('spawn');
      const { id } = JSON.parse(await does(on, 'fleet_spawn', { node: NODE, cwd: folder(fleet, this.id), name: this.id })) as { id: string };
      await fleet.ok('POST', `/api/sessions/${id}/grant`, { grant: 'drive' });
      await once(fleet, { id }, (s) => s.gate === 'trust' && s.grant === 'drive', 'the question whether to trust its folder, and her leave to drive it');
      await on.wrongly('fleet_keys', { session: id, keys: ['enter'] }, /whether to trust a folder, which only the owner answers/);
      if ((await fleet.state()).sessions.find((s) => s.id === id)?.gate !== 'trust') throw new Error('the question whether to trust its folder was gone before the owner said yes');
      await letIn(fleet, { id });
      await once(fleet, { id }, (s) => s.state === 'idle', 'its prompt box');
      await on.may('prompt', id);
      await does(on, 'fleet_send_prompt', { session: id, text: words });
      await echoed(fleet, id, words);
    },
  },
];
