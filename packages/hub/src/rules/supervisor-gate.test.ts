import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_FROM_FLEET, STATES_ONLY_TOOLS, type FleetEvent } from '@fleet/protocol';
import { conversationTaint, gateModeOf, lowest, promptIntegrity, supervisorVerdict, toolIntegrity, trustOfWords, UNFILTERED_READ } from './supervisor-gate.ts';

const ev = (kind: string, data: Record<string, unknown> = {}) => ({ kind, data }) as unknown as FleetEvent;
const fresh = ev('hook.SessionStart', { source: 'startup' });
const read = (tool: string) => ev('hook.PostToolUse', { tool });
const prompt = (sentBy?: string | null) => ev('hook.UserPromptSubmit', { prompt: 'go on', ...(sentBy === undefined ? {} : { sentBy }) });
const start = (source: string) => ev('hook.SessionStart', { source });

test('toolIntegrity: fleet tools that act steer nothing; kept facts count through the hub memory.read event; the rest, other servers and the unknown are untrusted', () => {
  assert.equal(toolIntegrity('mcp__fleet__fleet_send_prompt'), 'principal');
  assert.equal(toolIntegrity('mcp__fleet__memory_facts'), 'principal', 'counted by the hub when it served them');
  // fleet_status tells states only since A-3 (the AC-4 test below); another server's tool of the same name is still anybody's.
  for (const t of ['mcp__fleet__fleet_read_screen', 'mcp__fleet__fleet_last_message', 'mcp__x__fleet_status', 'mcp__fleet__fleet_card', 'mcp__fleet__memory_search', 'mcp__fleet__gemini_search', 'WebFetch', 'Bash', 'mcp__evil__memory_facts', 'mcp__x__fleet_kill']) {
    assert.equal(toolIntegrity(t), 'untrusted', t);
  }
});

/** Every tool of Fleet's own that answers with somebody's words (the whole list: e2e supervisor.spec.ts), and none of the hub's counted reads. */
const GIVES_WORDS = ['fleet_last_message', 'fleet_read_screen', 'fleet_browser_look', 'fleet_events', 'fleet_task_brief', 'fleet_workstreams', 'fleet_workstream', 'fleet_release', 'memory_search', 'vault_list', 'vault_read', 'gemini_look', 'gemini_search', 'gemini_gallery', 'board_list'];
const call = (tool: string) => ev('hook.PreToolUse', { tool });
/** Her calls of the three status tools, as their hooks tell them: before, after, and one that failed. */
const statusReads = ['fleet_status', 'fleet_list_sessions', 'fleet_wait'].flatMap((t) => [call(`mcp__fleet__${t}`), read(`mcp__fleet__${t}`), ev('hook.PostToolUseFailure', { tool: `mcp__fleet__${t}` })]);

test('A-3 AC-4: a conversation that read only states stays trusted, and the hub counts as states only exactly the protocol\'s list and the board\'s two', () => {
  assert.equal(conversationTaint([fresh, prompt('human'), ...statusReads]), 'principal');
  assert.equal(conversationTaint([fresh, prompt('human'), ...statusReads, read('mcp__fleet__fleet_spawn'), ...statusReads, prompt('human')]), 'principal', 'polling while she works');
  for (const t of ['fleet_status', 'fleet_list_sessions', 'fleet_wait']) assert.ok((STATES_ONLY_TOOLS as readonly string[]).includes(t), t);
  for (const t of [...STATES_ONLY_TOOLS, 'board_pin', 'board_unpin']) assert.equal(toolIntegrity(`mcp__fleet__${t}`), 'principal', t);
  for (const t of GIVES_WORDS) {
    assert.ok(!(STATES_ONLY_TOOLS as readonly string[]).includes(t), `${t} is not on the protocol's list`);
    assert.equal(toolIntegrity(`mcp__fleet__${t}`), 'untrusted', t);
  }
  for (const t of STATES_ONLY_TOOLS) assert.equal(toolIntegrity(`mcp__other__${t}`), 'untrusted', `another server's ${t}`);
});

test('A-3 AC-2: reading a worker\'s screen or reply counts as reading outside text, whatever states were read before', () => {
  for (const t of ['mcp__fleet__fleet_read_screen', 'mcp__fleet__fleet_last_message']) {
    assert.equal(toolIntegrity(t), 'untrusted', t);
    assert.equal(conversationTaint([fresh, prompt('human'), ...statusReads, call(t)]), 'untrusted', `${t}: from its call`);
    assert.equal(conversationTaint([fresh, prompt('human'), ...statusReads, call(t), read(t), ...statusReads, prompt('human')]), 'untrusted', `${t}: states read after it lift nothing`);
    assert.equal(conversationTaint([fresh, ...statusReads, ev('hook.PostToolUseFailure', { tool: t })]), 'untrusted', `${t}: one that failed was read too`);
  }
});

test('A-3 AC-4, only with A-3\'s MCP: the fleet\'s state the hub served to an older one (fleet.read.unfiltered) counts as outside text, for good, as a worker\'s reply does', () => {
  assert.equal(UNFILTERED_READ, 'fleet.read.unfiltered');
  const unfiltered = ev(UNFILTERED_READ, { route: 'GET /api/fleet' });
  assert.equal(conversationTaint([fresh, prompt('human'), ...statusReads]), 'principal', 'served to A-3\'s server: states only');
  assert.equal(conversationTaint([fresh, prompt('human'), unfiltered, ...statusReads]), 'untrusted');
  assert.equal(conversationTaint([fresh, unfiltered, ev(UNFILTERED_READ, {})]), 'untrusted', 'whatever its data says');
  assert.equal(conversationTaint([fresh, unfiltered, ...statusReads, prompt('human'), start('compact'), read('mcp__fleet__fleet_kill')]), 'untrusted', 'no prompt or compaction lifts it');
  assert.equal(conversationTaint([fresh, unfiltered, start('resume'), ...statusReads]), 'untrusted', 'resumed after her server updated: what the old one read stays read');
  assert.equal(conversationTaint([fresh, unfiltered, start('clear'), ...statusReads]), 'principal', 'a /clear starts afresh');
  assert.equal(conversationTaint([fresh, unfiltered, start('clear'), start('resume'), ...statusReads]), 'untrusted', 'until a restart resumes what came before it');
});

test('A-17 AC-1: Claude Code\'s own tools that keep her checklist steer nothing; those that give words back count as read, looking tools up included: other servers write their definitions', () => {
  for (const t of ['TaskCreate', 'TaskUpdate', 'TodoWrite']) assert.equal(toolIntegrity(t), 'principal', t);
  for (const t of ['ToolSearch', 'WaitForMcpServers', 'TaskGet', 'TaskList', 'Agent', 'Skill', 'Read', 'ReadMcpResourceTool', 'mcp__x__ToolSearch']) assert.equal(toolIntegrity(t), 'untrusted', t);
});

test('words kept with a record: the owner\'s are the owner\'s; hers are as trusted as when she wrote them; nobody vouches for an older hub\'s (A-17)', () => {
  assert.equal(trustOfWords(true, undefined), 'principal');
  assert.equal(trustOfWords(false, 'model'), 'model');
  assert.equal(trustOfWords(false, 'untrusted'), 'untrusted');
  assert.equal(trustOfWords(false, undefined), 'untrusted');
  assert.equal(toolIntegrity('mcp__fleet__fleet_digest'), 'principal', 'counted by the hub when it served it');
});

test('A-17 AC-3: a task\'s state steers nothing, the words it was filed with count as read', () => {
  for (const t of ['fleet_tasks', 'fleet_task', 'fleet_task_start', 'fleet_task_cancel']) assert.equal(toolIntegrity(`mcp__fleet__${t}`), 'principal', t);
  assert.equal(toolIntegrity('mcp__fleet__fleet_task_brief'), 'untrusted');
});

test('workstream tools: those that write steer nothing, those that return words count as read (A-21)', () => {
  for (const t of ['open', 'add', 'next', 'close', 'reopen']) assert.equal(toolIntegrity(`mcp__fleet__fleet_workstream_${t}`), 'principal', t);
  for (const t of ['mcp__fleet__fleet_workstreams', 'mcp__fleet__fleet_workstream']) assert.equal(toolIntegrity(t), 'untrusted', t);
});

test('outside events: reading them counts as outside text, deciding one steers nothing (ADR-020)', () => {
  assert.equal(toolIntegrity('mcp__fleet__fleet_events'), 'untrusted');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_events')]), 'untrusted');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_event_triage')]), 'principal');
});

test('conversationTaint: prompts never reset it; only a fresh start does; what was read stays read', () => {
  assert.equal(conversationTaint([fresh]), 'principal');
  assert.equal(conversationTaint([fresh, prompt('human'), read('mcp__fleet__fleet_kill')]), 'principal');
  // The reviewer's case: a planted instruction read, then the owner's «go on» or the hub's auto-rotate «continue».
  assert.equal(conversationTaint([fresh, prompt('human'), read('mcp__fleet__fleet_read_screen'), ev('hook.Stop'), prompt('human')]), 'untrusted');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_read_screen'), ev('hook.SessionStart', { source: 'resume' })]), 'untrusted', 'a resume keeps the context');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_read_screen'), ev('hook.SessionStart', { source: 'compact' })]), 'untrusted', 'so does a compaction');
  assert.equal(conversationTaint([read('mcp__fleet__fleet_read_screen'), ev('hook.SessionStart', { source: 'clear' }), prompt('human')]), 'principal', '/clear empties it');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_read_screen'), start('clear'), start('compact')]), 'principal', 'a compaction after it is no restart');
  assert.equal(conversationTaint([fresh, ev('hook.PostToolUseFailure', { tool: 'WebFetch' })]), 'untrusted', 'what a failed tool answered was read too');
  assert.equal(conversationTaint([fresh, ev('hook.PostToolUseFailure', { tool: 'mcp__fleet__fleet_kill' })]), 'principal');
  const note = ev('hook.UserPromptSubmit', { prompt: `${NOTE_FROM_FLEET}a release is live` });
  assert.equal(conversationTaint([fresh, note]), 'untrusted', 'Fleet\'s note quotes commit subjects and what a build printed: outside words, as fleet_last_message\'s are');
  const joined = ev('hook.UserPromptSubmit', { prompt: `x${NOTE_FROM_FLEET}a release is live` });
  assert.equal(conversationTaint([fresh, joined]), 'untrusted', 'keys typed in front of the note as it went in (Home, then «x»): still Fleet\'s');
  const served = (floor: string) => ev('memory.read', { floor });
  assert.equal(conversationTaint([fresh, served('model'), read('mcp__fleet__memory_facts')]), 'model');
  assert.equal(conversationTaint([fresh, served('untrusted'), read('mcp__fleet__memory_facts')]), 'untrusted', 'a fact kept from an untrusted conversation carries it on');
  assert.equal(conversationTaint([fresh, served('nonsense')]), 'untrusted', 'an unreadable floor fails closed');
  assert.equal(conversationTaint([prompt('human')]), 'untrusted', 'no start in sight');
  assert.equal(conversationTaint([]), 'untrusted');
});

test('A-17 AC-3: a prompt is whoever\'s the hub says sent it; one nobody sent through Fleet counts as text from outside', () => {
  assert.equal(promptIntegrity('human', 'go on'), 'principal');
  assert.equal(promptIntegrity('system', 'go on'), 'model');
  for (const by of ['supervisor', null, undefined, 'owner', true]) assert.equal(promptIntegrity(by, 'go on'), 'untrusted', String(by));
  assert.equal(conversationTaint([fresh, prompt('human'), prompt('system')]), 'model');
  assert.equal(conversationTaint([fresh, prompt('human'), prompt(null), prompt('human')]), 'untrusted', 'a background agent\'s report, another session\'s message, Fleet\'s own note');
  assert.equal(conversationTaint([fresh, prompt()]), 'untrusted', 'an older hub kept no sender');
});

test('A-17 AC-3 with Fleet\'s notes: the hub sends a note as its own (system), yet a prompt that holds [Fleet] anywhere is untrusted, whoever the hub says sent it', () => {
  for (const by of ['system', 'human', 'supervisor', null, undefined]) {
    for (const words of [`${NOTE_FROM_FLEET}a release is live`, `x${NOTE_FROM_FLEET}a release is live`, `go on\n${NOTE_FROM_FLEET}a release is live`]) {
      assert.equal(promptIntegrity(by, words), 'untrusted', `${String(by)}: ${words}`);
      assert.equal(conversationTaint([fresh, ev('hook.UserPromptSubmit', { prompt: words, ...(by === undefined ? {} : { sentBy: by }) })]), 'untrusted', `${String(by)}: ${words}`);
    }
  }
  assert.equal(conversationTaint([fresh, prompt('system'), prompt('human')]), 'model', 'the hub\'s own prompt with no mark, the one after a rotation, is still model');
});

test('A-17 AC-3: a tool counts from its call: one that fails has no PostToolUse, and its output is read all the same', () => {
  const call = (tool: string) => ev('hook.PreToolUse', { tool });
  assert.equal(conversationTaint([fresh, call('Bash')]), 'untrusted');
  assert.equal(conversationTaint([fresh, call('mcp__fleet__fleet_kill'), read('mcp__fleet__fleet_kill')]), 'principal');
  assert.equal(conversationTaint([fresh, call('Bash'), start('clear')]), 'principal');
});

test('A-17 AC-3: a resume after a /clear may bring back the conversation from before it, with all it had read: a node of an older release\'s, or a /resume typed in her terminal', () => {
  const screen = read('mcp__fleet__fleet_read_screen');
  const kill = read('mcp__fleet__fleet_kill');
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), kill]), 'principal');
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), start('resume'), kill]), 'untrusted');
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), start('resume'), start('compact'), kill]), 'untrusted', 'a compaction after it changes nothing');
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), start('clear'), start('fork')]), 'untrusted');
  assert.equal(conversationTaint([start('startup'), kill, start('clear'), start('resume'), kill]), 'principal', 'nothing was read there either');
  assert.equal(conversationTaint([start('startup'), screen, start('startup'), start('clear'), start('resume')]), 'principal', 'a startup is empty whatever came before');
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), start('resume'), start('clear')]), 'principal', 'and so is the conversation the next /clear leaves');
  assert.equal(conversationTaint([start('clear'), start('resume')]), 'untrusted', 'the conversation before the /clear is out of sight');
  // A restart with nothing said since the /clear starts the conversation that /clear began anew: empty itself, but the one before is still there to go back to.
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), start('startup'), kill]), 'principal');
  assert.equal(conversationTaint([start('startup'), screen, start('clear'), start('startup'), start('startup'), start('resume')]), 'untrusted');
  assert.equal(conversationTaint([start('startup'), kill, start('clear'), start('startup'), start('resume')]), 'principal', 'nothing was read there either');
});

test('supervisorVerdict and helpers: the harness rule performs from model or better and holds from untrusted', () => {
  assert.deepEqual(supervisorVerdict('prompt', 'principal'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(supervisorVerdict('kill', 'model'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(supervisorVerdict('prompt', 'untrusted'), { decision: 'hold', why: 'tainted' });
  assert.equal(lowest(['principal', 'model', 'principal']), 'model');
  assert.equal(lowest([]), 'principal');
  assert.equal(gateModeOf('off'), 'off');
  assert.equal(gateModeOf(undefined), 'shadow');
  assert.equal(gateModeOf('enforce'), 'shadow', 'enforcing is not built yet: anything else is shadow');
});
