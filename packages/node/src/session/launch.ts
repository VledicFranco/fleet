// What a session is launched with beyond its account: the extras saved with it (state.json) and what one start resolves them to
// (daemon/launch.ts does). Types only.
import type { SessionBrowser } from '@fleet/protocol';

/**
 * A vault grant (ADR-010): `token` goes into this session's environment only, beside FLEET_VAULT_URL (built from the
 * node's own FLEET_HUB_URL); `names` into its prompt.
 */
export interface VaultGrant { token: string; names: string[] }

/** What a session is launched with beyond its account, as saved with it (state.json) for resumes and handoffs. */
export interface LaunchExtras {
  mcpConfig?: Record<string, unknown>;
  appendSystemPrompt?: string;
  allowedTools?: string[];
  /** Its browser (ADR-010): the host adds the `playwright` server at each start, built for the code that runs then. */
  browser?: SessionBrowser;
  vault?: VaultGrant;
  /** A reader (ADR-017 §10): it can only answer, and what is said in it stays on this node. */
  sealed?: boolean;
  /** A check of usage (ADR-047): it reads one panel, so none of the MCP servers the account has is started for it, it writes nothing down, and no limit notice on its screen counts. */
  check?: boolean;
}

/** One start's MCP config, prompt, allowed tools and the variables only this session gets. */
export interface ResolvedLaunch {
  mcpConfig?: Record<string, unknown>;
  appendSystemPrompt?: string;
  allowedTools?: string[];
  sealed?: boolean;
  check?: boolean;
  /** It has a browser (ADR-040): how long Claude Code waits for the hook asked before each of its browser tools (s), which the node answers once the owner let go of that browser. */
  holdHookS?: number;
  env: Record<string, string>;
}
