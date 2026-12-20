# Spike S-16: how faithfully a recorded replica can stand for a real site

Evidence, not a spec (issue #308; it unblocks W-5 and informs W-3, W-4 and W-6). Measured on 2026-12-20 on the
development machine: Windows 11, Node 26.15, Playwright 1.66.0 and its headless Chromium. The scripts are kept in
[`site-replica/`](site-replica/run.mjs); the blocks below are lines of their output. Other heavy builds ran at the same
time (7 GB of 64 GB free): compare times only inside one run. One run ended with the browser's page crashing; the next two were clean.

## Answer
A recording replayed by Playwright alone is not good enough: it loses what a write changed, waits for ever on a job, and
says yes to a filing with no login. With a small layer that counts the writes and refuses a page or a write that was not
recorded, the same recording passed 10 of 10 whole replays, and a public site passed too; one hole is left, a changed
query value (below). Such a replica proves that a workflow still does **the one task that was recorded**, with the
recorded (faked) inputs, not what the site would do with others, and one guided live pass is needed to make it.

## How it was measured
```
node docs/spikes/site-replica/run.mjs <folder>            # the spike's own site, no network, about 2 min
node docs/spikes/site-replica/public.mjs <folder> record  # one recorded visit to the public site, then no network
```
- **The spike's own site** (`site.mjs`): a login with a CSRF token that changes, a session cookie, a one-time code, a
  list that grows after a POST, a filing that takes 0.9 s and is polled, a timestamp, a 15-minute session that the page
  enforces itself, a nonce (a value the page makes up for each POST) and a heartbeat request every 0.4 s.
- **The task** (`passes.mjs`): log in, give the code, add an invoice, file. Written twice: through the page, and over
  the network API. Both take the site's address as an argument, so they ran unchanged on the site and on the replica.
- **Alone** is `routeFromHAR` with `notFound: 'abort'`. **The layer** is `replica.mjs` (126 lines, the scrub included), a
  local HTTP server over the same HAR file. The real site was stopped before every replay.

## What breaks
| What | Real site | Recording alone | With the layer |
|---|---|---|---|
| State: the list after the POST | 3 rows | **2 rows** | 3 rows |
| Repeated request: polling the filing | pending, then done | **pending for ever** | done |
| The session cookie, set on a redirect | set | **missing** | set |
| The page's nonce in a POST | accepted | **aborted** | learned in the first replay, then strict |
| The CSRF token in a form | new each time | works | works |
| The list, asked with no login | 401 | **200** | 501, refused |
| A filing with no login and a made-up token | 401 | **202** | 501, refused |
| A wrong password | 401 and a message | aborted, no message | 501, refused, no message |
| Another amount (999 for 120) | total 1349 | aborted | refused; if echoed back, **passes with total 470** |
| A read with another query value (`month=2026-11`, recorded `2026-10`) | November | aborted | **200 with October**, not listed |
| The whole task a second time | 4 rows | not measured | refused: not recorded at this point |

```
== 2. the recording replayed by Playwright alone (routeFromHAR), the site off
  FAIL session cookie      4 ms  no sid cookie in the browser; the page shows /invoices, 2 rows, status ""
  FAIL add              4072 ms  waited 4 s; the page shows /invoices, 2 rows, status ""
  the same with the page's nonce pinned to the recorded one, to see what lies behind that failure:
  FAIL list after       4008 ms  waited 4 s; the page shows /invoices, 2 rows, status "Added"
  FAIL file             4045 ms  waited 4 s; the page shows /invoices, 2 rows, status "Filing"
== 3. the same recording behind the thin stateful layer, the site off
  learned in this first replay: /api/invoices nonce; refused 0; answered from an earlier state: 0
  ten more replays, strict: 10/10 whole passes ok, refused 0, answered from an earlier state 0 (nothing)
  over the network API: {"requests":13,"rows":3,"total":470,"receipt":"R-#######"}
```
- **Why** (read in Playwright 1.66.0, `harBackend.ts`, `_harFindResponse`): for each request it looks for the same URL
  and method and, for a POST, the same body byte for byte; among several it takes the one with most equal headers, else
  the first. It remembers nothing between requests, and it follows a redirect inside the file, so that hop's cookie is
  lost. The docs say the same of matching ([mock APIs](https://playwright.dev/docs/mock), read 2026-12-20).
- **The CSRF token is not the problem** it looks like: the page receives the recorded token and sends it back.
- **The dangerous rows are the ones that answer 200 and 202.** A workflow that forgot to log in would pass, and behind the
  layer so would one that asks for the wrong month: `fits` (`replica.mjs:59`) compares only the names in a query (a
  throwaway probe, not in `run.mjs`). In a write the layer refuses a changed input unless told otherwise.
- **The echo row is the limit of any recording:** 8/8 steps and a wrong total. What a site computes is not in it.

**Time.** A day later the page itself ended the replay, its session expired (at the last step in 16 of 17 runs); the
browser's clock set to the recording (`page.clock.install`) fixed it. Recorded waits, kept or dropped, broke nothing.
```
  a day later: 7/8 ok; fails: file
  the clock set to the recording: 8/8 ok; fails: none
  recorded waits dropped: 1714 ms (the real site: 1779 ms)
  recorded waits kept: 1757 ms (the real site: 1779 ms)
```
**Order** (read in the code). Between two writes, reads may come in any order; writes must come in the recorded order. A read
recorded only before the last write gets that older answer, and the layer lists it as a guess. One never recorded before
that point is refused; that happened to the heartbeat in some runs, and the page did not mind.

**Traps found by repeating the runs,** for whoever builds W-5:
- A HAR dates requests to the millisecond, so the page after a redirect can seem to start before the redirect ended and
  land in the state before it. Two milliseconds of slack fixed it.
- The first scrub replaced text in the whole file. A date inside an answer equalled a request's own date, the order broke,
  and 2 of 7 runs lost a step. It now touches only what was sent and received; 8 of 8 runs since are clean.
- A HAR keeps no body for an answer the page never read: 5 of 20 here (the `201` of the POST and the heartbeats), and 29
  fonts and images of 163 requests on the public site.

## The same on a public site
[the-internet](https://the-internet.herokuapp.com/login), made for test automation: one recorded visit, with the demo
login its page prints and nothing else typed. 163 requests, 47 to a statistics host. The layer does not stop the page from
calling such a host, so every replay ran in a browser that resolves no name but the replica's.

| Step | Real site | Recording alone | With the layer |
|---|---|---|---|
| Log in, with the cookie and the message | «You logged into a secure area!» | same | same |
| Open it again | no message | **the login message again** | same |
| A list that changes at each load | different each time | **the same twice** | same |
| Log out | «You logged out of the secure area!» | same | same |
| Open it logged out | sent to the login | **the secure page** | same |

The layer's first version checked cookie **values** and failed here: the site sent a different session cookie in each of
the 27 answers that set one, and 16 requests were refused. Checking cookie **names** passed both sites; nothing else was
changed for this one. Logging out is a GET here, which the layer does not count as a write: it came out right because the
replay asked for the pages in the recorded order.

## Can a test against a replica reach the real site?
Yes, if it is built on `context.route`: a redirect answered there is followed by the browser without asking again.
```
  every request answered by context.route, one of them with a redirect: the live site got ["GET /login"]
  plain browser: a link to another host reached it 1 times
  browser that resolves only the replica: a link to another host reached it 0 times
```
Playwright documents it ([network](https://playwright.dev/docs/network), read 2026-12-20), and `@playwright/mcp` 0.0.88
says of its own `--allowed-origins` that it is not a security boundary and does not affect redirects (`--help`). The
last line is Chromium started with `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`. A local server also
serves workflows that use the network API and have no browser.

## Secrets and personal data
Counts of each value in every spelling (as it is, in a URL, in JSON, in base64). «client» is a name in the list that
nobody named as private.
```
  HAR, full                       password 2  code 2  cookie 36  name 1  taxId 1  client 2
  HAR, minimal                    password 2  code 2  cookie 18  name 1  taxId 1  client 2
  trace (text)                    password 6  code 6  cookie 33  name 8  taxId 8  client 16
  trace: 18 screenshots, which no text search reads
  scrubbed: named values          password 0  code 0  cookie 0  name 0  taxId 0  client 2
    replayed with the fake inputs: by the page 8/8; over the network API: ok
  scrubbed: and all JSON texts    password 0  code 0  cookie 0  name 0  taxId 0  client 0
    replayed with the fake inputs: by the page 8/8; over the network API: the filing never finished; its state is "xcim"
  scrubbed: and the telling ones  password 0  code 0  cookie 0  name 0  taxId 0  client 0
    replayed with the fake inputs: by the page 8/8; over the network API: ok
```
- Playwright's `minimal` mode protects nothing: it drops the cookie lists, not the headers, the bodies or the password.
- The trace is worse than the HAR, and its screenshots show the code and the tax number in clear (two were looked at).
- `scrub` replaces each cookie, token and named private value by a fake of the same form; the test then sends the fakes.
  Not everything has to be named: faking each JSON text with a capital, a digit or a space («telling») removed the client
  and left words such as `done`, which a script acts on.
- **What it does not catch:** private text that is only in HTML and that nobody named, text inside images or PDFs, and
  amounts (numbers are left, so that totals still add up).

## How a change in the original is seen
`structure.mjs` (45 lines) reduces each page to its controls (role, accessible name, landmark) and form fields, and the
traffic to endpoints with the shape of what they take and give. Two of those are compared as sets. Data is left out.

| The site changed | Workflow by the page | Workflow by the network API | Whole pass sees | Read-only walk sees |
|---|---|---|---|---|
| nothing, recorded again | works | works | 0 differences | 0 |
| a field renamed (same label) | works | breaks: 422 | 4 | 2 |
| a button moved | works | works | 1: `main -> banner>navigation` | 1 |
| a new step before filing | breaks at «file» | breaks: 409 | 7, among them `new control dialog "Declaration"` | **0** |

No false alarm on new tokens, dates and receipts. **The read-only walk misses the change that matters most**, and so does
a look just before the click that files: 0 differences there, 4 right after it, with no filing sent yet (a second probe).

## Is a guided live pass needed first?
Yes, one. The replica knows only what was recorded: a wrong password, a second invoice or an empty list it was not shown
is a refusal. A second live pass is not needed to find the values that change: the first replay on the replica found
the nonce by itself, at no risk. Two consequences for W-5:
- **The pass is real.** Recording a filing files it. So the last write is recorded when the owner really does it, or the
  recording stops before it and the replica ends there.
- **The session browser can already record.** `@playwright/mcp` wrote a HAR when its `--config` file asked for one
  (`browser.contextOptions.recordHar`), with a profile folder and isolated (a throwaway probe on the spike's site). The
  file appears only when the browser closes; when the server was ended outright there was none.

## By the page, or over the network API?
Here the API saved 7 of 20 requests and 0.7 s of 1.8 s (0.9 s of both is the filing itself), and broke on a change the
page survived.

| | By the page, in the owner's browser | Over the network API |
|---|---|---|
| Breaks when | a label or a step changes | a field, an endpoint or a step changes |
| Looks like | the owner's browser | another program: sites can compare TLS fingerprints, and «each client type (browser, bot, or application)» has its own ([Cloudflare](https://developers.cloudflare.com/bots/additional-configurations/ja3-ja4-fingerprint/), 2026-05-06) |
| Lockout (opinion) | the refusal is on a screen the owner can open | a retry loop burns attempts unseen |
| Use it when (opinion) | there is a login, money or a filing: the default | the site publishes the API for this |

**Lockout,** the same for both. Failed logins are to be counted on the account, not the address
([OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), read 2026-12-20). The United
States' federal guidance, [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) (2025-08-26), allows at most
100 failures in a row and lets a site set fewer (§3.2.2), and takes a one-time code once (§3.1.4.2).

**Law** (not advice; two United States cases and one of the European Union):
- [Amazon v. Perplexity](https://www.courthousenews.com/wp-content/uploads/2026/08/amazon-v-perplexity-ninth-circuit-opinion.pdf)
  (9th Cir., No. 26-1444, 2026-08-04): with an agent in the user's own browser, «it is the user who "accesses"» the site
  (p. 15). It rules on a preliminary injunction only, limits this to its facts, leaves tort claims open (p. 17), and keeps
  the site's right to set private terms (p. 21, note 5). Fleet's case looks close (an opinion).
- [Facebook v. Power Ventures](https://www.eff.org/files/2016/12/14/facebook_v._power_ventures_-_amended_decision.pdf)
  (9th Cir., No. 13-17102, amended 2016-12-09): breaking the terms of use alone is not computer fraud, but once the site
  has expressly said no, going around it is not excused (pp. 15–16), and the user's permission is not enough (p. 18).
- C-30/14 Ryanair v PR Aviation, European Union: a site's contract may limit the use of its data even where no database
  right protects it ([a law firm's report](https://www.pinsentmasons.com/out-law/news/website-operators-can-prohibit-screen-scraping-of-unprotected-data-via-terms-and-conditions-says-eu-court-in-ryanair-case), 2015-01-15; the judgment itself was not read).
- So the likelier risk is the contract, and its price a closed account (an opinion). It is the same either way; that an
  undocumented API is likelier to be outside the terms than the page is also an opinion.

## What to build first, at today's size
Two folders in the node, because the browser and its profiles live there (`packages/node/src/daemon/browser.ts`) and
nothing else would use them yet; a package is earned by a second consumer ([`architecture.md`](../standards/architecture.md)).
1. **W-3: a `workflows` folder under `packages/node/src/`.** First its port: a workflow is `run(site, inputs) → outputs`,
   and `site` gives an address and an open page. One adapter now, the session's browser profile; the replica is the
   second. The node declares only `@playwright/mcp` today, so it needs the Playwright library as a dependency of its own.
   What the hub keeps about a workflow goes through `db.state` (ADR-016).
   **Wrong if:** a workflow must be edited to run against a replica.
2. **W-5: a `replicas` folder beside it, behind that same port:** record (`playwrightServer` in
   `packages/node/src/daemon/launch.ts` gains the config file), scrub, serve. Start from `replica.mjs`: a local server, a
   count of writes, a refusal for what was not recorded, the clock set back, and a browser that resolves nothing else.
   First close its hole: compare query values too, as it does the fields of a write. A guessed answer is not a pass.
   **Wrong if:** a workflow passes on a replica with an input that was not recorded, or a real site's log shows one
   request during a replica test.
3. **In the same step, the scrub.** A HAR and no trace; fakes made with a random salt that is thrown away; the raw file
   deleted once the scrubbed one has passed a replay; the search above run as the check.
   **Wrong if:** that search finds one known secret in a recording that was kept.
4. **W-4, in the `workflows` folder, from `structure.mjs`: compare the page after every step of every run,** and stop when
   it differs; it costs no extra visit. The scheduled read-only walk comes second, because it missed the new step.
   **Wrong if:** a workflow goes on from a page whose structure was not the recorded one.
5. **By the page by default;** the network API only where the site publishes one for this.
   **Wrong if:** most of the first ten repairs are for a label that changed while the endpoint stayed the same.
6. **One attempt.** A refused password or code, a block or a captcha ends the run with a card; no retry, no disguise.
   **Wrong if:** the log shows two failed logins in one run.
7. **W-6: test batching on a small site written by hand,** as fake-claude stands for Claude Code and `site.mjs` does here.
   A replica refuses the third act if two were recorded, and cannot say what an expired code looks like.
   **Wrong if:** one recorded pass can test a batch of any size.

## Not checked
- WebSockets, service workers, frames and logins on another host, captchas, downloads, client certificates, several
  tabs, pages that insist on HTTPS or their own host name. The layer serves one origin, over HTTP.
- GraphQL and other sites that read with a POST: the layer would count each as a write and demand the recorded order.
- Whether any real site locks or flags an automated browser, by the page or over the API.
- The recording alone replayed a day later or twice; Firefox and WebKit; the comparison on a real site that changed.
- The law where the owner and each site are, and any site's own terms: read them before the first workflow on it.
