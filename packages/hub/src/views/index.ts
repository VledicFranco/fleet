// A session's browser as the owner's page watches it and takes it over (W-2, ADR-040): the hub's relay between the pages
// (`/ws`) and the computers. It tells a computer who watches, passes its pictures on as they are and only the latest of
// them, gives what a page wrote (an address, a title) to the pages alone, and passes the owner's hand on only while they
// hold that browser. Who may hold, read and join one is in `rules/views.ts`; the routes are `api/views.ts`.
export { ViewRelay, VIEW_BEHIND_BYTES, type ViewHub } from './relay.ts';
