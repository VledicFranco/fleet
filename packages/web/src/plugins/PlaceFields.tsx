// The two fields every account has, whatever reaches it (E-5): the domain it is in, when the owner has domains, and what it
// is for, which is how Lysica finds it.
import type { ReactNode } from 'react';
import { CONNECTION_PURPOSE_MAX } from '@fleet/protocol/browser';
import { named } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';

/** `domain` '': none. `fixed`: the domain is not the owner's to pick here, and why. */
export function PlaceFields({ domain, setDomain, purpose, setPurpose, fixed, note, optional, placeholder }: {
  domain: string; setDomain: (v: string) => void; purpose: string; setPurpose: (v: string) => void; fixed?: string | null; note?: ReactNode; optional?: boolean; placeholder?: string;
}) {
  const domains = useFleet().domains ?? [];
  return (
    <>
      {domains.length > 0 && (
        <div className="field">
          <label className="field-label" htmlFor="pf-domain">Domain</label>
          <select id="pf-domain" value={domain} disabled={!!fixed} onChange={(e) => setDomain(e.target.value)} data-testid="pf-domain">
            <option value="">No domain</option>
            {domains.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            {domain && !domains.some((d) => d.id === domain) && <option value={domain}>{domain} (not in your domains file)</option>}
          </select>
          {(fixed || note) && <span className="field-hint" data-testid="pf-domain-note">{fixed || note}</span>}
        </div>
      )}
      <div className="field">
        <label className="field-label" htmlFor="pf-purpose">What it is for{optional && <span className="optional">optional</span>}</label>
        <input id="pf-purpose" value={purpose} maxLength={CONNECTION_PURPOSE_MAX} onChange={(e) => setPurpose(e.target.value)} placeholder={placeholder} autoComplete="off" data-testid="pf-purpose" />
        <span className="field-hint">{named('Lysica finds the account by these words. Write what you would ask for; never a password.')}</span>
      </div>
    </>
  );
}
