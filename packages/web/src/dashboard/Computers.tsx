// The owner's computers and what Fleet itself runs: one line per computer (online, its Claude Code, its release), and
// the «Release» button with its rollout (ADR-006). The keeper builds the commit, starts it beside the running hub,
// switches only once it is healthy, then updates each computer when its sessions are between turns.
import { useEffect, useState } from 'react';
import type { HubInfo, NodeInfo } from '@fleet/protocol';
import { errorText, post, ui } from '../data/index.ts';
import { Icon, relTime, shortPath } from '../kit/index.ts';

const short = (r: string | null | undefined) => (r ? r.slice(0, 8) : 'source');

export function ComputersPanel({ nodes, hub }: { nodes: NodeInfo[]; hub: HubInfo | null }) {
  return (
    <section className="card panel">
      <div className="section-head"><h2><Icon name="computer" /> Computers <span className="count">{nodes.length}</span></h2></div>
      {nodes.map((n) => <NodeRow key={n.id} node={n} hubRelease={hub?.release ?? null} />)}
      {nodes.length === 0 && <p className="muted small">None connected.</p>}
      {hub && <ReleaseBar hub={hub} />}
    </section>
  );
}

function NodeRow({ node, hubRelease }: { node: NodeInfo; hubRelease: string | null }) {
  const behind = node.online && !!hubRelease && node.release !== hubRelease;
  return (
    <div className="node" data-testid={`node-card-${node.name}`} title={`${node.hostname} · ${node.roots.map(shortPath).join(', ')}`}>
      <div className="grow min0">
        <div className="row between gap">
          <b className="ellipsis">{node.name}</b>
          <span className={`badge ${node.online ? 'badge-ok' : 'badge-off'}`} data-testid="node-online"><i className="dot" />{node.online ? 'online' : 'offline'}</span>
        </div>
        <div className="muted small">
          Claude Code {node.claudeVersion ?? '?'}
          {(node.keeper || node.release) && <> · <span data-testid="node-release">release <span className="mono">{short(node.release)}</span></span></>}
          {behind && <> <span className="badge badge-warn">behind</span></>}
          {node.claudeBlocked && <> <span className="badge badge-warn" title={node.claudeBlocked} data-testid="node-claude-blocked">blocked</span></>}
          {!node.online && <> · seen {relTime(node.lastSeen)}</>}
        </div>
      </div>
    </div>
  );
}

function ReleaseBar({ hub }: { hub: HubInfo }) {
  // Optimistic: the switch moves under the owner's finger; the hub's broadcast (or an error) settles it.
  const [allow, setAllow] = useState(hub.supervisor);
  useEffect(() => setAllow(hub.supervisor), [hub.supervisor]);
  const r = hub.rollout;
  const moving = r?.state === 'running' ? r.nodes.filter((n) => n.state === 'done').length : null;
  const failed = r?.state === 'failed' ? r.nodes.find((n) => n.state === 'failed') : null;
  const release = () => ui.open({
    kind: 'confirm', title: `Release ${hub.branch}?`, confirmLabel: 'Release',
    body: 'Fleet builds this commit and starts the new hub beside the running one. It switches over only once the new hub is healthy, and goes back'
      + ' if it is not. Then each computer restarts into it once its sessions are between turns; their conversations resume.',
    onConfirm: async () => {
      const out = await post<{ release: string; current: boolean }>('/api/release', { ref: hub.branch });
      ui.toast('ok', out.current ? `Already on ${short(out.release)}: updating the computers` : `Releasing ${short(out.release)}`);
    },
  });
  return (
    <div className="release-bar muted small" data-testid="release-bar">
      <div className="row between gap">
        <span>Fleet runs <b className="mono" data-testid="hub-release">{short(hub.release)}</b>{hub.releasing && <> · releasing…</>}</span>
        {moving !== null && <span data-testid="rollout-progress">updating computers {moving}/{r!.nodes.filter((n) => n.state !== 'skipped').length}</span>}
        {hub.keeper && (
          <button className="btn btn-small" disabled={hub.releasing} onClick={release} data-testid="release-go"
            title={moving === null ? `Build ${hub.branch} and switch to it with a canary` : `Release ${hub.branch} now: computers still moving go to it instead`}>
            Release {hub.branch}
          </button>
        )}
      </div>
      {failed && <div className="row gap" data-testid="rollout-failed"><span className="badge badge-warn">stayed back</span> {failed.name}: {failed.detail}</div>}
      {hub.keeper && (
        <label className="switch-row switch-inline" title={`Lets Lysica put commits that are already on ${hub.branch} on every computer, with the same canary`}>
          <input type="checkbox" checked={allow} data-testid="release-supervisor" onChange={async (e) => {
            const want = e.target.checked;
            setAllow(want);
            try { setAllow((await post<HubInfo>('/api/release/supervisor', { allow: want })).supervisor); } catch (err) { setAllow(!want); ui.toast('err', 'That did not work', errorText(err)); }
          }} />
          <span>Lysica may release {hub.branch}</span>
        </label>
      )}
    </div>
  );
}
