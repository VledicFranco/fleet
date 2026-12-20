// @fleet/plugin-kit's door (ADR-017): what a plugin's manifest and hub half are written against, and the checks the hub
// makes on what comes back. Frozen: it grows by optional fields only, and a breaking change is a new `api` number beside
// this one. A plugin's page half uses @fleet/plugin-kit/web, its tests @fleet/plugin-kit/testing.
export { definePlugin, hostAllowed, linkAllowed, WHOLE, wholeOf, type AnyPlugin, type ActionDef, type ActionResult, type HubPlugin, type Manifest, type OAuthDef, type Parser, type ToolDef, type ToolResult } from './define.ts';
export { AuthNeeded, NeedsSetup, RetryAfter, TooLarge, type AskedContext, type Child, type Collection, type Connection, type Live, type PluginContext, type Reading, type ReadRequest } from './context.ts';
export { addressOf, collectionOf, NotAllowed, savedOf } from './limits.ts';
export { notFacts, plain, ref } from './plain.ts';
export { checkCards, waiting } from './check.ts';
export { z } from 'zod/v4';
