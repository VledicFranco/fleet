// What Fleet gives a conversation as Claude Code starts it (A-17): the answer of a SessionStart hook. Claude Code adds
// `additionalContext` to the conversation before its first prompt, inside a system reminder, and holds that prompt until
// the hook is done (https://code.claude.com/docs/en/hooks, «SessionStart decision control» and «JSON output», read
// 2026-12-20). It takes at most 10,000 characters: a longer text goes to a file, and the conversation gets its path and
// the first 2,000. It fires with `source` startup, resume, clear, compact or fork; on a resume or a fork it also says how
// long ago the last reply was (`seconds_since_last_response`, since 2.1.251).

/** The text as Claude Code reads it from the hook's output. */
export const sessionStartAnswer = (additionalContext: string) => ({ hookSpecificOutput: { hookEventName: 'SessionStart' as const, additionalContext } });

/** Of a SessionStart hook's input: where the conversation starts from, and how long ago its last reply was, if it has one. */
export function startOf(hook: Record<string, unknown>): { source: string; idleSeconds?: number } | null {
  if (hook.hook_event_name !== 'SessionStart') return null;
  const idle = hook.seconds_since_last_response;
  return { source: typeof hook.source === 'string' ? hook.source : '', ...(typeof idle === 'number' && idle >= 0 ? { idleSeconds: idle } : {}) };
}
