// What a session was started with and never got (`SessionInfo.firstPrompt`): that its computer types it no more is said here, with why, and its words stay to be read, copied,
// or put in the prompt box under the terminal, from where the owner sends them as any others (Composer.tsx). It goes once the session took those words. Not amber: what
// waits for the owner is in the tray (UX.md rule 2), and this is said only here, in the timeline and to Lysica. `unsure`: it was typed, and it may have it.
import type { SessionInfo } from '@fleet/protocol';
import { draftOf } from '../data/index.ts';
import { AnswerButton, Icon, useActiveTasks } from '../kit/index.ts';

export function FirstPrompt({ s }: { s: SessionInfo }) {
  const first = s.firstPrompt;
  return first && first.why !== null ? <Unsent s={s} text={first.text} why={first.why} unsure={first.unsure === true} /> : null;
}

function Unsent({ s, text, why, unsure }: { s: SessionInfo; text: string; why: string; unsure: boolean }) {
  const live = s.state !== 'exited';
  // One of a task that is still at work is told again by the hub itself (docs/spec.md «Tasks»), unless it may have it: sent from here too, it would stand there twice.
  const again = useActiveTasks().some((t) => t.sessionId === s.id && (t.status === 'working' || t.status === 'verifying')) && !unsure;
  const use = () => draftOf(s.id).set((now) => (now.includes(text) ? now : [text, now].filter(Boolean).join('\n')));
  return (
    <div className="banner" data-testid="first-prompt">
      <div><Icon name="alert" /> <span className="grow min0"><b>{unsure ? 'Nothing says that it has its first task.' : 'It has not had its first task.'}</b> {why[0]?.toUpperCase()}{why.slice(1)}.{live && again && ' Fleet gives it the task again by itself, once its prompt box is free.'}</span></div>
      <pre className="first-prompt">{text}</pre>
      {live && !again && <div className="row gap"><AnswerButton answers={text} className="btn btn-primary" onClick={use} data-testid="first-prompt-use">Put it in the prompt box</AnswerButton></div>}
    </div>
  );
}
