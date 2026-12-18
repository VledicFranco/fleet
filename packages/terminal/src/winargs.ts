// Windows has no argv: a process gets one command line, which the C runtime (CommandLineToArgvW) splits back into
// arguments. node-pty's own quoting leaves an argument that starts and ends with `"` unquoted, so a session name such
// as `" --flag "` came back as extra flags. Every argument here is always quoted, with the C runtime's backslash rules.

/** One argument, quoted so that CommandLineToArgvW gives it back exactly. */
export function quoteWindowsArg(arg: string): string {
  if (arg.includes('\0')) throw new Error('an argument cannot contain a NUL character');
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === '\\') { backslashes++; continue; }
    // Backslashes before a quote are doubled, and the quote itself is escaped.
    if (ch === '"') out += '\\'.repeat(backslashes * 2 + 1) + '"';
    else out += '\\'.repeat(backslashes) + ch;
    backslashes = 0;
  }
  // Backslashes before the closing quote are doubled, so the quote still closes.
  return `${out}${'\\'.repeat(backslashes * 2)}"`;
}

/** The arguments (not the program) as one Windows command-line tail. */
export function windowsCommandLine(args: string[]): string {
  return args.map(quoteWindowsArg).join(' ');
}
