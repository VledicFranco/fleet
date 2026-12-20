// Every plugin that draws a card its own way, by its id (ADR-017 §4). A plugin without a page half is not here: the
// common blocks draw it. Adding one is one line, and its stylesheet comes with it.
import type { Faces } from '@fleet/plugin-kit/web';
import { faces as calendar } from '@fleet/plugin-calendar/web';

export const FACES: Readonly<Record<string, Faces>> = { calendar };
