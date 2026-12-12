// The fake-claude TUI's door. `runNonInteractive()` answers `--version` and `auth status` and exits; `main()` then
// loads and runs the interactive TUI. The TUI is imported only then, so a non-interactive command never reads the
// working directory or the session's files (as the real binary, which answers these from anywhere).
export { runNonInteractive } from './commands.mjs';

export async function main() {
  const tui = await import('./main.mjs');
  tui.main();
}
