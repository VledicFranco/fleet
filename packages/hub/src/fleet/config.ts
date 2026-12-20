// What a hub is configured with: built from the environment by hub/src/config.ts (readHubEnv), read by the Hub (hub.ts).
// It changes when a setting is added, the registry when what it does changes.
import type { DomainsConfig } from '../domains/index.ts';
import type { SupervisorLimits } from '../rules/index.ts';

export interface HubConfig {
  publicUrl: string;
  allowedPermissionModes: string[];
  /** How many worker and supervisor sessions one account may run at once (H-3); undefined: no cap per account. */
  maxSessionsPerAccount?: number;
  /** The supervisor's budget (V-4): its workers at once, its starts an hour, its studio calls a day; unset caps nothing. */
  supervisor?: SupervisorLimits;
  rotateResumePrompt: string;
  humanActiveMs: number;
  /** WebSocket keep-alive: ping interval; a socket that misses a whole interval is terminated. */
  heartbeatMs: number;
  /** The supervisor's provenance gate (RFC 002 §2): `shadow` (the default) audits the writes it would hold; `off` skips it. */
  supervisorGate?: 'shadow' | 'off';
  /** The release this hub runs (ADR-006), or null for a source checkout. */
  release?: string | null;
  /** What a release defaults to, and all the supervisor may release (the keeper enforces it). */
  releaseBranch?: string;
  /** The id of the web UI build the hub serves, read each time it tells a page (`webBuildId` from `@fleet/web`). */
  webBuild?: () => string | null;
  /** The owner's domains, from their file (A-14, ADR-021); none: every worker is in the one built in. */
  domains?: DomainsConfig;
}
