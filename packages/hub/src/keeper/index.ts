// The keeper door (ADR-006): the hub's end of the channel to fleet-keeper, which owns the public port and the releases.
export { attachKeeper, type KeeperProcess } from './channel.ts';
