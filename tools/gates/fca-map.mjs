// The architecture's machine-readable table (docs/standards/architecture.md, "The components"): every workspace
// package, its level and its kind. G-FCA reads it; a package missing from it, or an entry with no package, fails.
//
// A package imports another only on a lower level, and only by name and through the other's `exports` map. Levels
// follow the imports, not the runtime: the hub serves the web UI's built files, so `web` sits below `hub`.
//   0  protocol                        the contract: schemas, frames, keys; imports no other package
//   1  terminal, claude, mcp,          adapters and libraries, each on the contract only (gemini and
//      fake-claude, fake-providers,     harness on nothing at all; memory on the contract and node:sqlite; embed on
//      gemini, harness, memory, embed,  transformers.js alone; vault on the contract, node:sqlite and the OS keychain;
//      keeper, vault, datastores,       datastores on the mongodb, pg and pgvector drivers alone);
//      plugin-kit                       keeper runs the hub and the node by path (ADR-006), so it imports neither;
//                                       plugin-kit is what a plugin is written against (ADR-017)
//   2  plugin-<id>                     one ability each, on the kit and the contract; never on one another. Any package
//                                      of that name is one: adding a plugin changes nothing here (G-PLUGIN holds them)
//   3  web                             the page: it draws plugins' own cards
//   4  node, hub                       the two processes; they never import each other (same level), only talk
//                                      through @fleet/protocol messages
//   5  e2e                             the end-to-end suite, above everything it drives
// Kinds: library (a contract), adapter (wraps one outside thing behind a port), plugin, app (a UI), process (a daemon
// with a bin), test-double (a stand-in for an outside program), suite (tests only; it has no interface).

export const PACKAGES = {
  protocol: { level: 0, kind: 'library' },
  terminal: { level: 1, kind: 'adapter' },
  claude: { level: 1, kind: 'adapter' },
  mcp: { level: 1, kind: 'adapter' },
  'fake-claude': { level: 1, kind: 'test-double' },
  gemini: { level: 1, kind: 'adapter' },
  harness: { level: 1, kind: 'library' },
  memory: { level: 1, kind: 'adapter' },
  vault: { level: 1, kind: 'adapter' },
  embed: { level: 1, kind: 'adapter' },
  datastores: { level: 1, kind: 'adapter' },
  'fake-providers': { level: 1, kind: 'test-double' },
  keeper: { level: 1, kind: 'process' },
  'plugin-kit': { level: 1, kind: 'library' },
  web: { level: 3, kind: 'app' },
  node: { level: 4, kind: 'process' },
  hub: { level: 4, kind: 'process' },
  e2e: { level: 5, kind: 'suite' },
};

/** A package that is a plugin: packages/plugin-<id>, the kit aside. By its name alone: one listed above by mistake is held to G-PLUGIN all the same. */
export const isPlugin = (dir) => /^plugin-[a-z][a-z0-9-]*$/.test(dir) && dir !== 'plugin-kit';

/** The table with the plugins among `dirs` in their place. */
export const levelsOf = (dirs) => ({ ...PACKAGES, ...Object.fromEntries(dirs.filter(isPlugin).map((d) => [d, { level: 2, kind: 'plugin' }])) });

/** The eight parts every component states in its README (FCA), as `## <part>` headings, in any order. */
export const EIGHT_PARTS = ['Interface', 'Boundary', 'Ports', 'Domain', 'Inside', 'Verification', 'Observability', 'Documentation'];
