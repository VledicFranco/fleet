// @fleet/plugin-github: what waits for the owner on GitHub (ADR-017). This door is its manifest, data only; the hub runs
// ./hub.
import type { Manifest } from '@fleet/plugin-kit';

export const manifest: Manifest = {
  api: 1, id: 'github', title: 'GitHub', icon: 'git', kind: 'code', multiple: true,
  summary: 'What waits for you there: reviews, your pull requests, issues',
  hosts: ['api.github.com'], links: ['github.com'],
  fields: [{
    name: 'token', label: 'Access token', kind: 'secret', required: true,
    help: 'A fine-grained personal access token that can only read. The link sets its permissions to read-only: Pull requests, Issues and Commit '
      + 'statuses (Metadata comes by itself). You choose whose repositories, and for how long. It covers one owner, you or one organization, so add a '
      + 'connection for each. A classic token would cover them all, but one that reads private repositories can also change them.',
    link: {
      label: 'Make one on GitHub',
      href: 'https://github.com/settings/personal-access-tokens/new?name=Fleet&pull_requests=read&issues=read&statuses=read',
    },
  }],
};
