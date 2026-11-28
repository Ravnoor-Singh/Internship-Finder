# Internship Finder

A MERN + TypeScript web app that finds internships across many job sources, ranks every listing against your CV and preferences with an explainable 0–100% match score, and builds professional PDF reports with clickable application links.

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
| `npm test` | Runs the server test suite |

Server-only scripts (run inside `server/`): `npm run typecheck`, and `npm run test:live` (see [Testing](#testing)).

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
| `FILE_STORAGE_DIR` | – | Private folder for uploaded CVs and generated reports, default `./storage` (inside `server/`) |
| `MAX_UPLOAD_MB` | – | CV size limit, default `8` |
| `SERPAPI_API_KEY` | optional | SerpAPI Google Jobs. Covers listings from LinkedIn, Indeed, Glassdoor and many company sites. The older name `SEARCH_API_KEY` also works |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` | optional | Adzuna API (India, UK, US, Germany, Netherlands, France, Singapore, Canada and more). `ADZUNA_API_KEY` is accepted for the key |
| `COMPANY_BOARDS` | – | Company career boards to read, as `greenhouse:token,lever:token,ashby:token`. Empty = the built-in list of companies with open internships |
| `JOOBLE_API_KEY` | optional | Jooble API (worldwide) |
| `SIMPLIFY_REPOS` | – | Simplify GitHub lists to read, as `owner/repo@branch`, comma-separated |
| `AI_API_KEY` / `AI_MODEL` | optional | Anthropic API key. If set, Claude improves CV analysis. Without it, a built-in rule-based analyzer is used |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | optional | Email for password resets and job alerts. If `SMTP_HOST` is empty, reset links are printed to the server console |
| `MATCH_WEIGHTS` | optional | JSON override for match-score weights (see [How matching works](#how-matching-works)) |
| `ENABLE_SCHEDULER` | – | `true` (default) runs users' scheduled searches |

Where to get keys:

- SerpAPI: <https://serpapi.com/>
- Adzuna: <https://developer.adzuna.com/>
- Jooble: <https://jooble.org/api/about>
- Anthropic: <https://console.anthropic.com/>

`GET /api/health` reports whether AI analysis and email are configured, and which exchange-rate source is in use.

---

## Job sources

Every source is an independent adapter in `server/src/integrations/sources/`. Each one says how it is accessed and what the provider's terms ask for.

### Source status

The app shows each source's **verified** state. It comes from real requests to the provider, not from whether an adapter file exists:

| Status | Meaning |
|---|---|
| **Searchable** | Returned real listings in a verified request (a search or "Test connection") |
| **Not tested** | Implemented and ready, but not queried yet, or connected without returning listings yet |
| **Needs API key** | Implemented, but the server is missing the key named on the card. Skipped until it is added |
| **External search** | No permitted direct access. Opens targeted search links; listings are not imported |
| **Connection error** | The last request failed (the reason is shown: rejected key, rate limit, timeout, changed API…) |
| **Unavailable** | Failed 3 times in a row |

The **Job sources** page shows a health table (status, last successful search, results), a **Test connection** button per source and **Refresh sources** to test them all. A test sends one real request with a broad "Software Engineer Intern" query and records the outcome. Every search updates the same health record, and one failing source never stops the others.

### Searched directly (no key needed)

| Source | Access | Notes |
|---|---|---|
| **Himalayas** | Official public API | Remote jobs. Cached 2 h |
| **We Work Remotely** | Public RSS feeds | Remote jobs. Cached 1 h, filtered locally |
| **Simplify** | Public `listings.json` in the SimplifyJobs GitHub repos | US/Canada internships and new-grad roles. Active listings only, linking to the employer's page. Cached 6 h |
| **Remotive** | Official public API | Remote jobs. Cached 6 h (Remotive asks for about 4 requests a day). Listings are delayed 24 h by Remotive |
| **Remote OK** | Official public JSON API | Remote jobs. Links back to Remote OK as its terms require. Cached 2 h |
| **Arbeitnow** | Free public job board API | Germany and Europe, including working-student roles. Cached 1 h |
| **Jobicy** | Official public API | Remote jobs. Credited with a link, and applications go to the original job URL. Cached 2 h |
| **Company career boards** | Official public job-board APIs of Greenhouse, Lever and Ashby | Internships and new-grad roles straight from company career pages (Waymo, Palantir, Stripe, Databricks, Figma, Coinbase, Snowflake, Ramp, Notion, Groww and more, including many YC and Wellfound startups). Each links to the company's own application page. Set your own list with `COMPANY_BOARDS`. Cached 6 h |

### Searched when you add a key

| Source | Key(s) | Notes |
|---|---|---|
| **Google Jobs (SerpAPI)** | `SERPAPI_API_KEY` | A permitted search provider. Brings in LinkedIn, Indeed, Glassdoor and company career sites, and keeps the original apply links (it records "via LinkedIn" and so on) |
| **Adzuna** | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Only advertised salaries are used. Adzuna's own estimates are ignored |
| **Jooble** | `JOOBLE_API_KEY` | Worldwide aggregator |

### External search (links only)

These platforms offer no public API or feed, and their terms don't allow automated collection (several also block it in `robots.txt` or with bot protection), so the app **does not scrape them**. Instead it builds search links from your roles and preferences that open the site directly. If you find a listing you like there, paste its URL into **Import job**.

| Platform | Notes |
|---|---|
| Internshala | Keyword and work-from-home search links |
| HiringCafe | Search link per role |
| Welcome to the Jungle | Search filtered to internships |
| Wellfound | Needs a Wellfound login. Also a Google `site:` search. Many Wellfound startups are reachable through **Company career boards** |
| Y Combinator – Work at a Startup | Needs a login. YC's public job board is linked too. Many YC companies hire through Ashby, Lever or Greenhouse, so add them to `COMPANY_BOARDS` |
| LinkedIn Jobs | Also covered by Google Jobs when `SERPAPI_API_KEY` is set |
| Indeed | The Indeed Publisher API is closed to new developers. Also covered by Google Jobs |
| Glassdoor | Also covered by Google Jobs |
| Startup.jobs | Search link |
| Handshake | Needs a university account |
| AICTE Internship Portal | Needs a student login |

### Adding a source

Write a module that implements `SourceAdapter` (see `server/src/integrations/sources/types.ts`). It needs a `key`, `name`, `mode` (`api`, `feed`, `search-api` or `external`), `accessNotes`, `isConfigured()`, and either `search()` (returns `RawJob[]`) or `externalLinks()`. Add it to the `ADAPTERS` list in `sources/index.ts`. Nothing else needs to change: deduplication, matching, the dashboard and reports all pick it up.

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

**Duplicates:** the same job from several sources is merged, matching on title, company, description similarity and application URL. All the source references are kept.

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
│       ├── hooks/            # useAuth, useJobActions
│       └── lib/              # axios client, shared types, formatting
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
    ├── scripts/live-sources.ts  # live check against real providers
    └── tests/                # Vitest + Supertest
```

**Models:** User, Resume, UserPreferences, Job, JobMatch (a user's score for a job), JobSource, SavedJob, Application, SearchHistory, PDFReport, Notification. Every user-owned model is indexed by user, and every query is scoped to the signed-in user.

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

This runs the server suite (Vitest and Supertest) against a throwaway in-memory MongoDB, with every external key blanked. It covers:

- Registration, login, sessions, password reset, and route protection
- PDF and DOCX CV parsing, analysis, editing, replacement and deletion, and rejection of wrong or disguised files
- Saving and validating preferences
- Background search across several sources, including one source failing
- Matching scores, filters, sorting and dashboard stats
- Saving, excluding and application tracking, and that each user's data stays private
- PDF reports with clickable links, and CSV export
- Duplicate merging and link verification states
- Manual import, and blocking private network addresses (SSRF)
- Every source adapter, against recorded sample responses

All adapter and search tests use **mocked** provider responses. They prove the mapping and pipeline logic, not that the live provider is up or unchanged. Mocked data is never stored or shown as real results.

To check every searchable source against the **real** providers:

```powershell
npm run test:live --prefix server
```

This prints how many relevant listings each source returned, with a sample. Credentialed sources are skipped unless their keys are set.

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

1. Set `NODE_ENV=production`, a real `MONGODB_URI` (for example MongoDB Atlas), a strong `JWT_SECRET`, and `CLIENT_URL` set to your public origin.
2. Build both apps with `npm run build`.
3. Start the server with `npm start`.

In production the Express server also serves the built React app from `client/dist`, so the whole app runs on one origin and one port. Cookies are marked `Secure`, `trust proxy` is turned on for one proxy hop, and a strict Content Security Policy is applied. Put it behind HTTPS (a reverse proxy or your host's TLS).

Make sure `FILE_STORAGE_DIR` points to persistent, private storage. It holds uploaded CVs and generated reports, and is never served publicly.

---

## Security

- Passwords are hashed with bcrypt (cost 12). Login takes the same time whether or not the email exists, and the password-reset reply never reveals whether an account exists.
- Sessions are JWTs (HS256) in HTTP-only, `SameSite=Lax` cookies. Changing or resetting a password, or "log out everywhere", invalidates all existing sessions.
- Every input is validated with Zod. Request bodies are scrubbed of `$` and dotted keys to block MongoDB operator injection.
- Rate limits apply per area: the API overall, login and register, and searches.
- Uploads are limited by size and type, checked by file signature, stored under random names in a private folder, and never served statically.
- Helmet security headers and a CORS allow-list are in place.
- URLs that users supply (manual import, link checks) may only reach public `http`/`https` hosts. Every redirect hop is re-checked, and private, reserved, link-local, cloud-metadata and IPv4-in-IPv6 addresses are blocked. `robots.txt` is respected.
- Secrets come only from the environment. `server/.env`, `server/storage/` and `server/.data/` are git-ignored.
- Errors return safe messages and never include stack traces or secrets. In production, unexpected errors return only a generic message. In development, the error's message is added as a `debug` field to help you debug.

---

## Known limitations

- **Major platforms are search links only.** Internshala, HiringCafe, Welcome to the Jungle, Wellfound, Work at a Startup, LinkedIn, Indeed, Glassdoor, Startup.jobs, Handshake and AICTE offer no permitted automated access, so their listings only enter the app through Google Jobs (with a SerpAPI key, for the platforms Google indexes) or through manual import.
- **The keyless sources lean towards remote jobs and the US.** Himalayas, Remotive, Remote OK, We Work Remotely and Jobicy are remote boards, Simplify covers mainly the US and Canada, and the built-in company boards are mostly US and global companies. For on-site roles in India or Europe, add Adzuna, Jooble or SerpAPI keys, or add Indian companies to `COMPANY_BOARDS`.
- **General job boards return many non-internship roles.** Matching hides senior, mid-level and (if you chose internships only) full-time roles from "Relevant" results; they stay visible under "All" with the reason shown.
- **Provider formats can change.** Adapters are tested against recorded responses. Run `npm run test:live` now and then to catch changes.
- **Remotive listings are delayed by 24 hours** by Remotive itself.
- **Link verification runs on demand**, from the job details page, not on a schedule. Many sites block automated checks, and those links stay "unverified".
- **CV analysis is heuristic** without `AI_API_KEY`. Always review the extracted profile on the CV Analysis page.
- **Scheduled searches use server local time** and are checked every 10 minutes.
- **Manual import** only reads pages whose `robots.txt` allows it. Fields it can't find are left empty for you to fill in.
- **The DNS check and the fetch are two separate lookups**, so a hostile domain could in theory change its DNS answer in between ("DNS rebinding"). Closing that fully would need the connection pinned to the checked address.
