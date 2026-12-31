// What a test shows of Claude Code's `/usage` page in a check on a computer of conversation.testkit.ts: told to wait, or older figures alone. That with figures of now is `PANEL` there.
import { BOX, until, type computer } from './conversation.testkit.ts';

/** A clock time some minutes from now, as Claude Code writes one: its computer's own. */
export const clockIn = (min: number) => { const d = new Date(Date.now() + min * 60_000), h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; };
export const limited = (until: string) => `\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n\r\n  ✘ The usage page is rate limited until ${until}.\r\n\r\n  Session\r\n\r\n  ←/→ to switch · r to retry · esc to close`;
/** A page that could not ask: the figure it has is one from before. (Its words are the program's, 2.1.358; it was never seen drawn.) */
export const older = (pct: number, said: string) => `\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n\r\n  Current week (all models)\r\n  ██████   ${pct}% used\r\n  Resets Dec 16 at 10pm (UTC)\r\n\r\n  ${said}\r\n\r\n  Session\r\n\r\n  ←/→ to switch · esc to close`;
/** Claude Code number `n` shows its box, is asked for its usage, and shows `page`. */
export const plays = async (c: ReturnType<typeof computer>, n: number, page: string) => { await until(() => c.runs.length > n); c.runs[n].prints(BOX); await until(() => c.runs[n].written.includes('\r')); c.runs[n].prints(page); };
