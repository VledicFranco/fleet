// A plugin's card, opened: everything in it with room and its own scroll, what was read to say it, and its buttons.
import type { PluginCard, PluginState } from '@fleet/protocol';
import { asTone, cardTone, connectionPath, Glyph, Icon, instanceOf, navigate, relTime, ToneIcon, troubleOf, useFleet, useLost, useTick } from '../kit/index.ts';
import { mend } from './act.ts';
import { ActButton } from './ActButton.tsx';
import { Body } from './Body.tsx';

export function CardPanel({ plugin: id, instance: of, card: cardId }: { plugin: string; instance: string | null; card: string }) {
  const { plugins, loaded } = useFleet();
  const lost = useLost() !== null;
  useTick(30_000);
  const plugin = plugins.find((p) => p.id === id);
  const card = plugin?.cards.find((c) => c.id === cardId && (c.instance ?? null) === of);
  if (!plugin || !card) {
    return <div className="card empty" data-testid="card-gone"><b>{loaded ? 'This card is gone' : 'Loading…'}</b>{loaded && <p className="muted">What it showed is over, or its account was switched off or removed.</p>}</div>;
  }
  return <Opened plugin={plugin} card={card} lost={lost} />;
}

function Opened({ plugin, card, lost }: { plugin: PluginState; card: PluginCard; lost: boolean }) {
  const instance = instanceOf(plugin, card.instance);
  const all = instance && troubleOf(plugin, instance);
  // A card that waits for the owner says itself what comes first: that it has not read yet is not the news.
  const trouble = all?.tone === 'working' && asTone(card.tone) === 'needs-you' ? null : all;
  return (
    <article className="plugin-open" data-testid={`card-panel-${plugin.id}`} data-tone={cardTone(plugin, card)}>
      <header className="plugin-open-head">
        <span className="plugin-icon"><Glyph icon={card.icon ?? plugin.info?.icon} size={20} /></span>
        <div className="grow min0"><h2>{card.title}</h2>{card.headline && <p className="muted">{card.headline}</p>}</div>
        <ToneIcon tone={cardTone(plugin, card)} size={22} />
      </header>
      {trouble && (
        <div className="callout" data-testid="card-trouble"><ToneIcon tone={trouble.tone} label="" /><span>{trouble.says}</span>{trouble.fix && <button className="btn btn-small btn-primary" disabled={lost && trouble.fix !== 'settings'} onClick={() => void mend(instance!.id, trouble.fix!)}>{trouble.label}</button>}</div>
      )}
      {/* What it can do as a whole stands over what is in it, which may be long. */}
      {!!card.actions?.length && (
        <div className="row gap wrap" data-testid="card-actions">{card.actions.map((a) => <ActButton key={a.id} plugin={plugin.id} card={card} item={null} action={a} lost={lost} testId={`card-${a.id}`} />)}</div>
      )}
      <Body plugin={plugin} card={card} where="panel" now={new Date()} lost={lost} />
      <footer className="plugin-open-foot muted small">
        <span><Icon name="clock" size={13} /> {card.at ? `Read ${relTime(card.at)}` : 'Not read yet'}{card.coverage ? `. ${card.coverage}` : ''}</span>
        <button className="link-btn" onClick={() => navigate(instance ? connectionPath(instance.id) : '/plugins')}>Settings</button>
      </footer>
    </article>
  );
}
