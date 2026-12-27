# Implementation progress

Branch `platform-integrations`, 28 December 2026.

| Phase | State | Where |
|---|---|---|
| 0. Baseline | Done | [Baseline](scrapling-integration-baseline.md) |
| 1. Compliance review | Done. Three sites could not be confirmed because they refused our requests | [Matrix](source-compliance-matrix.md) |
| 2. Scraping service | Already live. Added: names that resolve to private addresses are refused, at once and without a retry | `scraper-service/` |
| 3. Progressive search | Already live. Company boards start loading descriptions as soon as each board answers | [Performance report](scrapling-performance-report.md) |
| 4. Caching and shared requests | Already live | `server/src/services/sharedCache.ts` |
| 5. Honest source statuses | Done. New: Terms restricted, Robots disallowed, Needs authorization, with a "Policy details" link | Job sources page |
| 6. Paid search APIs retired | Already done; covered by tests | `server/tests/adapters.test.ts` |
| 7. Security, tests, reports | Done. Import and link checks now refuse restricted sites too, including through redirects | `server/tests/`, `scraper-service/tests/` |

## Deliberately different from the plan

- The deployed variable names `SCRAPLING_SERVICE_*` stay. Renaming them to `SCRAPER_*` would break the running deployment for no gain.
- No Docker Compose file: Docker is not installed on the development machine, so it could not be tested. The service's `Dockerfile` is used by Render.
- No browser-based fetching. The two permitted sites work without it.

## Open

- [ ] Ask HiringCafe, Startup.jobs, Glassdoor and Internshala for permission or partner access, if wanted
- [ ] Confirm with We Work Remotely that storing feed items is fine
- [ ] Check the board list every few months; the service log names boards that stop answering
