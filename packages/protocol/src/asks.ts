// What a session waits for, as everyone who sends it something must know it: the node before it types, the hub before it
// asks the node, the page before it offers a button; and how the tool it asks for is named where only states may be shown
// (A-3). Zod-free: the browser bundle uses it.
import type { SessionInfo } from './model.ts';

/** A permission that is asked for. `at`, when it was asked, tells it from the same words asked again. */
export type Asked = NonNullable<SessionInfo['pendingPermission']>;

/**
 * The `tool` of a permission that no tool asks for: the sandbox's own question whether what a command runs may reach a website, which is the `summary`.
 * Two words, as no tool's name can be, so that none passes for it.
 */
export const NETWORK = 'the network';

/**
 * The tool with which Claude asks the owner to choose among answers of its own. It comes as a permission and is none: no answer there is a yes or a no to a call, whatever
 * its words, so no answer to a permission chooses one. It is answered in its terminal, or dismissed (Esc).
 */
export const CHOOSES = 'AskUserQuestion';
/** Why nobody's 1 or 2 goes to it. */
export const CHOOSE_THERE = 'It asks to choose among answers of its own: choose in its terminal';
export const asksToChoose = (asked: Pick<Asked, 'tool'> | null | undefined): boolean => asked?.tool === CHOOSES;

/** What prints as nothing, or turns the line round: a command must read as it runs. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
/** These words with each of those spelled out (`visible`, prompts.ts, leaves them out). */
export const spelledOut = (s: string): string => s.replace(UNSEEN, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`);

/** One question, not two with the same words. A node of an older release says no time: then the words decide. */
export const sameQuestion = (a: Asked | null | undefined, b: Asked | null | undefined): boolean =>
  !!a && !!b && a.tool === b.tool && a.summary === b.summary && (a.at === undefined || b.at === undefined || a.at === b.at);

/** The question whether to trust another folder, which `/cd` or `/add-dir` opens: the Enter after the words, whoever wrote them, could be its yes, and so could an answer to a card. */
export const TRUSTS = 'It asks whether to trust a folder: answer that first, in its terminal';
/** A menu no hook told of, such as one a slash command opened: the Enter after the words would take its marked entry. */
export const MENU_OPEN = 'It asks to choose from a menu in its terminal: choose or close that first';

/**
 * Why no prompt may be typed into it now, or null. While Claude Code asks something, what is typed is lost and the Enter after it
 * takes the marked answer: «no, do not» would approve. A login is open to it: that is where its code goes.
 */
export function promptRefusal(s: Pick<SessionInfo, 'state' | 'gate' | 'otherFolder' | 'pendingPermission'>): string | null {
  if (s.state === 'awaiting-permission') return asksToChoose(s.pendingPermission) ? 'It asks you to choose: do that first, in its terminal' : 'It asks for a permission: answer that first';
  if (s.state !== 'gate' || s.gate === 'login') return null;
  if (s.gate === 'trust') return s.otherFolder ? TRUSTS : 'It asks whether to trust its folder: answer that first';
  return s.gate === 'other' ? MENU_OPEN : 'It is at a setup screen: finish that in its terminal first';
}

/**
 * Claude Code's own tools, by the names it gives them (https://code.claude.com/docs/en/tools-reference, read 2026-12-20),
 * and the names the screen reader gives a dialog by its title (@fleet/claude classify.ts), all among them. A closed list:
 * a repository names an MCP server and its tools in its own `.mcp.json`, so a name that is not here may be anybody's words.
 */
const CLAUDE_CODE_TOOLS: readonly string[] = [
  'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CodeHost', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EndConversation',
  'EnterPlanMode', 'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins',
  'ListSkills', 'LSP', 'McpEvents', 'Monitor', 'NotebookEdit', 'PowerShell', 'propose_skills', 'PushNotification', 'Read',
  'ReadMcpResourceTool', 'RemoteTrigger', 'REPL', 'ReportFindings', 'ScheduleWakeup', 'SearchPlugins', 'SearchSkills', 'SendFeedback',
  'SendMessage', 'SendUserFile', 'ShareOnboardingGuide', 'Skill', 'SubagentHandback', 'SuggestPluginInstall', 'SuggestSkills',
  'TaskCreate', 'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WaitForMcpServers',
  'WebFetch', 'WebSearch', 'Workflow', 'Write',
];

/**
 * A permission's tool as a states-only answer shows it: one of Claude Code's own by its name, the sandbox's question as
 * `the network` (Fleet's own words: never which website), an MCP tool as `an MCP tool` (its server's and its own name are
 * a repository's words), anything else as `a tool`. A tool Claude Code adds later fails
 * safe. The whole name stands in the question `fleet_last_message` tells, fenced.
 */
export const askedTool = (tool: string): string =>
  (tool === NETWORK || CLAUDE_CODE_TOOLS.includes(tool) ? tool : tool.startsWith('mcp__') ? 'an MCP tool' : 'a tool');
