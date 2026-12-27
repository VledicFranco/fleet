// The node's browser door (ADR-010, ADR-040): the browser a session has and the `playwright` MCP server it is started
// with (server.ts), where its running browser is found (registry.ts), and the node's place beside it (browsers.ts):
// what it shows, the owner's hold and hand, the page as text; and what its server wrote by itself into a worktree that
// is being removed (own-files.ts). The real browser comes in through the port (port.ts).
export { SessionBrowsers, HOLD_HOOK_TIMEOUT_S, type BrowserSettings, type BrowsersHost } from './browsers.ts';
export { browserServer, playwrightCli, type BrowserEntry } from './server.ts';
export type { Attach, Attached, Frame, Tab, TabEvents } from './port.ts';
