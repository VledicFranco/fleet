// @fleet/plugin-slack: who waits for the owner in their Slack workspaces (ADR-017 §4). This door is its manifest, data
// only, with the Slack app the owner creates for it; the hub runs ./hub.
import type { Manifest } from '@fleet/plugin-kit';

/** The app as Slack's «create from a manifest» takes it. User scopes only, and none that writes: its token cannot post. */
const APP = {
  display_information: { name: 'Fleet reader', description: 'Shows me who waits for an answer. It only reads.' },
  oauth_config: {
    scopes: { user: [
      'channels:read', 'groups:read', 'im:read', 'mpim:read',
      'channels:history', 'groups:history', 'im:history', 'mpim:history', 'users:read', 'usergroups:read',
    ] },
  },
  settings: { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
};

export const manifest: Manifest = {
  api: 1, id: 'slack', title: 'Slack', icon: 'M10 3 8 21M16 3l-2 18M4 9h17M3 15h17', kind: 'chat', multiple: true,
  summary: 'Who waits for your answer in a workspace: direct messages, mentions and your threads',
  hosts: ['slack.com'], links: ['*.slack.com'],
  fields: [{
    name: 'token', label: 'User token', kind: 'secret', required: true, placeholder: 'xoxp-…',
    help: 'One connection reads one workspace, through an app of your own that can only read. 1. Open the link, choose the workspace and create the app. '
      + '2. On the app\'s page open «Install App» and install it: some workspaces ask an administrator first. '
      + '3. Copy the «User OAuth Token» it shows, which starts with xoxp-, and paste it here. '
      + 'It reads everything you can read there, so treat it as a password.',
    link: { label: 'Create the app in Slack', href: `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(APP))}` },
  }],
};
