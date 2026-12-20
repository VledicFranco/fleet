// Every plugin this release has (ADR-017 §4): a new one is its package and one line here, and one in the page's registry
// when it draws its own card. G-PLUGIN refuses a plugin that is not here.
import type { AnyPlugin } from '@fleet/plugin-kit';
import board from '@fleet/plugin-board/hub';
import calendar from '@fleet/plugin-calendar/hub';
import github from '@fleet/plugin-github/hub';
import slack from '@fleet/plugin-slack/hub';
import whatsapp from '@fleet/plugin-whatsapp/hub';

export const PLUGINS: readonly AnyPlugin[] = [calendar, slack, whatsapp, github, board];
