// Where the owner put the zones, kept on the hub for every device (ADR-016): one key a zone and shape of screen, so two
// pages open at once keep what each of them moved. `false`: put back, which another device's older copy must not undo.
import { useCallback, useMemo, useState } from 'react';
import { save, savedIn } from '../data/index.ts';
import type { Origins, Shape } from './layout.ts';

type Places = Record<string, Origins[string] | false>;
/** A phone on its side has no zones of its own to put elsewhere. */
const KEPT = { wide: 'canvas.wide', tall: 'canvas.tall', low: null } as const;

/** A zone's id as the hub's key takes it (letters, digits, `.`, `_`, `-`). */
export const keyOf = (zone: string): string => zone.replace(/[^\w.-]/g, '.');

export function usePlaces(shape: Shape, zones: ReadonlyArray<{ id: string }>): { origins: Origins; arranged: boolean; place(zone: string, at: Origins[string]): void; reset(): void } {
  const [all, setAll] = useState<Record<Shape, Places>>(() => ({ wide: savedIn('canvas.wide'), tall: savedIn('canvas.tall'), low: {} }));
  const mine = all[shape], family = KEPT[shape];
  const put = useCallback((changed: Places) => {
    if (!family) return;
    for (const [k, v] of Object.entries(changed)) save(`${family}.${k}`, v);
    setAll((was) => ({ ...was, [shape]: { ...was[shape], ...changed } }));
  }, [shape, family]);
  const origins = useMemo<Origins>(() => Object.fromEntries(zones.flatMap((z) => { const at = mine[keyOf(z.id)]; return at ? [[z.id, at]] : []; })), [zones, mine]);
  return {
    origins, arranged: Object.values(mine).some(Boolean),
    place: useCallback((zone, at) => put({ [keyOf(zone)]: at }), [put]),
    reset: () => put(Object.fromEntries(Object.keys(mine).map((k) => [k, false]))),
  };
}
