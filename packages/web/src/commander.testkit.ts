// Who commands, for the page's tests: the page learns it from the stand-in hub (page.testkit) as it does when the owner
// chooses, through `personas.choose`, so the name Fleet's own words say is the one a real page would say.
import type { PersonaChoice, PersonasInfo } from '@fleet/protocol';
import { hub } from './page.testkit.ts';
import { personas } from './data/index.ts';

const choice = (id: string, name: string): PersonaChoice => ({ id, builtIn: true, base: id, look: id, name, identity: `${name} leads.`, style: '- Short.', voice: 'Kore', own: {} });

/** Makes Lysica or Aurora the commander, as the hub answers the owner's choice. */
export async function commands(id: 'lysica' | 'aurora'): Promise<void> {
  const info: PersonasInfo = { chosen: id, inForce: id, problem: null, personas: [choice('lysica', 'Lysica'), choice('aurora', 'Aurora')] };
  hub.set('/api/lysica/personas/choose', () => info);
  await personas.choose(id);
}
