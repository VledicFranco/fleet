// The first message on every link to the hub: which node this is, what it runs and where its sessions may work.
import os from 'node:os';
import { PROTOCOL_VERSION, type NodeToHub } from '@fleet/protocol';

export function hello(n: { nodeId: string; name: string; version: string; claudeVersion: string | null; roots: string[]; release: string | null; keeper: boolean }): NodeToHub {
  return { t: 'hello', protocol: PROTOCOL_VERSION, hostname: os.hostname(), os: `${os.platform()} ${os.arch()}`, worktrees: true, ...n };
}
