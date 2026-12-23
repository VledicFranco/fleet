// @fleet/plugin-calendar: the owner's day over all their Google accounts, with clashes and free time (ADR-017). This door
// is its manifest, data only; the hub runs ./hub and the page draws ./web.
import type { Manifest } from '@fleet/plugin-kit';

const google = { field: 'how', is: 'google' } as const;

export const manifest: Manifest = {
  api: 1, id: 'calendar', title: 'Calendar', icon: 'calendar', kind: 'calendar', multiple: true,
  summary: 'Your day over every Google account, what clashes, and when you are free',
  hosts: ['oauth2.googleapis.com', 'calendarmcp.googleapis.com', 'calendar.google.com'],
  // A meeting's video call can be on any host: nobody can list them.
  links: ['*'],
  fields: [
    {
      name: 'how', label: 'How to read it', kind: 'choice', required: true, initial: 'google',
      options: [
        { value: 'google', label: 'Log in with Google (every calendar of the account)' },
        { value: 'ical', label: 'A secret address (one calendar, no login)' },
      ],
      help: 'Logging in is the better one. Use the secret address when the account\'s administrator does not allow the login.',
    },
    {
      name: 'clientId', label: 'Client ID', kind: 'text', required: true, when: google, placeholder: '….apps.googleusercontent.com',
      help: 'Open the link with the account you want to read: Google makes a small app that only that account can use. Choose «Web application», leave «Use '
        + 'this client for an AI-powered agent» ticked, and add the redirect address that Fleet shows beside the login button. Then copy the client ID here. '
        + 'Each Google account needs its own.',
      link: {
        label: 'Make the client at Google',
        href: 'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true',
      },
    },
    {
      name: 'clientSecret', label: 'Client secret', kind: 'secret', required: true, when: google,
      help: 'Google shows it once, in the same window as the client ID. It stays in Fleet\'s vault.',
    },
    {
      name: 'address', label: 'Secret address in iCal format', kind: 'secret', required: true, when: { field: 'how', is: 'ical' },
      help: 'On a computer: Google Calendar, Settings, the calendar\'s name, «Integrate calendar», «Secret address in iCal format». Whoever has it can read '
        + 'that calendar, so it stays in the vault. «Reset» there makes a new one and ends this one.',
      link: { label: 'Google Calendar\'s settings', href: 'https://calendar.google.com/calendar/r/settings' },
    },
    {
      name: 'dayFrom', label: 'Free time from (hour)', kind: 'number', initial: 9,
      help: 'Free time is only looked for between these two hours. With several accounts, the earliest start and the latest end count.',
    },
    { name: 'dayTo', label: 'Free time until (hour)', kind: 'number', initial: 18 },
  ],
};
