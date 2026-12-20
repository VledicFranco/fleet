// The common blocks of a plugin's card (protocol's CardBlock), drawn the same for every plugin: text, figures, lists, a
// meter, and the codes that link a device. Everything is plain text: words may be other people's. A model's words carry
// a mark of their own. On the canvas a block has no buttons: the card opens, and there each thing has its own, and a link
// says the host it goes to. A block this page does not know is skipped (a newer hub).
import { useLayoutEffect, useRef, useState } from 'react';
import type { CardBlock, CardItem, PluginCard, PluginState } from '@fleet/protocol';
import { AnswerButton, asTone, Glyph, Host, Icon, spanText, ToneIcon, whenText } from '../kit/index.ts';
import { openLink } from './act.ts';
import { ActButton } from './ActButton.tsx';

export interface Seen {
  plugin: PluginState; card: PluginCard; where: 'card' | 'panel'; now: Date; lost: boolean;
}

export function Item({ item, seen }: { item: CardItem; seen: Seen }) {
  const { plugin, card, where, now, lost } = seen;
  const from = item.instance && item.instance !== card.instance ? plugin.instances.find((i) => i.id === item.instance)?.title : undefined;
  const when = spanText(item.at, item.until, now);
  return (
    <li className="pi" data-tone={item.tone ? asTone(item.tone) : undefined} data-testid="plugin-item">
      <span className="pi-mark">{item.tone && asTone(item.tone) !== 'quiet' ? <ToneIcon tone={asTone(item.tone)} size={15} /> : <Glyph icon={item.icon ?? 'chat'} size={14} />}</span>
      <div className="pi-body">
        <p className="pi-title"><b>{item.title}</b>{when && <time className="pi-when">{when}</time>}</p>
        {/* One line on the canvas: what a model made of it says more than where the words begin. */}
        {(item.who || item.detail) && !(item.gist && where === 'card') && <p className="pi-detail">{item.who && <span className="pi-who">{item.who}</span>}{item.detail}</p>}
        {item.gist && <p className="pi-gist"><Icon name="sparkles" size={12} /><span className="sr">Written by a model: </span>{item.gist}</p>}
        {from && where === 'panel' && <span className="pi-from">{from}</span>}
        {where === 'panel' && (item.href || item.actions?.length) && (
          <div className="pi-acts">
            {item.href && <AnswerButton answers={item.href} className="btn btn-small" onClick={() => openLink(item.href!)} data-testid="item-open"><Icon name="open" size={13} /> Open<Host href={item.href} /></AnswerButton>}
            {item.actions?.map((a) => <ActButton key={a.id} plugin={plugin.id} card={card} item={item.id} action={a} lost={lost} small testId={`item-${a.id}`} />)}
          </div>
        )}
      </div>
    </li>
  );
}

/** On the canvas: the items that fit whole (what does not goes to a column out of sight), and how many more there are. */
function Fitting({ items, more, seen }: { items: CardItem[]; more: number; seen: Seen }) {
  const list = useRef<HTMLUListElement>(null);
  const [out, setOut] = useState(0);
  useLayoutEffect(() => {
    const ul = list.current!;
    const measure = () => setOut([...ul.children].filter((li) => (li as HTMLElement).offsetLeft > ul.offsetLeft).length);
    measure();
    const size = new ResizeObserver(measure);
    size.observe(ul);
    return () => size.disconnect();
  }, [items]);
  return (
    <>
      <ul ref={list}>{items.map((i) => <Item key={i.id} item={i} seen={seen} />)}</ul>
      {out + more > 0 && <p className="muted small pb-more" data-testid="more-items">and {out + more} more</p>}
    </>
  );
}

/** A QR code's dark squares as one path. */
export function qrPath(rows: string[]): string {
  return rows.map((row, y) => [...row.matchAll(/1+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`).join('')).join('');
}

/** A code that links a device stops being one when its time is up, and means nothing while the hub is out of reach. */
function Covered({ until, seen, children }: { until?: string; seen: Seen; children: JSX.Element }) {
  const over = seen.lost || (until !== undefined && Date.parse(until) <= seen.now.getTime());
  return <div className={`pb-code${over ? ' over' : ''}`} data-testid="link-code" data-over={over}>{over ? <p className="muted small"><Icon name="clock" /> {seen.lost ? 'Not live: the hub is out of reach' : 'This code ran out. A new one comes in a moment.'}</p> : children}</div>;
}

function Block({ block: b, seen, room }: { block: CardBlock; seen: Seen; room: number }) {
  const [all, setAll] = useState(false);
  switch (b.type) {
    case 'text': return <p className={`pb-text${b.by === 'ai' ? ' by-ai' : ''}`}>{b.by === 'ai' && <span className="pb-ai"><Icon name="sparkles" size={12} /> Written by a model{b.at ? `, ${whenText(b.at, seen.now)}` : ''}</span>}{b.text}</p>;
    case 'stats': return (
      <dl className="pb-stats">
        {b.stats.map((s) => <div key={s.label} data-tone={s.tone ? asTone(s.tone) : undefined}><dd>{s.icon && <Glyph icon={s.icon} size={14} />}{s.value}</dd><dt>{s.label}</dt></div>)}
      </dl>
    );
    case 'list': {
      const shown = all ? b.items : b.items.slice(0, room);
      const left = b.items.length - shown.length;
      if (!b.items.length) return <div className="pb-list">{b.title && <h3>{b.title}</h3>}<p className="muted small">Nothing here.</p></div>;
      return (
        <div className="pb-list">
          {b.title && <h3>{b.title}</h3>}
          {seen.where === 'card' ? <Fitting items={shown} more={left + (b.more ?? 0)} seen={seen} /> : (
            <>
              <ul>{shown.map((i) => <Item key={i.id} item={i} seen={seen} />)}</ul>
              {left > 0 && <button className="link-btn" onClick={() => setAll(true)}>{left} more</button>}
              {left === 0 && !!b.more && <p className="muted small pb-more">and {b.more} more</p>}
            </>
          )}
        </div>
      );
    }
    case 'meter': return (
      <div className="pb-meter" data-tone={b.tone ? asTone(b.tone) : undefined}><span>{b.label}</span><span className="meter-bar"><span className="meter-fill" style={{ width: `${b.pct}%` }} /></span><span>{Math.round(b.pct)}%</span></div>
    );
    case 'qr': return (
      <Covered until={b.until} seen={seen}><>
        <svg className="pb-qr" viewBox={`-4 -4 ${b.rows[0].length + 8} ${b.rows.length + 8}`} role="img" aria-label="QR code" shapeRendering="crispEdges"><rect x="-4" y="-4" width="100%" height="100%" fill="#fff" /><path d={qrPath(b.rows)} fill="#000" /></svg>
        {b.caption && <p className="small">{b.caption}</p>}
      </></Covered>
    );
    case 'code': return <Covered until={b.until} seen={seen}><><code className="pb-digits">{b.code}</code>{b.caption && <p className="small">{b.caption}</p>}</></Covered>;
    default: return null;
  }
}

/** How many items of a list fit on the canvas, by the card's size; opened, the first dozen. */
const ROOM = { card: { s: 1, m: 3, l: 4 }, panel: { s: 12, m: 12, l: 12 } } as const;

export function Blocks({ seen }: { seen: Seen }) {
  const room = ROOM[seen.where][seen.card.size ?? 's'] ?? 1;
  const { blocks } = seen.card;
  // A card that is not large has room for one thing: what there is to act on before any figure.
  const main = blocks.find((b) => b.type !== 'stats') ?? blocks[0];
  const shown = seen.where === 'card' && seen.card.size !== 'l' && main ? [main] : blocks;
  return <div className={`pb pb-${seen.where}`}>{shown.map((b, i) => <Block key={i} block={b} seen={seen} room={room} />)}</div>;
}
