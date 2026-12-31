// The node's presence door (E-11): whether the programs the owner listed for this computer run, and whether its memory runs
// short, told to the hub as it changes. This is the only place that sees both every program's name and the owner's list, so what
// leaves the computer is decided here: names from that list, and no other.
export { PresenceWatch } from './watch.ts';
