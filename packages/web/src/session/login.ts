// The end of a login: its session goes once the account is in, and there is nothing more to see on its page.
import { useEffect, useRef } from 'react';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { closePanel, outOfUsage } from '../kit/index.ts';

/**
 * Closes the page of a login that is done, and says there, where the owner is now, that the account is ready, or that it is logged in and out of usage, and
 * until when where that is known; of somebody else's login nothing was read yet. (App.tsx says «ready» as it happens: seconds before, while Claude Code still ends. The two stand there once.)
 */
export function useLoginDone(s: SessionInfo | undefined, accounts: AccountInfo[]): void {
  const was = useRef(s);
  if (s) was.current = s;
  const account = !s && was.current?.role === 'login' ? accounts.find((a) => a.id === was.current!.accountId) : undefined;
  const spent = account?.status === 'depleted', done = spent || account?.status === 'ready';
  useEffect(() => { if (done) { closePanel(); ui.toast('ok', `${account!.name} is ${!spent ? 'ready' : account!.usage ? `logged in, ${outOfUsage(account)}` : 'logged in, its usage is being read'}`, account!.email ?? undefined); } }, [done]);
}
