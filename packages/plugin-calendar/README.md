# @fleet/plugin-calendar

The owner's day over all their Google accounts: what is next, what clashes between two of them, and when they are free. One
card, one timeline, and two tools for Lysica. A day that could not be read is said, never shown as free.

## Interface
- `.`: `manifest`, data only: the fields of the form with their help.
- `./hub` (`@fleet/plugin-calendar/hub`): the plugin. One connection per Google account, read every five minutes, from twelve
  hours back (or the start of today) to the end of the fourteenth day ahead.
  - The card `day`: what waits (clashes, and calendars Google asks about), the rest of today, the first of each next day.
  - `agenda` `{ days: 1..14 }`: the meetings, with their titles apart from the facts.
  - `free_slots` `{ minutes, days, from?, to? }`: the free time over every account, in the owner's zone, with `complete` and
    the connections that are not known, by id and reason. Asked only from an hour after the owner's day, it looks until
    midnight; only until one before it, from midnight on.
  - The buttons: «It's fine» for a clash, Google's own choices for a calendar it holds back, «Ask again».
- `./web` (`@fleet/plugin-calendar/web`): the day as a timeline: on the canvas from an hour ago for six hours, or, when
  nothing is in them, what comes next; opened the whole day and its lines with their buttons, each link with the host it
  goes to. The canvas has two «Join» buttons: what the owner said yes to comes first. Times are in the browser's own zone.

To connect an account, either:
- **Log in with Google.** The form's link opens Google's page that makes an app only that account can use: «Web application»,
  with the redirect address Fleet shows beside the login button. Copy its client ID and client secret, save, log in. Each
  account has its own app.
- **A secret address**, where the account's administrator does not allow the login: Google Calendar, the calendar's settings,
  «Integrate calendar», «Secret address in iCal format». One calendar; Google does not say how soon a change shows there.

## Boundary
- It only reads. The login asks for two permissions, `calendar.calendarlist.readonly` and `calendar.events.readonly`, and is
  refused if Google did not give both. It calls two of Google's tools, `list_calendars` and `list_events`.
- **What the credentials could do beyond what this reads.** Whoever held the refresh token and the client secret could read
  every event of every calendar the account sees, past and future, with descriptions, attachments' links and the guests'
  addresses. It could not change or answer anything. The secret address is a password to one calendar: whoever has it reads
  all of it, with no login and no trace, until it is reset in Google Calendar. All of these are in the vault, closed to
  agents; a wrong address is never repeated in a message.
- Of an event it keeps the title, the times, the place, the video call and the link to it. Descriptions, guests and their
  addresses are read and dropped.
- The video call is only the one in Google's own field, never a link found in a text somebody wrote.
- Removing the connection asks Google to end the login; if that fails the hub's log says so, and the owner can end it in their
  Google account, under «Third-party connections». The secret address can only be reset by the owner.

## Ports
`@fleet/plugin-kit`'s context only: `fetch` to `oauth2.googleapis.com`, `calendarmcp.googleapis.com` and
`calendar.google.com`; the secrets `clientSecret`, `refreshToken`, `address`; and three collections of state: `access` (the
short-lived token), `approvals` (what Google asked, with the pages it gave before, and what the owner said) and `fine` (the
clashes that are fine, for a month, or a year when both repeat). `node-ical` reads the feed of a secret address; React draws the face.

## Domain
- A **whole day** is a date and never moves with a zone. Everything else is an instant; which day it is on is the owner's
  zone's to say, also when it runs over midnight and on the days the clocks move.
- **Copies** of one meeting in several accounts are one: by Google's id, by its video call, or by title and times when their
  calls are not two. What it shows comes from the copies the owner has answered: an invitation anyone can send may look like
  a copy, and must not put its link on a real meeting.
- A **clash** is two different meetings at one time, unless both are in one same account only: its own calendar shows those.
  Invitations not answered count; declined ones are left out; whole days, «out of office» and what is marked free never
  clash. Two series that clash are one line, at the next time they do, and «It's fine» settles every day on which they overlap like
  that: as far apart, and each as long. A longer day, another time of day, or a clock change in the zone of only one of them
  is asked about again; the same hour on another weekday is not. Where one of the two happens once, it is for those times only. It holds whichever accounts have copies of them. At most a hundred times are
  looked for.
- **Free time** is inside the earliest start and the latest end set over the accounts. A whole day marked busy takes the day.
- **Not known** is an account that needs a login or failed, or a calendar that waits for the owner's answer to Google, was
  refused, blocked or not given, was read only once or holds an event that could not be placed. Its days are never called
  free. Of an account the hub holds back because of its settings (health `setup`) this plugin gets only the name: it stands
  among the accounts as one not known, the hub says so under the card, and the tools call nothing complete.
- Google may **ask first** (a calendar shared from outside, an administrator's rule). The question goes to the owner in
  Google's words, with Google's choices; the answer goes back with the very same call. «Once» reads it once, and only that
  page of it: asked again at the next page, the pages already read are kept. It is asked again after a day. A calendar the owner closed stays closed, also after a new login.
- While Google asks about a calendar or fails to give it, what was known of it stays on the card and the calendar counts as
  not known: one invitation from outside can make Google ask, and it must not empty the day.
- Of calendars others share with the owner only the whole days are used, and they are read once an hour: a day's calls are
  limited.

## Inside
`src/`: `zone.ts` (days and clock times), `day.ts` (the face's shape, its guard, what stands side by side); both halves use
them. `src/hub/`: `google-login.ts` (the login, tokens and refusals), `mcp.ts` (one call to Google's calendar server),
`google.ts` (an account's calendars), `ical.ts` (a secret address), `model.ts` (what is kept), `together.ts` (copies,
clashes, free time; pure), `cards.ts` (pure), `tools.ts`, `index.ts` (the plugin). `src/web/`: `Day.tsx`, `day.css`.

The feed is tidied before `node-ical` sees it: that library writes what it cannot read to the console, and it would be other
people's text.

## Verification
`npm test` here: the kit's suite for both ways of reading, and the rules above, with summer time and midnight in two zones.
The canvas and the end-to-end suite use the stand-in in `packages/fake-providers/src/google.ts`. Of the real Google only
the way in was asked, with no account, on 2026-12-24: which headers a call needs. No real calendar was read yet.

## Observability
One line a read in the hub's log, counts only: calendars, how many read whole, events. A failure is logged by its name and a
code: `http-503`, or the calendar server's own number (`rpc-32602`).

## Documentation
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md). Google's own:
[the Calendar MCP server](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server),
[OAuth for web servers](https://developers.google.com/identity/protocols/oauth2/web-server),
[the secret address](https://support.google.com/calendar/answer/37648).
