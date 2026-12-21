// Lysica as the rest of the page shows her (ADR-008): her face in the middle of the canvas with what she is doing, and
// the note at the top of the page while «Lysica drives every worker» is on, with one click to turn it off, so that
// switch is never on out of sight (read again whenever its audit event arrives).
import { useEffect, useState } from 'react';
import { errorText, lysicaApi, named, ui, useCommander } from '../data/index.ts';
import { Icon, navigate, useFleet } from '../kit/index.ts';
import { Portrait } from './Avatar.tsx';
import { DRIVE_ALL_TITLE, herStatus, takesOrders } from './her.ts';
import { useLysica, useManifest } from './useLysica.ts';

/** Her face, her name and her state in a few words. One click opens the conversation. */
export function LysicaFace({ size = 132 }: { size?: number }) {
  const manifest = useManifest();
  const fleet = useFleet();
  const { s, status } = useLysica();
  const { name } = useCommander();
  const st = herStatus(s, { keeper: status?.keeper ?? null, hour: new Date().getHours(), cards: fleet.cards });
  return (
    <button className={`lys-face tone-${st.tone}`} onClick={() => navigate('/lysica')} title={`${name}: ${st.text}`} aria-label={`${name}: ${st.text}. Open the conversation`} data-testid="lys-face">
      <Portrait manifest={manifest} size={size} mood={st.tone === 'busy' ? 'thinking' : 'happy'} />
      <b className="lys-face-name" data-testid="lys-face-name">{name}</b>
      {/* While she cannot take an order the dock says why. */}
      {s && takesOrders(s) && <small data-testid="lys-face-status">{st.text}</small>}
    </button>
  );
}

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
    <span className="hud-note hud-warn" role="status" title={named(DRIVE_ALL_TITLE)} data-testid="lys-drive-warning">
      <Icon name="shield" size={15} /> <span className="hud-note-text">{named('Lysica drives every worker')}</span>
      <button onClick={() => void off()} data-testid="lys-drive-off">Stop driving</button>
    </span>
  );
}
