// The page's few fixed controls at the top: the mark (back to the canvas), every panel as an icon with its name under
// the pointer (on a phone behind one menu, with the names and without the keyboard's keys), and «New session». Beside them, only when they are true, the
// notes: a newer Fleet to load, and Lysica's drive over every worker. They are never out of reach: a panel that covers
// this bar shows them in its own, and with them that the hub is out of reach, which the status line under it says.
import { useRef, type ReactNode } from 'react';
import { named, PAGE_BUILD, reloadIntoHub, staleBuild, ui } from '../data/index.ts';
import { closePanel, Icon, lens, Logo, PageLink, timeOfDay, useFleet, useLost, useMedia, type IconName, type Route } from '../kit/index.ts';
import { DriveWarning } from '../lysica/index.ts';

type Page = Exclude<Route['name'], 'fleet' | 'session' | 'workstream' | 'card'>;
const PAGES: ReadonlyArray<{ name: Page; icon: IconName; label: string; key: string }> = [
  { name: 'lysica', icon: 'moon', label: 'Lysica', key: 'Y' },
  { name: 'list', icon: 'list', label: 'Everything', key: 'E' },
  { name: 'plugins', icon: 'plug', label: 'Plugins', key: 'P' },
  { name: 'accounts', icon: 'user', label: 'Claude accounts', key: 'C' },
  { name: 'computers', icon: 'computer', label: 'Computers', key: 'M' },
  { name: 'vault', icon: 'key', label: 'Vault', key: 'V' },
  { name: 'audit', icon: 'shield', label: 'Audit log', key: 'L' },
];
export const pageOfKey = (key: string): Page | undefined => PAGES.find((p) => p.key.toLowerCase() === key)?.name;
export const pageKeys = (): Array<[string, string]> => PAGES.map((p) => [p.key, named(p.label)]);

/** What the owner should not have to look for, with the one thing to do about it. `newsWaits`: what waits for an answer needs the room, and news holds nothing up (UX.md rule 2). */
export const Notes = ({ newsWaits = false }: { newsWaits?: boolean }) => <><DriveWarning />{!newsWaits && <NewRelease />}</>;

/** What a panel shows while the hub is out of reach is old: since when. */
export function LostNote() {
  const lost = useLost();
  if (!lost) return null;
  return (
    <span className="hud-note hud-warn hud-note-lost" role="status" data-testid="panel-lost" title="The hub is out of reach: this is how it was. The page reconnects by itself.">
      <Icon name="clock" size={15} /> <span className="hud-note-text">Hub out of reach since</span> {timeOfDay(lost)}
    </span>
  );
}

/** A click on a link to the canvas closes the panel; with a modifier key it stays the browser's (a new tab). */
const toCanvas = (e: React.MouseEvent) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); closePanel(); } };

export function TopBar({ route, notes }: { route: Route; notes: ReactNode }) {
  const small = useMedia('(max-width: 700px)');
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => { if (menu.current) menu.current.open = false; };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' || !menu.current?.open) return;
    e.preventDefault();
    close();
    menu.current.querySelector('summary')?.focus();
  };
  const links = PAGES.map((p) => (
    <PageLink key={p.name} to={route.name === p.name ? '/' : `/${p.name}`} className="icon-btn" aria-current={route.name === p.name ? 'page' : undefined} aria-label={named(p.label)} title={`${named(p.label)} (${p.key})`} onClick={(e) => { close(); if (route.name === p.name) toCanvas(e); }} data-testid={`nav-${p.name}`}>
      <Icon name={p.icon} size={18} />{small && <span>{named(p.label)}</span>}
    </PageLink>
  ));
  return (
    <header className="topbar">
      <PageLink className="hud hud-mark" to="/" onClick={toCanvas} aria-label="Fleet: back to the canvas" data-testid="nav-fleet"><Logo size={18} /></PageLink>
      <nav ref={lens} className="hud" aria-label="Fleet">
        {small ? (
          <details className="menu" ref={menu} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }} onKeyDown={onKeyDown}>
            <summary className="icon-btn" aria-label="Menu" data-testid="nav-menu"><Icon name="menu" size={19} /></summary>
            {/* As in an account's menu: Safari would take the focus out of it at the press, and it would close with nothing opened. */}
            <div className="menu-items nav-items" onMouseDown={(e) => e.preventDefault()}>{links}</div>
          </details>
        ) : (
          <>{links}<button className="icon-btn" onClick={() => ui.open({ kind: 'shortcuts' })} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)"><Icon name="keyboard" size={18} /></button></>
        )}
        <button className="btn btn-primary btn-new" onClick={() => ui.open({ kind: 'new-session' })} data-testid="new-session" aria-label="New session" title="New session (N)"><Icon name="plus" size={18} /></button>
      </nav>
      {notes && <div className="hud-notes">{notes}</div>}
    </header>
  );
}

/**
 * The hub serves another build of the UI than this page's code (a page left open through a release, or a rebuild and
 * restart of the hub): a pill says so, with Reload. It never reloads on its own, which would lose an open dialog (the
 * prompt boxes keep their text: useDraft).
 */
function NewRelease() {
  const fleet = useFleet();
  if (!staleBuild(PAGE_BUILD, fleet.hub?.web)) return null;
  return (
    <span className="hud-note" role="status" data-testid="new-release" title="Fleet was updated since this page loaded. Reload to use the new version.">
      <Icon name="sparkles" size={15} /> <span className="hud-note-text">Fleet was updated</span>
      <button onClick={() => reloadIntoHub()} data-testid="new-release-reload">Reload</button>
    </span>
  );
}
