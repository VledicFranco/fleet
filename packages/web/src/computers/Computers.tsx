// The owner's computers and what Fleet itself runs: one line per computer (online, its Claude Code, its release), and
// the «Release» button with its rollout (ADR-006). The keeper builds the commit, starts it beside the running hub,
// switches only once it is healthy, then updates each computer when its sessions are between turns. One that runs from a folder
// of Fleet's code is not among them: it is not behind, and its row says so and what updates it.
import { useEffect, useState } from 'react';
import type { HubInfo, NodeInfo } from '@fleet/protocol';
import { byHand } from '@fleet/protocol/browser';
import { errorText, named, post, ui } from '../data/index.ts';
import { ComputerTakes, nodeTone, relTime, shortPath, TONE_WORDS, ToneBadge, useFull } from '../kit/index.ts';
import { ConnectComputer } from './ConnectComputer.tsx';

const short = (r: string | null | undefined) => (r ? r.slice(0, 8) : 'source');

export function ComputersPanel({ nodes, hub }: { nodes: NodeInfo[]; hub: HubInfo | null }) {
  return (
    <section data-testid="computers-panel">
      {nodes.map((n) => <NodeRow key={n.id} node={n} hubRelease={hub?.release ?? null} />)}
      {nodes.length === 0 && <><p className="muted small">None connected yet. Run this in Fleet's folder on the computer you want to use:</p><ConnectComputer /></>}
      {hub && <ReleaseBar hub={hub} own={nodes.filter(byHand).map((n) => n.name)} />}
    </section>
  );
}

function NodeRow({ node, hubRelease }: { node: NodeInfo; hubRelease: string | null }) {
  const full = (useFull()?.has(node.id) ?? false) && node.online;
  const own = !!hubRelease && byHand(node), behind = node.online && !!hubRelease && !own && node.release !== hubRelease;
  return (
    <div className="node" data-testid={`node-card-${node.name}`} title={`${node.hostname} · ${node.roots.map(shortPath).join(', ')}`}>
      <div className="grow min0">
        <div className="row between gap">
          <b className="name">{node.name}</b>
          <ToneBadge tone={nodeTone(node.online, full)} data-testid="node-online">{!node.online ? 'offline' : full ? TONE_WORDS['needs-you'] : 'online'}</ToneBadge>
        </div>
        <div className="muted small">
          Claude Code {node.claudeVersion ?? '?'}
          {(node.keeper || node.release) && <> · <span data-testid="node-release">release <span className="mono">{short(node.release)}</span></span></>}
          {behind && <> <ToneBadge tone="quiet">behind</ToneBadge></>}
          {own && <> · runs from a folder of Fleet's code</>}
          {!node.online && <> · seen {relTime(node.lastSeen)}</>}
        </div>
        {own && <div className="muted small" data-testid="node-by-hand">Releases leave it as it is; which commit it runs is not known here. To update it, stop its node there, pull the code, run <code>npm ci</code> and start it again.</div>}
        {node.online && <ComputerTakes id={node.id} />}
      </div>
    </div>
  );
}

/** `own`: the computers that no release moves (protocol, byHand). */
function ReleaseBar({ hub, own }: { hub: HubInfo; own: string[] }) {
  // Optimistic: the switch moves under the owner's finger; the hub's broadcast (or an error) settles it.
  const [allow, setAllow] = useState(hub.supervisor);
  useEffect(() => setAllow(hub.supervisor), [hub.supervisor]);
  const r = hub.rollout;
  const moving = r?.state === 'running' ? r.nodes.filter((n) => n.state === 'done').length : null;
  const failed = r?.state === 'failed' ? r.nodes.find((n) => n.state === 'failed') : null;
  const release = () => ui.open({
    kind: 'confirm', title: `Release ${hub.branch}?`, confirmLabel: 'Release',
    body: 'Fleet builds this commit and starts the new hub beside the running one. It switches over only once the new hub is healthy, and goes back'
      + ' if it is not. Then each computer restarts into it once its sessions are between turns; their conversations resume.'
      + (own.length ? ` ${own.join(', ')} ${own.length > 1 ? 'stay as they are: they run' : 'stays as it is: it runs'} from a folder of Fleet's code.` : ''),
    onConfirm: async () => {
      const out = await post<{ release: string; current: boolean }>('/api/release', { ref: hub.branch });
      ui.toast('ok', out.current ? `Already on ${short(out.release)}: updating the computers` : `Releasing ${short(out.release)}`);
    },
  });
  return (
    <div className="release-bar muted small" data-testid="release-bar">
      <div className="row between gap wrap">
        <span>Fleet runs <b className="mono" data-testid="hub-release">{short(hub.release)}</b>{hub.releasing && <> · releasing…</>}</span>
        {moving !== null && <span data-testid="rollout-progress">updating computers {moving}/{r!.nodes.filter((n) => n.state !== 'skipped').length}</span>}
        {hub.keeper && (
          <button className="btn btn-small" disabled={hub.releasing} onClick={release} data-testid="release-go"
            title={moving === null ? `Build ${hub.branch} and switch to it with a canary` : `Release ${hub.branch} now: computers still moving go to it instead`}>
            Release {hub.branch}
          </button>
        )}
      </div>
      {failed && <div className="row gap" data-testid="rollout-failed"><ToneBadge tone="broken">stayed back</ToneBadge> {failed.name}: {failed.detail}</div>}
      {hub.keeper && (
        <label className="switch-row switch-inline" title={`Lets ${named('Lysica')} put commits that are already on ${hub.branch} on every computer, with the same canary`}>
          <input type="checkbox" className="switch" checked={allow} data-testid="release-supervisor" onChange={async (e) => {
            const want = e.target.checked;
            setAllow(want);
            try { setAllow((await post<HubInfo>('/api/release/supervisor', { allow: want })).supervisor); } catch (err) { setAllow(!want); ui.toast('err', 'That did not work', errorText(err)); }
          }} />
          <span>{named('Lysica may release')} {hub.branch}</span>
        </label>
      )}
    </div>
  );
}
