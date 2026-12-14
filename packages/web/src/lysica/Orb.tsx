// Lysica's launcher on every other page: her portrait in a ring that shows what she is doing (calm teal when ready,
// violet pulse while she works, amber when she needs the owner), and a dot when she answered since the owner last
// looked. One click opens her page. `DriveWarning` sits in the top bar of every page while "Lysica drives every worker"
// is on, with one-click off, so the switch is never on out of sight (re-read whenever the switch's audit event arrives).
import { useEffect, useState } from 'react';
import { errorText, lysicaApi, ui, type LysicaManifest } from '../data/index.ts';
import { Icon, navigate, useFleet } from '../kit/index.ts';
import { Portrait } from './Avatar.tsx';
import { DRIVE_ALL_TITLE, herStatus, markSeen, seenReply } from './her.ts';
import { useLysica } from './useLysica.ts';

export function LysicaOrb() {
  const fleet = useFleet();
  const [manifest, setManifest] = useState<LysicaManifest | null>(null);
  useEffect(() => { void lysicaApi.manifest().then(setManifest); }, []);
  const { s, status } = useLysica();
  const st = herStatus(s, { keeper: status?.keeper ?? null, hour: new Date().getHours() });
  const lastReply = s ? fleet.events.filter((e) => e.sessionId === s.id && e.kind === 'hook.Stop').at(-1)?.id ?? 0 : 0;
  const seen = seenReply();
  const tone = st.tone === 'ok' || st.tone === 'warn' || st.tone === 'rest' ? st.tone : 'busy';
  const open = () => { markSeen(lastReply); navigate('/lysica'); };
  return (
    <button className={`lys-orb tone-${tone}`} onClick={open} title={`Lysica: ${st.text}`} aria-label={`Lysica: ${st.text}`} data-testid="lys-orb">
      <Portrait manifest={manifest} size={52} mood={tone === 'busy' ? 'thinking' : 'happy'} />
      {lastReply > seen && <i className="lys-orb-dot" data-testid="lys-orb-unread" />}
    </button>
  );
}

/** In the top bar while the drive switch is on: what it means, and one click to turn it off. */
export function DriveWarning() {
  const fleet = useFleet();
  const [driveAll, setDriveAll] = useState(false);
  const lastDrive = fleet.events.filter((e) => e.kind === 'audit.lysica.drive').at(-1)?.id ?? 0;
  useEffect(() => { void lysicaApi.status().then((st) => setDriveAll(st.driveAll), () => {}); }, [lastDrive]);
  if (!driveAll) return null;
  const off = async () => {
    try { setDriveAll((await lysicaApi.setDrive(false)).driveAll); } catch (e) { ui.toast('err', errorText(e)); }
  };
  return (
    <span className="lys-drive-warning" role="status" title={DRIVE_ALL_TITLE} data-testid="lys-drive-warning">
      <Icon name="shield" /> Lysica drives every worker
      <button onClick={() => void off()} data-testid="lys-drive-off">Turn off</button>
    </span>
  );
}
