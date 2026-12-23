// @fleet/node's door: the node daemon, for tests and tooling. The process itself is main.ts, started by
// bin/fleet-node.mjs; the hub never imports the node (they talk only through @fleet/protocol messages).
export { Daemon, type DaemonConfig } from './daemon/index.ts';
