// The live map of the fleet (docs/vision.md «See»): Lysica at the centre, computers beside her, every session a node,
// edges that move while work flows. layout.ts (where everything stands, pure) ← FleetMap.tsx (React Flow).
export { FleetMap, type FleetMapProps } from './FleetMap.tsx';
export { fleetGraph, sessionFlow, type FleetGraph, type Flow } from './layout.ts';
