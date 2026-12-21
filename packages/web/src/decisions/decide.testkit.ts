/**
 * The tests' way into `decisions()`: `everyone`, which the page always passes (mission/Mission.tsx, required so that no caller
 * of the page leaves it out), is the live sessions unless a test names it.
 */
import { decisions, type Asks, type Decision } from './decide.ts';

export const decide = (a: Omit<Asks, 'everyone'> & Partial<Pick<Asks, 'everyone'>>): Decision[] => decisions({ everyone: a.sessions, ...a });
