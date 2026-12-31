// What the canvas says in one look, and the owner's hold on it (UX.md rules 13, 15): how many things are in each state
// that matters, each a button that goes to the next of them, where no decision is counted that none waits (H-22), whether
// what is shown is live, and the camera: nearer, farther, everything, and moving the zones about.
import { Icon, lens, timeOfDay, TONE_WORDS, ToneIcon, type Tone } from '../kit/index.ts';

/** The states worth counting: what is quiet or done asks for nothing. */
const COUNTED: readonly Tone[] = ['needs-you', 'broken', 'working', 'unknown'];

/** `calm`: what stands in the amber count's place while nothing is counted there (decisions/calm.ts); null while the page cannot know. */
export function Status({ counts, calm, lost, connected, onNext }: { counts: Record<Tone, number>; calm: string | null; lost: string | null; connected: boolean; onNext: (tone: Tone) => void }) {
  const shown = COUNTED.map((tone) => ({ tone, n: counts[tone] })).filter((x) => x.n > 0);
  return (
    <div ref={lens} className="hud hud-status" data-testid="status">
      {calm && !counts['needs-you'] && !lost && <span className="hud-calm" title={calm} data-testid="no-decision">{calm}</span>}
      {shown.map(({ tone, n }) => (
        <button key={tone} className={`hud-count tone-text-${tone}`} onClick={() => onNext(tone)} title={`${n} ${TONE_WORDS[tone]}: go to the next`} data-testid={`count-${tone}`}>
          <ToneIcon tone={tone} size={18} label="" /><b>{n}</b><span className="sr">{TONE_WORDS[tone]}</span>
        </button>
      ))}
      <span className={`hud-live${lost ? ' hud-lost' : ''}`} role="status" data-testid="ws-status" title={lost ? 'The hub is out of reach: this is how it was' : 'Live'}>
        {lost
          ? <><Icon name="clock" size={15} />as of {timeOfDay(lost)}<span className="sr">, the last word from the hub; reconnecting</span></>
          : <><i className={`dot${connected ? ' dot-ok' : ''}`} /><span className="sr">{connected ? 'live' : 'reconnecting'}</span></>}
      </span>
    </div>
  );
}

export function Controls({ onFit, onZoom, arranging, arranged, onArrange, onReset }: {
  onFit: () => void; onZoom: (by: 'in' | 'out') => void; arranging: boolean; arranged: boolean; onArrange: () => void; onReset: () => void;
}) {
  return (
    <div ref={lens} className="hud hud-controls" role="group" aria-label="The canvas">
      {arranging && arranged && <button className="icon-btn" onClick={onReset} aria-label="Put everything back where it was" title="Put everything back" data-testid="map-reset"><Icon name="refresh" size={17} /></button>}
      <button className={`icon-btn hud-arrange${arranging ? ' on' : ''}`} aria-pressed={arranging} onClick={onArrange} aria-label="Move the zones about" title={arranging ? 'Done moving' : 'Move the zones about'} data-testid="map-arrange"><Icon name="move" size={17} /></button>
      <button className="icon-btn hud-zoom" onClick={() => onZoom('out')} aria-label="Farther" title="Farther (−)" data-testid="map-zoom-out"><Icon name="minus" size={17} /></button>
      <button className="icon-btn hud-zoom" onClick={() => onZoom('in')} aria-label="Nearer" title="Nearer (+)" data-testid="map-zoom-in"><Icon name="plus" size={17} /></button>
      <button className="icon-btn" onClick={onFit} aria-label="Show everything" title="Show everything (0)" data-testid="map-fit"><Icon name="fit" size={17} /></button>
    </div>
  );
}
