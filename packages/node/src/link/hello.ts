// The first message on every link to the hub: which node this is, what it runs, where its sessions may work, and whether
// it can make a session its own git worktree when asked (N-7): only with git 2.31 or newer, else why not; and that it
// gives every session a browser, shows it and lets the owner hold it (`views`, ADR-040), and takes the owner's pictures (`pictures`, ADR-044).
import os from 'node:os';
import { PROTOCOL_VERSION, type NodeToHub } from '@fleet/protocol';

/** `worktreesRefusal`: why this computer cannot make a session's worktree (git missing or too old), or null when it can. */
export function hello(n: { nodeId: string; name: string; version: string; claudeVersion: string | null; roots: string[]; release: string | null; keeper: boolean; worktreesRefusal: string | null }): NodeToHub {
  const { worktreesRefusal, ...rest } = n;
  return { t: 'hello', protocol: PROTOCOL_VERSION, hostname: os.hostname(), os: `${os.platform()} ${os.arch()}`, worktrees: worktreesRefusal === null, ...(worktreesRefusal === null ? {} : { worktreesRefusal }), guardsTrust: true, dismissesQuestions: true, views: true, pictures: true, ...rest };
}
