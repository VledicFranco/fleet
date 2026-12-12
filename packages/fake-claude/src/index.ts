// @fleet/fake-claude's door: where the fake Claude Code CLI lives, so a test can point FLEET_CLAUDE_BIN at it.
// The program itself is bin/fake-claude.mjs (a launcher) and the TUI behind src/tui/index.mjs.
import { fileURLToPath } from 'node:url';

/** Absolute path of the fake Claude Code CLI (run it with `node <path>` or directly; it is executable). */
export const fakeClaudeBin: string = fileURLToPath(new URL('../bin/fake-claude.mjs', import.meta.url));
