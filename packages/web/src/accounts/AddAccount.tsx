// Add a Claude Code account to a computer. Two obvious paths, one field:
//   1. use the login that already exists on that computer (~/.claude) — ready in seconds;
//   2. log in another subscription — creates an isolated profile and opens Claude Code's own login.
import { useEffect, useMemo, useState } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { errorText, post, ui, unanswered } from '../data/index.ts';
import { Icon, Modal, navigate, burst, useHere } from '../kit/index.ts';

const isDefaultDir = (a: AccountInfo) => Boolean(a.adopted) && /\/\.claude\/?$/.test(a.configDir);

export function suggestAccountName(accounts: AccountInfo[], nodeId: string): string {
  const taken = new Set(accounts.filter((a) => a.nodeId === nodeId).map((a) => a.name));
  for (const n of ['main', 'work', 'personal']) if (!taken.has(n)) return n;
  for (let i = 2; ; i++) if (!taken.has(`account-${i}`)) return `account-${i}`;
}

export function AddAccountDialog({ nodes, accounts, initialNodeId }: { nodes: NodeInfo[]; accounts: AccountInfo[]; initialNodeId?: string }) {
  const online = nodes.filter((n) => n.online);
  const start = initialNodeId ?? online[0]?.id ?? nodes[0]?.id ?? '';
  const [nodeId, setNodeId] = useState(start);
  // Opened while the page still learns its computers, it starts from one as soon as it is known.
  useEffect(() => { if (!nodeId && start) setNodeId(start); }, [nodeId, start]);
  const [name, setName] = useState('');
  const [adoptDir, setAdoptDir] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const node = nodes.find((n) => n.id === nodeId);
  const suggestion = useMemo(() => suggestAccountName(accounts, nodeId), [accounts, nodeId]);
  const finalName = name.trim() || suggestion;
  const nameTaken = accounts.some((a) => a.nodeId === nodeId && a.name === finalName);
  const hasDefault = accounts.some((a) => a.nodeId === nodeId && isDefaultDir(a));
  useEffect(() => { setError(null); }, [nodeId, name]);

  const here = useHere();
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try { await fn(); } catch (e) {
      if (here.current) setError(errorText(e));
      else ui.toast('err', unanswered(e) ? `No answer about ${finalName}` : `${finalName}: that did not work`, errorText(e));
    } finally { setBusy(null); }
  };
  const adopt = (dir: string, key: string) => run(key, async () => {
    const a = await post<AccountInfo>('/api/accounts', { nodeId, name: finalName, adoptConfigDir: dir });
    if (here.current) ui.close();
    if (a.status === 'ready') { burst(); ui.toast('ok', `${a.name} is ready`, a.email ?? undefined); }
    else ui.toast('warn', `${a.name} was added but is not logged in`, 'Use “Log in” on its card.');
  });
  const createAndLogin = () => run('login', async () => {
    const a = await post<AccountInfo>('/api/accounts', { nodeId, name: finalName });
    const s = await post<SessionInfo>(`/api/accounts/${encodeURIComponent(a.id)}/login`);
    const go = () => navigate(`/session/${encodeURIComponent(s.id)}`);
    if (!here.current) { ui.made(`${a.name} can be logged in now`, go); return; }
    ui.close();
    go();
  });

  const disabled = !!busy || !nodeId || !node?.online || nameTaken;
  return (
    <Modal title="Add a Claude account" icon="user" onClose={() => ui.close()} testId="add-account-dialog">
      <div className="form">
        <div className="row gap wrap">
          {nodes.length > 1 && (
            <label className="grow">On computer
              <select value={nodeId} onChange={(e) => setNodeId(e.target.value)} data-testid="acc-node">
                {nodes.map((n) => <option key={n.id} value={n.id}>{n.name}{n.online ? '' : ' (offline)'}</option>)}
              </select>
            </label>
          )}
          <label className="grow">Name it
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={suggestion} maxLength={64} autoFocus data-testid="acc-name" />
          </label>
        </div>
        {nameTaken && <div className="hint hint-warn">There is already an account called “{finalName}” on {node?.name}.</div>}
        {node && !node.online && <div className="hint hint-warn">{node.name} is offline. Start its Fleet node first.</div>}

        <div className="choices">
          {!hasDefault && (
            <button type="button" className="choice choice-primary" disabled={disabled} onClick={() => void adopt('~/.claude', 'default')} data-testid="acc-adopt-default">
              <span className="choice-icon"><Icon name="bolt" size={20} /></span>
              <span>
                <b>{busy === 'default' ? 'Connecting…' : `Use the Claude login already on ${node?.name ?? 'this computer'}`}</b>
                <small>The account you already use in Claude Code there (<code>~/.claude</code>). Ready in seconds, nothing to type.</small>
              </span>
            </button>
          )}
          <button type="button" className="choice" disabled={disabled} onClick={() => void createAndLogin()} data-testid="acc-submit">
            <span className="choice-icon"><Icon name="login" size={20} /></span>
            <span>
              <b>{busy === 'login' ? 'Opening login…' : 'Log in another subscription'}</b>
              <small>Opens Claude Code’s own login in a terminal here. Open its link on any device and paste the code back. Kept separate from your other accounts.</small>
            </span>
          </button>
        </div>

        <button type="button" className="link-btn" onClick={() => setAdvanced((v) => !v)} data-testid="acc-advanced">
          <Icon name="chevron" size={14} /> {advanced ? 'Hide' : 'Use a different, already logged-in config folder'}
        </button>
        {advanced && (
          <div className="row gap">
            <input className="grow mono" value={adoptDir} onChange={(e) => setAdoptDir(e.target.value)} placeholder="~/.claude-work" data-testid="acc-adopt" />
            <button type="button" className="btn" disabled={disabled || !adoptDir.trim()} onClick={() => void adopt(adoptDir.trim(), 'custom')} data-testid="acc-adopt-submit">{busy === 'custom' ? 'Adding…' : 'Use this folder'}</button>
          </div>
        )}
        {error && <div className="error" data-testid="form-error">{error}</div>}
        <p className="fineprint"><Icon name="shield" size={13} /><span>Fleet never reads or stores your Claude credentials. It runs the official <code>claude</code> program and asks it.</span></p>
      </div>
    </Modal>
  );
}
