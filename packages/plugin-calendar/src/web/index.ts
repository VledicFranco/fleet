// The calendar's page half: how its one card is drawn. The page names it in its registry.
import type { Faces } from '@fleet/plugin-kit/web';
import { Day } from './Day.tsx';
import './day.css';

export const faces: Faces = { day: Day };
