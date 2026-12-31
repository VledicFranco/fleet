// What the page says of an account that Claude Code refuses for its plan (it ended, or is unpaid): only the owner can mend that, on Claude's own pages, and Fleet pays
// nothing and opens none of them by itself. Where that is comes from here, never from the words a session brought. Pure.
import type { AccountInfo } from '@fleet/protocol';
import { accountRefused, planRefused } from '@fleet/protocol/browser';

export { accountRefused, planRefused };

/** What it is called wherever a few words must do. */
export const PLAN_ENDED = 'plan ended or unpaid';

/** Why an account is refused, as its refusal says it, and the page of Claude's where that is mended. */
export function planTrouble(a: Pick<AccountInfo, 'depletedReason'>): { says: string; pay: string } {
  const said = a.depletedReason ?? '';
  if (/\borganization\b/.test(said)) return { says: 'your organization\'s plan has ended or is unpaid, or it gives you no seat with Claude Code', pay: 'https://claude.ai/admin-settings/billing' };
  if (/\bisn't included\b/.test(said)) return { says: 'its plan does not include Claude Code', pay: 'https://claude.ai/upgrade' };
  return { says: 'its plan has ended, or a payment is past due', pay: 'https://claude.ai/settings/billing' };
}
/** An address as it is read: without what each begins with. */
export const payAt = (a: Pick<AccountInfo, 'depletedReason'>): string => planTrouble(a).pay.replace('https://', '');
