import { fileURLToPath } from 'node:url';

/** Absolute path of the fake Claude Code CLI (run it with `node <path>` or directly; it is executable). */
export const fakeClaudeBin: string = fileURLToPath(new URL('../bin/fake-claude.mjs', import.meta.url));
