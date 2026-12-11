// Browser-safe runtime helpers from @fleet/protocol, imported by relative path so the bundle does not
// pull in zod (the package index re-exports the zod schemas). Types come from '@fleet/protocol' via
// `import type`, which is erased at build time.
export { decodeTermFrame } from '../../protocol/src/frames.ts';
export { KEYS, keysToData, chunkInput } from '../../protocol/src/keys.ts';
export type { KeyName } from '../../protocol/src/keys.ts';
