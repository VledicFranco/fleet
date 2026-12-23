// The first steps (UX.md rule 3), over the empty canvas: connect a computer, then a Claude account, each with the one
// thing to do.
import { useState } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { errorText, post, ui } from '../data/index.ts';
import { burst, Icon } from '../kit/index.ts';
import { suggestAccountName } from '../accounts/index.ts';
import { ConnectComputer } from '../computers/index.ts';

export function NoComputers() {
  return (
    <section className="card onboarding" data-testid="no-computers">
      <h2><Icon name="computer" size={22} /> Connect a computer</h2>
      <p className="muted">Run the Fleet node on each computer that should run Claude Code. <span className="onboarding-why">It dials out to this hub; nothing is opened to the network.</span></p>
      <ConnectComputer />
    </section>
  );
}

export function Onboarding({ nodes }: { nodes: NodeInfo[] }) {
  const [busy, setBusy] = useState(false);
  const node = nodes.find((n) => n.online) ?? nodes[0];
  const adopt = async () => {
    setBusy(true);
    try {
      const a = await post<AccountInfo>('/api/accounts', { nodeId: node.id, name: suggestAccountName([], node.id), adoptConfigDir: '~/.claude' });
      if (a.status === 'ready') { burst(); ui.toast('ok', `${a.name} is ready`, a.email ?? 'You can start a session now.'); }
      else ui.toast('warn', 'That computer is not logged in to Claude Code yet', 'Use «Log in» on the account.');
    } catch (e) { ui.toast('err', 'Could not add the account', errorText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card onboarding" data-testid="onboarding">
      <h2><Icon name="user" size={22} /> Connect your first Claude account</h2>
      <p className="muted"><span className="onboarding-why">Sessions run on your own Claude subscription. </span><b>{node.name}</b> is {node.online ? 'online' : 'offline'}{node.claudeVersion ? <> with Claude Code {node.claudeVersion}</> : null}.</p>
      <div className="row gap wrap">
        <button className="btn btn-primary btn-glow btn-big" disabled={busy || !node.online} onClick={() => void adopt()} data-testid="onboard-adopt">
          <Icon name="bolt" /> {busy ? 'Connecting…' : `Use the Claude login on ${node.name}`}
        </button>
        <button className="btn btn-big" onClick={() => ui.open({ kind: 'add-account', nodeId: node.id })} data-testid="onboard-login"><Icon name="login" /> Log in a different subscription</button>
      </div>
      <p className="fineprint"><Icon name="shield" size={13} /><span>Fleet never reads or stores your Claude credentials.</span></p>
    </section>
  );
}
