// How each kind of node on the live map looks: Lysica, a computer, an account with its usage, a session with the task it
// works on, a task no session works on yet, and the count of work folded away. Every state is written in words on its
// node (colour is never the only cue). A session's node opens the session; the others only say something.
import { createContext, memo, useContext, type ReactNode } from 'react';
import { Handle, Position, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import { Icon, navigate, sessionFolder, StateBadge, taskReasonText, taskStatusText, useTick } from '../kit/index.ts';
import type { AccountSpot, ComputerSpot, Flow, FoldSpot, LysicaSpot, SessionSpot, Spot, TaskSpot } from './layout.ts';
import { accountUsage } from './tree.ts';

/** What the spots need from the map besides their own data: the picture at its centre, and folding a group's work. */
export interface MapContext { centre: ReactNode; toggle: (group: string) => void }
export const SpotContext = createContext<MapContext>({ centre: null, toggle: () => undefined });

export type SpotNode = { [K in Spot['kind']]: Node<{ spot: Extract<Spot, { kind: K }> }, K> }[Spot['kind']];
type Props<S extends Spot> = NodeProps<Node<{ spot: S }>>;

const FLOW_WORDS: Record<Flow, string> = { idle: 'quiet', busy: 'working', waiting: 'needs you', limited: 'out of usage', off: 'offline' };

/** React Flow ties an edge to a handle on each of its nodes; the line itself is drawn from the layout's path. */
const Ends = () => (
  <>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </>
);

const LysicaView = memo(function LysicaView(_: Props<LysicaSpot>) {
  return <div className="map-lysica" data-testid="map-lysica">{useContext(SpotContext).centre}<Ends /></div>;
});

const ComputerView = memo(function ComputerView({ data }: Props<ComputerSpot>) {
  const { node, sessions, flow } = data.spot;
  return (
    <div className={`map-box map-computer flow-${flow}`} data-testid={`map-computer-${node.name}`} data-flow={flow}
      title={`${node.hostname} · Claude Code ${node.claudeVersion ?? '?'}`}>
      <Icon name="computer" size={16} />
      <span className="min0">
        <b className="ellipsis">{node.name}</b>
        <small className="muted ellipsis">{FLOW_WORDS[flow]}{node.online && <span className="map-count"> · {sessions} session{sessions === 1 ? '' : 's'}</span>}</small>
      </span>
      <Ends />
    </div>
  );
});

const AccountView = memo(function AccountView({ data }: Props<AccountSpot>) {
  const { account, flow } = data.spot;
  useTick(60_000); // «back in 2h» counts down while nothing else changes
  const usage = accountUsage(account);
  return (
    <div className={`map-box map-account usage-${usage.level} flow-${flow}`} data-testid={`map-account-${account.name}`} data-flow={flow} data-status={account.status}
      title={`${account.name}: ${usage.text}`}>
      <Icon name="user" size={15} />
      <span className="min0">
        <b className="ellipsis">{account.name}</b>
        <small className="ellipsis" data-testid="map-account-usage">{usage.text}</small>
      </span>
      {usage.pct !== null && <i className="map-usage" aria-hidden="true"><i style={{ width: `${usage.pct}%` }} /></i>}
      <Ends />
    </div>
  );
});

/** A session's one state word. A task that waits for the owner says more than «idle» or «working»; one being checked, than «idle». */
function SessionState({ spot: { session: s, task } }: { spot: SessionSpot }) {
  const calm = s.state === 'idle' || s.state === 'busy' || s.state === 'spawning';
  if (task && ((task.status === 'suspended' && calm) || (task.status === 'verifying' && s.state === 'idle'))) {
    return <span className={`badge ${task.status === 'suspended' ? 'state-awaiting-permission' : 'state-busy'}`} data-testid="task-state"><i className="dot" />{taskStatusText(task.status)}</span>;
  }
  return <StateBadge state={s.state} gate={s.gate} />;
}

const SessionView = memo(function SessionView({ data }: Props<SessionSpot>) {
  const { session: s, task, place, suggestions, flow, h } = data.spot;
  const open = () => navigate(`/session/${encodeURIComponent(s.id)}`);
  const row = h < 50;
  const wants = flow === 'waiting' || flow === 'limited' ? ' wants' : '';
  // A task's worker is named after its number: what it works on says more.
  const title = <b className="ellipsis session-title" data-testid={task ? 'map-task' : undefined}>{s.role === 'supervisor' && <Icon name="bot" />}{task ? <><Icon name="check" size={13} />{task.objective}</> : s.name}</b>;
  // A session is usually named after its folder: say the folder only when it is another word.
  const folder = sessionFolder(s);
  const where = [task && `Task ${task.id}`, (task || folder !== s.name) && folder, !row && s.model].filter(Boolean).join(' · ');
  const state = (
    <span className="row gap map-state">
      {suggestions > 0 && <span className="badge badge-warn" data-testid="suggestion-count" title="Suggestions from Lysica">{suggestions}</span>}
      <SessionState spot={data.spot} />
    </span>
  );
  return (
    <div className={`map-box session-card st-${s.state}${wants} ${row ? 'map-row' : 'map-session'}`} data-testid={`session-card-${s.name}`} data-flow={flow}
      title={`${s.name} ${place}\n${s.cwd}${task ? `\n${task.objective.slice(0, 300)}` : ''}`}
      role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      {row ? <>{title}<span className="muted small ellipsis map-where">{task ? '' : where}</span>{state}</> : (
        <>
          <div className="row between gap">{title}{state}</div>
          <div className="muted small ellipsis">{where}</div>
          <div className="map-session-last ellipsis" data-testid="last-message">{s.lastMessage ?? ''}</div>
        </>
      )}
      <span className="map-heard">{place}</span>
      <Ends />
    </div>
  );
});

const TaskView = memo(function TaskView({ data }: Props<TaskSpot>) {
  const { task: t, flow, h } = data.spot;
  const row = h < 50;
  const why = `${taskStatusText(t.status)}${t.reason ? `: ${taskReasonText(t.reason)}` : ''}`;
  const status = <small className={`ellipsis ${flow === 'waiting' ? 'map-waits' : 'muted'}`}>{row ? taskStatusText(t.status) : `Task ${t.id} · ${why}`}</small>;
  return (
    <div className={`map-box map-task flow-${flow}${row ? ' map-row' : ''}${flow === 'waiting' ? ' wants' : ''}`} data-testid={`map-task-${t.id}`} data-flow={flow} data-status={t.status}
      title={`Task ${t.id}: ${t.objective.slice(0, 300)}\n${why}`}>
      <Icon name="check" size={14} />
      <span className="min0"><b className="ellipsis">{t.objective}</b>{status}</span>
      <Ends />
    </div>
  );
});

const FoldView = memo(function FoldView({ data }: Props<FoldSpot>) {
  const { group, open, place, busy, idle, tasks, queued, flow } = data.spot;
  const { toggle } = useContext(SpotContext);
  const what = [busy && `${busy} working`, idle && `${idle} quiet`, tasks && `${tasks} task${tasks === 1 ? '' : 's'}${tasks === queued ? ' queued' : ''}`].filter(Boolean).join(' · ');
  return (
    <button className={`map-box map-row map-fold flow-${flow}`} aria-expanded={open} onClick={() => toggle(group)} data-testid="map-fold" data-flow={flow}>
      <Icon name="chevron" size={14} />
      <span className="ellipsis">{what}</span>
      <span className="map-heard">{place}</span>
      <small className="muted">{open ? 'Hide' : 'Show'}</small>
      <Ends />
    </button>
  );
});

// Defined once, outside every component: a new object here would make React Flow mount every node again.
export const SPOT_TYPES: NodeTypes = { lysica: LysicaView, computer: ComputerView, account: AccountView, session: SessionView, task: TaskView, fold: FoldView };
