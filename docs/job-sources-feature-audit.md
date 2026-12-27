# Job sources: connection testing audit

Written on 28 December 2026, before any code was changed for this feature.

## What already works

- `POST /api/sources/:key/test` makes a real request for `api`, `feed` and `scrape` sources, with a broad "Software Engineer Intern" query. `POST /api/sources/test` does the same for all of them, three at a time. Both need a signed-in user.
- Hasjob and Python.org are in `ADAPTERS` and go through the internal Python service (`server/src/integrations/sources/scrapling.ts` → `scraper-service/`). Normal and scheduled searches use the same adapters and the same `upsertJobs` pipeline.
- `Searchable` needs at least one listing from a real request. Zero listings is `No results`. Refusals, rate limits, timeouts and changed page layouts each have their own status.
- The Python service has a fixed allowlist, a required token, robots.txt checks, one request a second, a one-hour cache and a five-minute pause after a failure.
- Link-only sites have no search function, so nothing can query them.

## Why some rows look the way they do

| Row | Reason |
|---|---|
| Hasjob, Python.org: `Needs configuration` | `SCRAPLING_SERVICE_URL` and `SCRAPLING_SERVICE_TOKEN` are not set for that server |
| Any source: `Not tested` | Health is stored per database, so a new database has none |
| Internshala, LinkedIn and the other link-only sites: no test button | They are deliberately never contacted, but the page offered no way to see that decision as a result |

## Gaps

1. A test result does not say whether a cached answer was reused, whether the list was incomplete, or when it was checked. The Python service sends all three; the Node adapter drops them.
2. Samples have no location, and failures have no error code.
3. The number of internships is shown right after a test, but not stored.
4. Link-only sites have no visible action.
5. "Refresh sources" does not say how many sources were empty, failed, or were not tested.
6. A successful empty answer only says "0 listings".
7. Listings without a title, company or valid link are counted by a test, although a search would drop them.
8. After an HTTP 429 from an API, repeated clicks contact the provider again.
9. "Answer reused until" is counted from the last check, even if that check itself reused an old answer.
10. The Python service does not check that an apply link is an HTTP(S) address.
11. The page has no component tests.
12. The policy records for Glassdoor and HiringCafe are out of date: both terms pages can be read now.

## Minimal plan

- **Server:** extend `testSource`, `testAllSources` and the `JobSource` record. No new routes.
- **Policy check:** the existing test route returns the decision, the policy page and what permission is needed. It sends no request.
- **Python service:** validate the apply link and source id. The allowlist stays as it is, because no other site's rules allow reading it.
- **Page:** add the missing details and a "Check access status" button to `Sources.tsx`, keeping its layout.
- **Tests:** server, Python and new component tests, all with fake answers.

## Not changed

Dashboard, CV, preferences, sign-in, saved jobs, applications, notifications, reports and matching.
