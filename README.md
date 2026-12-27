# Internship Finder

A MERN + TypeScript web app that finds internships across many job sources, ranks every listing against your CV and preferences with an explainable 0–100% match score, and builds professional PDF reports with clickable application links.

**Live app:** <https://internship-finder-ochre-iota.vercel.app> (hosted on Vercel, with MongoDB Atlas).

- Upload a CV (PDF, DOC, DOCX) and the app extracts your skills, education, projects and experience. You can edit everything it finds.
- Set your preferred roles, stipend range and currency, work mode, countries and cities, and more.
- Search all configured sources at once, in the background. A failing source never stops the rest.
- Filter, sort, save, exclude and track applications. Each status is kept with your notes, dates and reminders.
- Generate a PDF report (or a CSV export) of the listings you choose.

> **Honest by design.** The app never makes up listings, salaries or links. Sites that don't allow automated access are never scraped: you get search links that open the site itself, plus a manual import option. See [Job sources](#job-sources).

---

## Contents

- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Job sources](#job-sources)
- [How matching works](#how-matching-works)
- [Features](#features)
- [Project structure](#project-structure)
- [API overview](#api-overview)
- [Testing](#testing)
- [Production deployment](#production-deployment)
- [Security](#security)
- [Known limitations](#known-limitations)

---

## Quick start

**Requirements:** Node.js 22.12 or newer (developed on Node 26; Vitest needs ≥ 22.12, Vite and Mongoose need ≥ 20.19), npm, and about 1 GB of free disk space for the local database.

```powershell
git clone <your-repo-url> internship-finder
cd internship-finder
npm install
npm run install:all
```

Create the server config from the example:

```powershell
Copy-Item server/.env.example server/.env
```

Open `server/.env` and set `JWT_SECRET` to a long random string. You can generate one with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Then start the API and the web app together:

```powershell
npm run dev
```

- Web app: <http://localhost:5173>
- API: <http://localhost:5000/api> (health check at `/api/health`)

The Vite dev server proxies `/api` to the backend, so you only need to open the web app.

### No MongoDB? No problem

If `MONGODB_URI` is empty, the server starts a **built-in local MongoDB** (via `mongodb-memory-server`) on port 27027. Its data is kept in `server/.data/db`, so it survives restarts. The first start downloads a MongoDB binary (a few hundred MB), so it can take a minute. In production you must set `MONGODB_URI`.

### Root scripts

| Command | What it does |
|---|---|
| `npm run install:all` | Installs server and client dependencies |
| `npm run dev` | Runs API (`tsx watch`) and web app (Vite) together |
| `npm run build` | Compiles the server to `server/dist` and builds the client to `client/dist` |
| `npm start` | Starts the compiled server |
| `npm test` | Runs the server and page tests |

Server-only scripts (run inside `server/`):

| Command | What it does |
|---|---|
| `npm run typecheck` | Type-checks the server |
| `npm run test:live` | Checks every searchable source against the real providers (see [Testing](#testing)) |
| `npm run bench:search --prefix server` | Times whole live searches against an in-memory database ([report](docs/scrapling-performance-report.md)) |
| `npm run audit:duplicates` | Read-only report of duplicate or possibly mis-merged jobs in your database (see [Duplicate listings](#duplicate-listings)) |
| `npm run backfill:identities` | Records duplicate-protection keys for older jobs. Dry run by default; add `-- --apply` to write |

---

## Configuration

All settings live in `server/.env`. `server/.env.example` documents each one. Only `JWT_SECRET` is required. Everything else either has a sensible default or turns on an optional feature.

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | – | `development` (default), `production` or `test` |
| `PORT` | – | API port, default `5000` |
| `CLIENT_URL` | – | Web app origin, used for CORS and for links in emails. Comma-separate several origins. Default `http://localhost:5173` |
| `MONGODB_URI` | in production | MongoDB connection string. Leave empty in development to use the built-in database |
| `JWT_SECRET` | **yes** | At least 16 characters. In production the server refuses to start with the example value |
| `JWT_EXPIRES_IN` | – | Session length, default `7d` |
| `FILE_STORAGE_DIR` | – | Folder older versions used for CVs and reports, default `./storage`. New files are stored in MongoDB |
| `MAX_UPLOAD_MB` | – | CV size limit, default `8` (`4` on Vercel) |
| `COMPANY_BOARDS` | – | Company career boards to read, as `greenhouse:token,lever:token,ashby:token`. Empty = the built-in list of companies with open internships |
| `SCRAPLING_SERVICE_URL` | optional | Address of the Python scraping service ([scraper-service/](scraper-service/README.md)). `https` only, except on localhost. Empty = its two sources are skipped |
| `SCRAPLING_SERVICE_TOKEN` | optional | Shared secret for that service, at least 24 characters, the same value on both sides |
| `SCRAPLING_SERVICE_TIMEOUT_MS` | – | How long to wait for it, default `90000` (a sleeping free instance needs about a minute to wake) |
| `SIMPLIFY_REPOS` | – | Simplify GitHub lists to read, as `owner/repo@branch`, comma-separated |
| `AI_API_KEY` / `AI_MODEL` | optional | Anthropic API key. If set, Claude improves CV analysis. Without it, a built-in rule-based analyzer is used |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | optional | Email for password resets and job alerts. If `SMTP_HOST` is empty, reset links are printed to the server console |
| `MATCH_WEIGHTS` | optional | JSON override for match-score weights (see [How matching works](#how-matching-works)) |
| `ENABLE_SCHEDULER` | – | `true` (default) runs users' scheduled searches on a long-running server |
| `CRON_SECRET` | on Vercel | Secret that Vercel Cron sends to `/api/cron/scheduled-searches` to run scheduled searches |

No job source needs a key or a paid plan. The Anthropic key comes from <https://console.anthropic.com/>.

`GET /api/health` reports whether AI analysis and email are configured, and which exchange-rate source is in use, and how long one database round trip takes (`dbPingMs`).

---

## Job sources

Every source is an independent adapter in `server/src/integrations/sources/`. Each one says how it is accessed and what the provider's terms ask for.

### Source status

The app shows each source's **verified** state. It comes from real requests to the provider, not from whether an adapter file exists:

| Status | Meaning |
|---|---|
| **Searchable** | Returned real listings in its last request (a search or "Test connection") |
| **No results** | The last real request worked but returned no listings |
| **Not tested** | Implemented and ready, but not queried yet |
| **Rate limited** | The provider refused more requests for now. Cached results and search links are used meanwhile |
| **Terms restricted** | The site's terms do not allow automated collection. Search links only |
| **Robots disallowed** | The site's `robots.txt` does not allow reading its listings. Search links only |
| **Needs authorization** | We could not confirm that automated reading is allowed. Search links only |
| **Login required** | The site needs a login (Handshake), so it is never searched automatically. Search links open it for you to sign in |
| **Needs configuration** | Implemented, but not set up on this server yet (the scraping service's address and token are missing) |
| **Not permitted** | A site we do read has started to refuse it. This is never worked around; its search links stay available |
| **Structure changed** | The page layout changed, so listings cannot be read until its reader is updated |
| **Connection error** | The last request failed (the reason is shown: rejected key, rate limit, timeout, changed API…) |
| **Temporarily unavailable** | Failed 3 times in a row |

The **Job sources** page shows a health table with each source's integration type (official API, public feed, Scrapling, or external search / manual import), its status, its **last check** (the last request that worked, with the last time it found listings, and any failed attempt since) and its results. Each automatically read source has a **Test connection** button. Link-only sources have **Check access status** instead: it shows the recorded decision, the rule behind it and what permission would be needed, and sends no request to the site. Every source has a **Search on site** link that opens the source's own search for your roles. **Refresh sources** tests all readable sources, three at a time, and sums up how many returned listings, were empty, failed or were not tested. A test runs one real, broad "Software Engineer Intern" query, shows up to three of the listings it found and records the outcome. It says so when a saved answer was reused or the list is partial, and saves no listing. A source that answers "too many requests" is left alone for five minutes. Every search updates the same health record, and one failing source never stops the others.

### Searched directly (free, no key needed)

| Source | Access | Notes |
|---|---|---|
| **Himalayas** | Official public API | Remote internships, read with the API's own internship and country filters. Cached 2 h |
| **We Work Remotely** | Public RSS feeds | Remote jobs. Cached 1 h, filtered locally |
| **Simplify** | Public `listings.json` in the SimplifyJobs GitHub repos | US/Canada internships and new-grad roles. Active listings only, linking to the employer's page. Cached 6 h |
| **Remotive** | Official public API | Remote jobs. Cached 6 h (Remotive asks for about 4 requests a day). Listings are delayed 24 h by Remotive |
| **Remote OK** | Official public JSON API | Remote jobs. Links back to Remote OK as its terms require. Cached 2 h |
| **Company career boards** | Official public job-board APIs of Greenhouse, Lever and Ashby | Internships and new-grad roles straight from company career pages (Waymo, Palantir, Stripe, Databricks, Figma, Coinbase, Snowflake, Ramp, Notion, Mistral, Rubrik, Groww and more: 79 employers, including many YC and Wellfound startups). Each links to the company's own application page. Set your own list with `COMPANY_BOARDS`. Cached 6 h |

| **Hasjob** | Scrapling | India-focused startup board. Needs the scraping service. Cached 1 h by the service |
| **Python.org jobs** | Scrapling | Python jobs worldwide. Needs the scraping service. Cached 1 h by the service |

Hasjob and Python.org are read by a small internal Python service built with [Scrapling](https://github.com/D4Vinci/Scrapling). It only reads the sites on its allowlist, obeys `robots.txt`, uses no browser and never works around logins, CAPTCHAs or blocks. Both boards are small: expect a handful of internships, not hundreds. The app works fully without it.

### External search (links only)

Internshala, LinkedIn, Indeed, Glassdoor, Handshake, AICTE, HiringCafe, Welcome to the Jungle, Wellfound, Y Combinator and Startup.jobs do not permit automated collection, or we could not confirm that they do. The app **does not scrape them**. It builds search links from your roles and preferences that open the site directly. If you find a listing you like there, add it with **Import job** and type its details: the app does not open these sites for imports or link checks either.

[docs/SOURCES.md](docs/SOURCES.md) records the limits and cache time of every source, and how to maintain or add one. [docs/source-compliance-matrix.md](docs/source-compliance-matrix.md) has the evidence behind each decision.

### How a search stays fast

1. **Recent listings first.** Matching listings already in the database are scored and shown at once ("Showing recent results").
2. **Fast sources next.** APIs and feeds run in parallel (6 at a time). Each source's listings are stored, scored and shown as soon as it answers.
3. **Scraped sources in their own lane** (2 at a time), so they never hold up the others.

Provider answers are cached in MongoDB and shared by all instances; identical requests at the same moment make one call. Listings are stored in bulk. A source that fails 3 times in a row is paused for 15 minutes. Temporary errors are retried once with a random delay, and a provider's `Retry-After` is respected. The results page adds new listings in place, keeping your filters, sorting and page.

Only fixed role and skill phrases are sent to job providers, never CV text or personal details. The scraping service gets no search terms at all.

### Duplicate listings

The same posting found by several sources is stored once. A provider's listing id and the posting's canonical link are its identity: each is a unique key in the `jobidentities` collection, and a new job is only stored after claiming its keys, so two serverless instances saving the same posting at the same moment end up with one job. Without such evidence, two listings with the same company and title are merged only when their locations are known and the same (or, if a location is missing, when their full descriptions match closely); different locations, work modes or durations stay separate.

- `npm run audit:duplicates` (in `server/`): read-only report of duplicate links and ids, likely duplicates, and possibly mis-merged jobs.
- `npm run backfill:identities` (in `server/`): dry run by default; `-- --apply` records identity keys for jobs stored before this existed. It never changes or deletes jobs; keys shared by existing duplicates are reported and left alone. Deleting the `jobidentities` collection undoes it.

### Adding a source

Write a module that implements `SourceAdapter` (see `server/src/integrations/sources/types.ts`). It needs a `key`, `name`, `mode` (`api`, `feed`, `scrape` or `external`), `accessNotes`, `isConfigured()`, and either `search()` (returns `RawJob[]`) or `externalLinks()`. Add it to the `ADAPTERS` list in `sources/index.ts`. Check the site's terms first (see [docs/SOURCES.md](docs/SOURCES.md)). Nothing else needs to change: deduplication, matching, the dashboard and reports all pick it up.

---

## How matching works

Each listing gets a 0–100% score made of weighted parts:

| Part | Default weight |
|---|---|
| Technical skills compatibility | 0.28 |
| Job title relevance | 0.22 |
| CV keyword similarity | 0.10 |
| Stipend compatibility | 0.10 |
| Work mode compatibility | 0.10 |
| Location compatibility | 0.10 |
| Experience requirements | 0.05 |
| Internship type | 0.05 |

Weights are normalised so they always sum to 1. You can override any of them with `MATCH_WEIGHTS`, for example `MATCH_WEIGHTS={"skills":0.4,"title":0.2}`.

Every score comes with the reasons behind it, the skills you have, the skills you're missing, and possible eligibility issues (for example, location restrictions on a remote job). A score is a guide to relevance. It does not predict whether you'll be selected.

**Internship focus.** A role counts as an internship when its title or employment type says so, or when its description describes the role itself as one ("this 6-month internship…", "our internship program"). Roles outside your choices are hidden from "Relevant" results: senior and mid-level roles, roles asking for 3+ years, and (when you selected internships only) full-time roles that aren't entry-level. Selecting other experience levels or employment types in Preferences brings them back. Hidden roles stay visible under "All" with the reason.

Stipends in different currencies are only compared after conversion, using European Central Bank rates (via frankfurter.dev, with open.er-api.com as a fallback). Listings with no disclosed stipend, or unpaid ones, are included or left out according to your toggles.

When you edit your CV analysis or change your preferences, existing matches are scored again.

---

## Features

**Account:** register, login, logout, logout on all devices, forgot and reset password, profile and notification settings, change password, delete account (also deletes your files and data).

**CV:** drag-and-drop upload with a progress bar. Files are checked by content, not just by name. Text is extracted from PDF, DOC and DOCX. Skills, education, projects, experience and qualifications are analysed, and you can edit them. You can replace, re-analyse, download or delete your CV.

**Preferences:** multiple roles (with suggestions and custom entries), minimum and maximum stipend with currency, paid-only, include unpaid, include undisclosed, work modes (remote, work from home, hybrid, on-site, flexible), remote roles from anywhere or only those that accept applicants from your home country (India by default), countries and cities, duration, start date, experience level, required skills, excluded keywords, date posted, work authorization and visa sponsorship, internship type, and a daily or weekly scheduled search.

**Search:** queries are built from your roles, title variations and CV skills. You can search all sources or pick some. Searches run in the background with live progress per source. Results are deduplicated, and every search is kept in your history with its date and time.

**Results and dashboard:** cards with company, title, logo (when the source provides one), stipend, work mode, location, source, score, skills, posting date, deadline and apply link. Filters for role, stipend, paid or unpaid, work mode, country, worldwide remote, source, minimum score, date posted and skills. Sorting by match, stipend, most recent or company. Dashboard stats and charts.

**Duplicates:** the same job from several sources is stored once, with all its source references kept. Matching uses the provider's listing id and the application link first, then company and title with location, work mode, duration and description checks (see [Duplicate listings](#duplicate-listings)).

**Link verification:** on demand from the job details page. The check respects `robots.txt` and marks a link active, possibly expired, expired or unverified. A temporary failure (timeout, 5xx, blocked) never marks a job expired, and a 404 must happen twice before it does.

**Tracking:** save or exclude jobs. Applications have the statuses Saved, Interested, Applied, Interview Scheduled, Interviewing, Rejected, Offer Received and Not Interested, with notes, application date, interview date and follow-up reminders.

**Reports:** a PDF with a cover page (date, roles, stipend range, work modes, locations, total) and one entry per listing covering all the fields: title, company, score, stipend and currency, location, work mode, duration, required, matching and missing skills, summary, experience, source, dates, a clickable original apply URL, and verification status. It has page numbers and clean page breaks. You can choose all listings, shortlisted only, a minimum score, roles, countries, work modes or sources. Files are named like `Internship_Report_2026-11-28.pdf`. CSV export and a report history are included.

**Extras:** in-app and email alerts for new matches, scheduled searches (checked every 10 minutes), manual job import from a URL (reads schema.org `JobPosting` data or page metadata, and leaves out anything it can't find), and a job details page.

---

## Project structure

```
internship-finder/
├── package.json              # root scripts (runs both apps with concurrently)
├── client/                   # React 19 + Vite + Tailwind 4 + TanStack Query
│   └── src/
│       ├── pages/            # one file per page (auth/ holds login, register, reset)
│       ├── components/       # JobCard, layout (AppShell, Logo), ui primitives
│       ├── hooks/            # useAuth, useJobActions, useLiveSearch
│       └── lib/              # axios client, shared types, formatting
├── scraper-service/          # Python: FastAPI + Scrapling, optional (own README)
├── docs/                     # source decisions, compliance matrix, performance report
└── server/                   # Express 5 + Mongoose 9 + Zod
    ├── src/
    │   ├── config/           # env validation, database, matching weights
    │   ├── routes/           # REST routes
    │   ├── controllers/      # request handlers
    │   ├── services/         # search, matching, CV parsing/analysis, PDF, scheduler, mail, FX
    │   ├── integrations/sources/  # one adapter per job source
    │   ├── models/           # Mongoose models
    │   ├── middleware/       # auth, validation, uploads, rate limits, errors
    │   ├── validators/       # Zod schemas
    │   └── utils/            # HTTP (with SSRF guard), text, geo, job parsing, logger
    ├── scripts/              # live-sources.ts (live provider check), audit-duplicate-jobs.ts, backfill-job-identities.ts
    └── tests/                # Vitest + Supertest
```

**Models:** User, Resume, UserPreferences, Job, JobIdentity (a job's unique identity keys, for duplicate protection), JobMatch (a user's score for a job), JobSource (source health), SavedJob, Application, SearchHistory, PDFReport, Notification, StoredFile (CVs and reports kept in MongoDB) and ApiCache (cached provider answers and the leases that stop two instances asking for the same thing). Every user-owned model is indexed by user, and every query is scoped to the signed-in user.

**Pages:** Landing, Register, Login, Forgot and Reset password, Dashboard, CV Upload, CV Analysis, Preferences, Search (start and progress), Results, Job Details, Import Job, Saved, Applications, Search History, Report Generator, Report History, Sources, Settings.

---

## API overview

All routes are under `/api`. Everything except `/health` and the public `/auth` routes needs a session. That is an HTTP-only cookie, or `Authorization: Bearer <token>` for API clients.

| Area | Routes |
|---|---|
| Health | `GET /health` |
| Auth | `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/logout-all`, `/auth/forgot-password`, `/auth/reset-password`, `GET /auth/me` |
| Account | `PATCH /account`, `POST /account/password`, `DELETE /account` |
| CV | `GET/POST/DELETE /resume`, `GET /resume/text`, `GET /resume/file`, `PUT /resume/analysis`, `POST /resume/reanalyze` |
| Preferences | `GET/PUT /preferences` |
| Sources | `GET /sources` (with verified status), `POST /sources/:key/test`, `POST /sources/test` (test all) |
| Search | `POST/GET /searches`, `GET/DELETE /searches/:id` |
| Results | `GET /dashboard`, `GET /matches`, `GET /matches/facets`, `POST/DELETE /matches/:jobId/exclude` |
| Jobs | `GET /jobs/:id`, `POST /jobs/:id/verify`, `POST /jobs/import/preview`, `POST /jobs/import` |
| Tracking | `GET /saved`, `POST/DELETE /saved/:jobId`, `GET/POST /applications`, `PATCH/DELETE /applications/:id` |
| Reports | `GET/POST /reports`, `GET /reports/:id/download`, `DELETE /reports/:id` |
| Notifications | `GET /notifications`, `POST /notifications/read-all`, `PATCH /notifications/:id/read` |

---

## Testing

```powershell
npm test
```

This runs two suites. The page tests (`npm test --prefix client`) check the Job sources page: samples, empty, failed, restricted and not-set-up sources. The server suite (Vitest and Supertest) uses a throwaway in-memory MongoDB, with every external key blanked. It covers:

- Registration, login, sessions, password reset, and route protection
- PDF and DOCX CV parsing, analysis, editing, replacement and deletion, and rejection of wrong or disguised files
- Saving and validating preferences
- Background search across several sources, including one source failing
- Matching scores, filters, sorting and dashboard stats
- Saving, excluding and application tracking, and that each user's data stays private
- PDF reports with clickable links, and CSV export
- Duplicate merging, including jobs saved by several simulated serverless instances at once, recovery from a crashed save, and the location, work-mode and description rules
- Link verification states
- Manual import, and blocking private network addresses (SSRF)
- Every source adapter, against recorded sample responses
- Progressive search with sources of different speed, failing sources, the pause after repeated failures, and recent listings
- Bulk storing (same merging as one by one, races between instances) and the shared cache with its cross-instance lease
- The scraping service client: mapping, refusals, and that no search terms are sent
- Connection tests: counts, samples, reused answers, timeouts, rate-limit pauses, and that link-only sites are never contacted
- CV-skill phrases (and that only those reach providers)
- Listing link safety (no `javascript:`, private or search-result links) and the Job sources page's dates

Some tests (link verification and manual import) look up `example.com`, so they need internet access to pass.

All adapter and search tests use **mocked** provider responses. They prove the mapping and pipeline logic, not that the live provider is up or unchanged. Mocked data is never stored or shown as real results.

To check every searchable source against the **real** providers:

```powershell
npm run test:live --prefix server
```

This prints how many relevant listings each source returned, with a sample. Hasjob and Python.org are skipped unless the scraping service is configured.

The Python service has its own tests, against made-up pages (no internet needed):

```powershell
uv run --directory scraper-service pytest
```

Typecheck both apps:

```powershell
npm run typecheck --prefix server
```

```powershell
npm run build --prefix client
```

(The client build runs `tsc` before `vite build`, so it fails on type errors.)

---

## Production deployment

### Vercel (recommended)

The repo is ready for Vercel: `vercel.json` builds both apps, serves `client/dist` as static files, and runs the whole Express API as one serverless function (`api/index.js`).

1. Create a free **MongoDB Atlas** cluster. Add a database user, allow network access from `0.0.0.0/0` (Vercel has no fixed IPs), and copy the connection string.
2. Import the GitHub repo in Vercel (framework preset **Other**; the settings come from `vercel.json`).
3. In **Project → Settings → Environment Variables**, add:

   | Variable | Value |
   |---|---|
   | `MONGODB_URI` | Your Atlas connection string (include a database name, e.g. `…mongodb.net/internship_finder`) |
   | `JWT_SECRET` | A long random string: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
   | `CRON_SECRET` | Another random string; Vercel Cron sends it to run scheduled searches |
   | `CLIENT_URL` | Optional. Defaults to the project's production domain |
   | `SCRAPLING_SERVICE_URL`, `SCRAPLING_SERVICE_TOKEN` | Optional. Turn on Hasjob and Python.org (see [scraper-service/README.md](scraper-service/README.md)) |

4. Deploy, then open `/api/health` on your domain. It should report `"db": "connected"`.

How the app adapts to serverless hosting:

- **Files:** uploaded CVs and generated reports are stored in MongoDB (`storedfiles` collection), not on disk. Files saved on disk by older local versions are still read.
- **Searches** run after the response is sent, kept alive with Vercel's `waitUntil` (function limit: 300 s; in local tests a first search took about 5 s and a repeat about 1 s). A search has a 200 s budget: sources not started by then are reported as "ran out of time" so the search still finishes and scores what it found. A search the platform cut off anyway (crash, redeploy) is marked failed after 6 minutes, so its page stops waiting and it can be deleted. Whether a search is running is checked in MongoDB, so two instances cannot run one user's searches at once.
- **Scheduled searches** run from Vercel Cron once a day (06:00 UTC, the Hobby plan's limit) through `/api/cron/scheduled-searches`. Due schedules run on the next daily tick.
- **Upload limit** is 4 MB on Vercel, because Vercel rejects request bodies over 4.5 MB.
- **Shared state lives in MongoDB:** provider answers are cached there, identical requests from different instances are coordinated through a lease, and duplicate jobs are prevented with unique identity keys. The security-relevant rate limits (login, register, password reset, account changes, searches) are counted in MongoDB (`ratelimits`, removed automatically when their window ends), so they hold across instances; the general API limit is per instance.
- **Region:** the function runs in Mumbai (`regions` in `vercel.json`), next to the database. From Washington each database call took about 190 ms; from Mumbai it takes about 1 ms. If you use another Atlas region, change it and check `dbPingMs` in `/api/health`.
- **Database connection:** each instance connects on its first request and re-connects automatically if the connection later drops (an instance paused and resumed, or an idle connection closed by Atlas).

### Rolling back

In Vercel, open **Deployments**, pick the last good one and choose **Promote to Production**. No database step is needed: new fields and collections are additive, and older versions ignore them. To switch off only the scraped sources, remove `SCRAPLING_SERVICE_URL` and redeploy.

### Any Node host

1. Set `NODE_ENV=production`, a real `MONGODB_URI`, a strong `JWT_SECRET`, and `CLIENT_URL` set to your public origin.
2. Build both apps with `npm run build`.
3. Start the server with `npm start`. It also serves the built React app from `client/dist`, so the whole app runs on one origin and one port, and it runs scheduled searches itself (every 10 minutes).

Cookies are marked `Secure`, `trust proxy` is turned on for one proxy hop, and a strict Content Security Policy is applied to API responses. Put it behind HTTPS.

---

## Security

- Passwords are hashed with bcrypt (cost 12). Login takes the same time whether or not the email exists, and the password-reset reply never reveals whether an account exists.
- Sessions are JWTs (HS256) in HTTP-only, `SameSite=Lax` cookies. Changing or resetting a password, or "log out everywhere", invalidates all existing sessions.
- Every input is validated with Zod. Request bodies are scrubbed of `$` and dotted keys to block MongoDB operator injection.
- Rate limits apply per area: the API overall, login and register, and searches. Login is also limited per account (10 failed attempts in 15 minutes), whatever the IP address.
- Requests that change data must come from the app's own origin (or carry no `Origin`, like API clients): a CSRF defence on top of the `SameSite=Lax` cookie.
- Password-reset links are only printed to the console by a local development server without SMTP. In production they are never logged; configure `SMTP_*` so users receive them.
- Uploads are limited by size and type, checked by file signature, stored under random names in private storage, and never served statically. A DOCX is inspected before parsing (entry count, a Word document inside, and every part actually unpacked with a 40 MB cap, so "zip bombs" are refused); PDFs are limited to 30 pages.
- Helmet security headers and a CORS allow-list are in place for the API. On Vercel, `vercel.json` adds a Content Security Policy, `X-Frame-Options: DENY`, HSTS and related headers to the app's pages too.
- Manually imported jobs are private to the user who imported them: they never merge into the shared listings other users see, and they are deleted with the account.
- URLs that users supply (manual import, link checks) may only reach public `http`/`https` hosts on ports 80, 443, 8080 or 8443. Every redirect hop is re-checked, and private, reserved, link-local, cloud-metadata and IPv4-in-IPv6 addresses are blocked. The connection is pinned to the checked addresses (the check runs inside the socket's DNS lookup), which closes DNS rebinding. Responses are read up to 3 MB after decompression. `robots.txt` is respected.
- Listing links from providers are only stored when they are normal public `http`/`https` pages: no `javascript:` or `data:` links, embedded credentials, local or private hosts, or search-result pages. Pure tracking parameters (`utm_*`, `gclid`...) are removed.
- API keys stay on the server and are never sent to the browser or written to logs. Only fixed role and skill phrases are sent to job providers, never CV text or personal details.
- The cron endpoint checks `CRON_SECRET` with a constant-time comparison.
- Secrets come only from the environment. `.env` and `.env.*` files (except `.env.example`), `.vercel/`, `server/storage/` and `server/.data/` are git-ignored.
- Errors return safe messages and never include stack traces or secrets. In production, unexpected errors return only a generic message. In development, the error's message is added as a `debug` field to help you debug.

---

## Known limitations

- **Many big platforms are search links only.** Internshala, LinkedIn, Indeed, Glassdoor and the startup boards do not permit automated collection. Their listings only enter the app through **Import job**, where you type the details.
- **The sources lean towards remote jobs and the US.** Himalayas, Remotive, Remote OK and We Work Remotely are remote boards, Simplify covers mainly the US and Canada, and the built-in company boards include some employers in Europe and India but few open internships in India. For more on-site roles, add companies to `COMPANY_BOARDS` (for example `greenhouse:groww`) or use manual import.
- **General job boards return many non-internship roles.** Matching hides senior, mid-level and (if you chose internships only) full-time roles from "Relevant" results; they stay visible under "All" with the reason shown.
- **Provider formats can change.** Adapters are tested against recorded responses. Run `npm run test:live` now and then to catch changes.
- **Remotive listings are delayed by 24 hours** by Remotive itself.
- **Link verification runs on demand**, from the job details page, not on a schedule. Many sites block automated checks, and those links stay "unverified".
- **CV analysis is heuristic** without `AI_API_KEY`. Always review the extracted profile on the CV Analysis page.
- **Scheduled searches use the server's clock** (UTC on Vercel) and are checked every 10 minutes on a long-running server; on Vercel they run on the next daily cron tick (06:00 UTC).
- **Manual import** only reads pages whose `robots.txt` allows it. Fields it can't find are left empty for you to fill in.
- **Password-reset emails need SMTP.** Without `SMTP_HOST` the app cannot send reset links in production (they are deliberately not logged).
- **MongoDB Atlas network access.** Vercel functions have no fixed outgoing IPs, so Atlas must allow `0.0.0.0/0`. Keep the database user least-privileged (`readWrite` on this database only), use a long random password, and rotate it if it might have leaked.
