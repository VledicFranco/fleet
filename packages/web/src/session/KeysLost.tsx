// Keys typed in a session's terminal that may have gone nowhere: said where the owner sees it wherever the page is scrolled, on the
// prompt box, for none follow them until the owner has looked (data ws.ts: a line with a hole in it is never sent on).
import { AnswerButton, useFleet } from '../kit/index.ts';

export function KeysLost({ session, onGoOn }: { session: string; onGoOn: () => void }) {
  const { connected, keysLost } = useFleet();
  if (keysLost !== session) return null;
  return (
    <div className="error keys-lost" role="alert" data-testid="keys-lost">
      <span className="grow min0">{connected ? 'Some keys may be lost, and none were sent since: look first.' : 'Some keys may be lost, and none are sent now.'}</span>
      {/* There from the start, so that nothing moves as the hub is back; it takes no press meant for what stood there before. */}
      <AnswerButton answers={connected ? 'on' : 'off'} className="btn btn-small" disabled={!connected} onClick={onGoOn} data-testid="keys-go-on">Go on typing</AnswerButton>
    </div>
  );
}
