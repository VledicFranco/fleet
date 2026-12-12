#!/usr/bin/env node
// fake-claude: scripted stand-in for the Claude Code CLI, used by Fleet's tests. It reproduces the screens, hooks,
// statusline, /usage panel, limits and transcripts Fleet depends on (docs/spec.md «Screens fake-claude must
// reproduce»). Zero dependencies. This launcher answers the non-interactive commands first, then starts the TUI.
import { main, runNonInteractive } from '../src/tui/index.mjs';

runNonInteractive();
await main();
