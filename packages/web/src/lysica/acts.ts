// A tool in words, for whoever shows what a session did: Lysica's conversation (chat.ts), and a worker's on its session's page. Each of
// Fleet's own has a line of the table (tools/docs/words.test.mjs holds it to that); another server's is said in that server's words. Pure.
import { spelledOut } from '@fleet/protocol/browser';
import type { ActIcon } from './asked.ts';

const ACTS: Record<string, [string, ActIcon]> = {
  fleet_status: ['Looked over the fleet', 'fleet'],
  fleet_list_sessions: ['Checked the sessions', 'fleet'],
  fleet_spawn: ['Started a worker', 'spawn'],
  fleet_send_prompt: ['Gave orders', 'order'],
  fleet_wait: ['Waited on a worker', 'wait'],
  fleet_read_screen: ['Read a screen', 'read'],
  fleet_last_message: ['Read a report', 'read'],
  fleet_browser_look: ['Read a page in a browser', 'read'],
  fleet_answer_permission: ['Answered a permission', 'order'],
  fleet_interrupt: ['Interrupted a worker', 'stop'],
  fleet_keys: ['Pressed keys', 'order'],
  fleet_handoff: ['Moved to another account', 'swap'],
  fleet_probe_usage: ['Checked usage', 'fleet'],
  fleet_kill: ['Stopped a worker', 'stop'],
  fleet_release: ['Released Fleet', 'fleet'],
  fleet_events: ['Looked at what came from outside', 'read'], fleet_event_triage: ['Settled something from outside', 'order'],
  fleet_card_ask: ['Went to ask you', 'order'], fleet_card: ['Read a decision card', 'read'],
  fleet_workstreams: ['Looked over the work', 'fleet'], fleet_workstream: ['Looked at a workstream', 'read'],
  fleet_workstream_open: ['Opened a workstream', 'order'], fleet_workstream_add: ['Noted what happened', 'order'],
  fleet_workstream_next: ['Changed a workstream', 'order'], fleet_workstream_close: ['Closed a workstream', 'order'], fleet_workstream_reopen: ['Reopened a workstream', 'order'],
  fleet_health: ['Checked the computers', 'read'],
  fleet_counts: ['Checked what fails', 'read'], fleet_digest: ['Read where things stand', 'read'], fleet_connections: ['Looked at your accounts', 'read'],
  fleet_rules: ['Looked at your rules', 'read'], fleet_rule_take_back: ['Took back a rule of yours', 'order'],
  fleet_idle: ['Looked at who stands still', 'fleet'], fleet_idle_leave: ['Left a worker as it is', 'wait'],
  fleet_tasks: ['Checked the tasks', 'fleet'], fleet_task: ['Checked a task', 'read'], fleet_task_brief: ['Read what a task asks for', 'read'],
  fleet_task_start: ['Started a task', 'spawn'], fleet_task_cancel: ['Canceled a task', 'stop'],
  memory_search: ['Searched the memory', 'search'], memory_facts: ['Read what is remembered', 'read'],
  memory_remember: ['Remembered something', 'order'], memory_forget: ['Forgot something', 'order'],
  vault_list: ['Looked for a secret', 'read'], vault_read: ['Read a secret', 'read'],
  board_pin: ['Pinned a card', 'order'], board_unpin: ['Took a card down', 'order'],
  gemini_design_image: ['Painted a picture', 'paint'],
  gemini_edit_image: ['Retouched a picture', 'paint'],
  gemini_look: ['Looked closely', 'look'],
  gemini_search: ['Searched the web', 'search'],
  gemini_gallery: ['Opened the gallery', 'look'],
  Bash: ['Ran a command', 'tool'], Read: ['Read a file', 'read'], Write: ['Wrote a file', 'tool'], Edit: ['Edited a file', 'tool'],
  WebSearch: ['Searched the web', 'search'], WebFetch: ['Read a web page', 'search'], Task: ['Sent a helper', 'spawn'], Agent: ['Sent a helper', 'spawn'],
  AskUserQuestion: ['Asked you to choose', 'tool'], Glob: ['Looked for files', 'read'], Grep: ['Searched the code', 'read'],
};

/** A tool of Fleet's own server without that prefix (`mcp__fleet__fleet_spawn` → `fleet_spawn`). Any other name stays whole: a repository names its servers and their tools as it likes. */
export const bareTool = (tool: string): string => tool.replace(/^mcp__fleet__(?=[a-z])/, '');
/** A tool of an MCP server in its server's own words, or null for a tool of Claude Code's. */
export function serverTool(tool: string): string | null {
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
  return name === undefined ? null : spelledOut(`${server}: ${name}`.replace(/_/g, ' '));
}

export function actOf(tool: string): { label: string; icon: ActIcon } {
  const name = bareTool(tool);
  const [label, icon] = Object.hasOwn(ACTS, name) ? ACTS[name] : [serverTool(name) ?? name.replace(/_/g, ' '), 'tool' as ActIcon];
  return { label, icon };
}
