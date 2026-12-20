# Internship Finder: Audit Report

Status: **Phase 4 of 5 done (performance optimization)**. This report is updated at the end of every phase.

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository inspection, baseline builds and tests, findings | Done |
| 2 | Critical and high-severity bug and security fixes | Done |
| 3 | UX/UI redesign, responsiveness, accessibility | Done |
| 4 | Performance optimization | Done |
| 5 | Final testing and production-readiness review | Planned |

Severity: **CRITICAL** (immediate security or data-loss risk), **HIGH** (serious security, reliability or functionality problem), **MEDIUM** (meaningful bug, performance or UX problem), **LOW** (minor improvement or polish).

Verification: **Confirmed** means the behaviour was traced in the code (and, where noted, in the deployment configuration). **Potential** means it depends on conditions that were not reproduced.

---

## Executive Summary

Internship Finder is a working MERN application (React 19, Vite, Tailwind 4, TanStack Query on the client; Express 5, Mongoose 9 and Zod on the server) deployed as one Vercel project with MongoDB Atlas. The codebase is in good shape for its size (about 14,000 lines of source):

- Every user-owned collection is queried with the user's id, so no cross-user read (IDOR) path was found.
- JWTs are signed and verified with an explicit `HS256` algorithm and a per-user `tokenVersion` that revokes old sessions.
- Request bodies are scrubbed of `$` and dotted keys and validated with Zod.
- Uploaded files are checked by their real signature and kept in private storage.
- User-supplied URLs go through an SSRF guard that re-checks every redirect hop.

The baseline is green: the server typecheck passes, the full build passes, and all **160 server tests pass**.

The most important problems found are:

1. **HIGH, confirmed in production:** password-reset links (live tokens) and full email bodies are written to the server log, because SMTP is not configured on the Vercel project.
2. **HIGH:** manually imported jobs are merged into the shared job catalogue. One user can change the title, company, description or stipend that other users see.
3. **HIGH:** a search interrupted by the serverless time limit stays `running` forever. Its progress page polls without end and the record can never be deleted.
4. **MEDIUM:** the Dashboard, Results and every other data page have no error state. A failed request leaves a blank page.

None of these is CRITICAL. The only CRITICAL entries in `npm audit` are in the development-only in-memory database (see the Dependency Audit).

---

## 1. UX/UI Audit (baseline)

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| U1 | MEDIUM | All data pages | No `isError` handling in any page (15 pages use `useQuery`, none renders an error). A failed request shows nothing or a misleading empty state | **Fixed (Phases 2 and 3)**: every data page has an error state with retry |
| U2 | MEDIUM | `pages/Dashboard.tsx` | When `/dashboard` fails, the page renders only the header: no message, no retry | **Fixed (Phase 2)** |
| U3 | MEDIUM | `pages/Results.tsx` | When `/matches` fails, nothing renders below the toolbar, and the header says "Loading…" forever | **Fixed (Phase 2)**, verified in the browser with the API stopped and restarted |
| U4 | MEDIUM | `pages/SearchProgress.tsx` | A network error is shown as "Search not found". A search stuck in `running` polls every 1.5 s forever | **Fixed (Phase 2)** |
| U5 | MEDIUM | Session expiry | A 401 on any protected request does not return the user to the login page | **Fixed (Phase 2)** |
| U6 | LOW | `pages/Results.tsx` | The keyword box is uncontrolled: "Clear all filters" empties the URL but leaves the old text in the box. No active-filter chips | **Fixed (Phase 3)** |
| U7 | LOW | `components/ui` `Field` | Labels are not linked to their inputs (`htmlFor` and `id` are missing). The Modal does not move or trap focus | **Fixed (Phase 3)** |
| U8 | LOW | Forgot password | On a deployment without email, users are told a link "has been sent" but never get it | **Fixed (Phase 3)**: the page says when email is not set up (without revealing anything about accounts) |
| U9 | LOW | Scheduled searches | The hour picker suggests local-time scheduling. On Vercel the cron runs once a day at 06:00 UTC, and times are computed in UTC | **Fixed (Phase 3)**: labelled UTC, with a note on how the hosted schedule runs |

Further issues found and fixed during Phase 3:

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| U10 | MEDIUM | `pages/SearchStart.tsx` | If `/preferences` or `/sources` failed, the page dereferenced `prefs.data!` and crashed to a blank screen | **Fixed**: error state with retry |
| U11 | MEDIUM | Mobile layout | At 360 px the dashboard was 535 px wide: page grids had no column template on mobile, so long text stretched them. The Sources page was 634 px wide: a visually hidden table header was absolutely positioned outside its scroll container | **Fixed**, and verified at 360 and 768 px on all 17 app pages |
| U12 | LOW | Destructive actions | Removing an application, a search-history entry or a report happened on one click, with no confirmation | **Fixed**: confirmation dialogs (and "Undo" when unsaving) |
| U13 | LOW | `pages/Preferences.tsx` | No unsaved-changes feedback, and every advanced field shown at once | **Fixed**: progressive disclosure, a dirty-state save bar, and a warning when leaving with unsaved changes |
| U14 | LOW | `pages/Saved.tsx` | An empty bordered card rendered under the "Nothing saved" state | **Fixed** |

### Phase 3: design system and page redesign

**Design system** (`client/src/index.css`, `components/ui/index.tsx`):

- One brand hue (indigo) on zinc neutrals; status colours only for meaning.
- Shared `.btn` classes, so `<button>`, `LinkButton` and `ExternalButton` look identical.
- `ExternalButton` only renders `http(s)` targets (`safeHref`), opens a new tab with `noopener noreferrer`, and announces "opens in a new tab".
- `Field` links its label to its control (`for`/`id`, `aria-describedby`, `aria-invalid`) or exposes a labelled `group`.
- `Modal` and `Drawer` move focus in, trap Tab, close on Escape, lock page scroll, and restore focus.
- `Tabs` follow the WAI-ARIA tabs pattern (arrow keys).
- New components: `PasswordInput` (show/hide), `ConfirmDialog`, `Notice`, `StatCard`, `ProgressBar`, `Disclosure`, `PageSkeleton`, `ErrorState`.
- Reduced-motion support, visible focus rings, and a skip link.

**Pages:**

- **Landing:** problem and solution, how it works, an illustrative preview that is clearly labelled as not a real listing, features, privacy, and the real list of sources. No statistics or testimonials.
- **Auth:** split layout, password visibility, a live password-rule checklist, inline validation, submission feedback, and an honest notice when email cannot be sent.
- **Dashboard:** greeting with the next setup step and progress, KPI cards that link to their pages, top matches with their first reason, "Coming up" (interviews and follow-ups, from the new `upcoming` API field), the application journey, skills to learn, the score chart (lazy-loaded), and recent searches (new `recentSearches` field).
- **Results:** filters in the URL; debounced, controlled keyword and stipend inputs; removable chips for every active filter; "Clear all"; counts on countries, sources and skills; a mobile filter drawer with "Show N results"; numbered pagination; a live result count; and an "updating" state that keeps the old results visible.
- **Job card:** stipend, mode, location, posted date and deadline urgency; the top two reasons and the first issue; matching versus missing skills; and Hide, Save and Apply.
- **Job details:** a prominent Apply button (sticky bar on mobile); a "Why this is an N% match" panel with the breakdown; skills you have, skills to learn and skills named in the listing; a collapsible long description; link verification; the application tracker with a history timeline; a 404 state.
- **Applications:** stage overview (Interested, Applied, Interviewing, Offers, Closed) used as filters; cards that work on mobile; inline status changes; follow-up-overdue highlighting; confirmation before removal.
- **Search progress:** a search where some sources failed reads "finished, N of M sources answered" plus an explanation, never "failed". Live progress for screen readers.
- **Preferences:** numbered core sections, advanced sections collapsed, visa and work-authorisation section, UTC note for schedules.
- **CV pages:** clear statements that extraction is automatic and can be wrong; upload errors explained; confirm before delete.
- **Settings:** password visibility and validation.
- **All pages:** page titles per route, consistent buttons, skeletons, empty states and error states.

## 2. Bug Audit

| # | Severity | File | Root cause | Impact | Status |
|---|---|---|---|---|---|
| B1 | HIGH (**fixed**) | `server/src/services/searchService.ts` | "Search running" is an in-memory `Set` per serverless instance. A search killed at the 300 s function limit (or by a crash) stays `status: running` | Its progress page spins forever. `DELETE /searches/:id` refuses running searches, so the record can never be removed. Another instance does not see the lock, so concurrent searches are possible | Confirmed by code path |
| B2 | MEDIUM | `client/src/pages/*` | Missing error states (see U1 to U4) | Blank pages on API failure | Confirmed |
| B3 | MEDIUM (**fixed**) | `server/src/config/env.ts` | `isProd` depends only on `NODE_ENV`. If the runtime does not set it, production protections (Secure cookie, CSP, hidden error details) are off | Weaker cookies and headers | Potential (depends on the Vercel runtime) |
| B4 | LOW (**fixed**) | `server/src/middleware/auth.ts` | The cookie `maxAge` is hard-coded to 7 days, independent of `JWT_EXPIRES_IN` | Cookie and token lifetimes can disagree | Confirmed |
| B5 | LOW (**fixed**) | `client/src/pages/SearchProgress.tsx` | A completed search does not refresh the `me` onboarding state or the search history | The checklist keeps showing "Run your first search" for up to 60 s | Confirmed |
| B6 | LOW (**fixed**) | `server/src/services/resumeParser.ts` | `PARSE_FAILED` returns the parser's raw error message to the client | Leaks internal library messages | Confirmed |

## 3. Security Audit

### Confirmed vulnerabilities

| # | Severity | File | Finding | Impact |
|---|---|---|---|---|
| S1 | HIGH (**fixed**) | `server/src/controllers/authController.ts`, `services/mailer.ts` | Without SMTP, `forgotPassword` logs the reset link (a live token) and `sendMail` logs the whole message. The production Vercel project has no SMTP variables | Anyone with log access can take over any account that requests a reset. Email addresses are also written to the logs |
| S2 | HIGH (**fixed**) | `server/src/controllers/jobsController.ts` `importSave`, `services/jobStore.ts` | A manual import goes through the shared `upsertJob`. It merges into any existing job with the same URL, provider id or company+title, and it can replace the description, stipend, dates and work mode (or the title and company of another user's import) | Cross-user content tampering: one user can change job data that other users see in their results and reports |
| S3 | MEDIUM (**fixed**) | `server/src/utils/http.ts` | DNS rebinding: `assertPublicUrl` resolves the host, then `fetch` resolves it again (already documented in the README) | A hostile domain could point the second lookup at an internal address |
| S4 | MEDIUM (**fixed**) | `server/src/services/resumeParser.ts` | DOCX files are unzipped by mammoth without checking the declared uncompressed size or entry count. PDFs have no page limit | A small "zip bomb" DOCX or a huge PDF can exhaust the function's 1 GB memory |
| S5 | MEDIUM (**fixed**) | `server/src/middleware/security.ts` | Login, register, reset and search limits are kept in memory per instance. There is no per-account login throttle | Brute force is only roughly limited across Vercel instances |
| S6 | MEDIUM (**fixed**) | `vercel.json` | Security headers (CSP, `X-Frame-Options`, `Referrer-Policy`...) come from Helmet, but Vercel serves the SPA's static files directly, so the HTML pages get none of them | Clickjacking and weaker XSS defence on the app pages |
| S7 | LOW (**fixed**) | `server/src/utils/http.ts` | User-supplied URLs may use any port, and response bodies are read fully before truncation | Port scanning of public hosts; memory use on very large pages |
| S8 | LOW (**fixed**) | `server/src/controllers/authController.ts` | `forgotPassword` sends the email before answering, so known emails answer more slowly | Timing-based account enumeration |
| S9 | LOW (**fixed**) | Account deletion | Jobs the user imported manually (their own text) are not deleted with the account | Leftover user-supplied content |

### Checked and found sound

- **Authorization and data isolation.** Every route on resumes, matches, saved jobs, applications, searches, reports and notifications filters by `user`. Job details need a match, save, application or import by the requester (`assertAccess`). No IDOR path was found.
- **JWT.** `HS256` is pinned on sign and verify, the `sub` is validated as an ObjectId, and `tokenVersion` is checked against the database on every request. Logout-all, password change and password reset bump the version. Reset tokens are random (256 bits), stored only as SHA-256 hashes, and expire after 30 minutes.
- **Passwords.** bcrypt with 12 rounds. Login compares against a dummy hash for unknown emails.
- **NoSQL injection.** Zod validates bodies, params and queries. `sanitizeBody` strips `$`, dotted and prototype keys. `strictQuery` is on. Regex input is escaped.
- **CSRF.** The session cookie is `SameSite=Lax` and `HttpOnly`, and the API only parses `application/json`, which a cross-site form cannot send. Phase 2 added an `Origin` check as defence in depth.
- **XSS.** No `dangerouslySetInnerHTML` anywhere. Job descriptions are stored and rendered as plain text. Stored links are limited to `http(s)` on the server.
- **Secrets.** No secrets are committed. `.env*` is ignored except `.env.example`. API keys never reach the client. SerpApi cache keys exclude the key. Production secrets are stored as Vercel "sensitive" variables.
- **Cron.** Authenticated with a constant-time comparison of `CRON_SECRET`.
- **CSV export.** Spreadsheet formula injection is neutralised.
- **MongoDB Atlas `0.0.0.0/0`.** This is required because Vercel functions have no fixed egress IPs. The real protection is a strong, least-privilege database user (readWrite on this one database only), TLS (default on Atlas), and rotating the password if it leaks. Static IPs or private networking would need a paid Vercel feature.

## 4. Performance Audit

| # | Severity | Finding | Status |
|---|---|---|---|
| P1 | MEDIUM | `Dashboard` chunk is 421 kB (120 kB gzip), almost all of it Recharts, which is used for one small bar chart | **Fixed (Phase 3)**: the chart is lazy-loaded; the dashboard chunk is 15 kB and the numbers render before the chart library arrives |
| P2 | LOW | Main `index` chunk is 424 kB (135 kB gzip): React, React Router, TanStack Query and axios, rebuilt into one file on every deploy | **Fixed (Phase 4)**: vendor libraries are split into `react` (82 kB gzip) and `data` (31 kB gzip) chunks that stay cached across deploys; the app entry is 26 kB gzip |
| P3 | LOW | No index on `Job.importedBy` (used by access checks); notifications and the shortlist are listed newest first per user without a matching index | **Fixed**: `Job.importedBy` (Phase 2); `{user, createdAt}` on notifications and saved jobs (Phase 4) |
| P4 | LOW | `/dashboard` ran its totals query first, then three aggregations, two of them separate `$lookup`s over the same matches | **Fixed (Phase 4)**: all queries run in parallel; one lookup with `$facet` serves both breakdowns |
| P5 | HIGH (scalability) | `/matches` joined **every** match with its full job (descriptions up to 20 kB) before sorting and paginating. At 3,000 matches that is about 18 MB through a blocking `$sort` per page view. MongoDB's in-memory sort limit (100 MB) would be reached at about 15,000 matches, and the list would then fail on Atlas | **Fixed (Phase 4)**: without job filters, the list sorts and paginates on the match records (which already hold `postedAt`, `company` and `stipendMonthly`) and joins only the 24 jobs on the page. With job filters, the join is followed straight away by the filter and a projection that drops descriptions, so the sort handles small documents. Facets and the dashboard project only the fields they count. Lists never return descriptions |
| P6 | LOW | The API client retried 4xx answers (404, 401…) once, a request that cannot succeed | **Fixed**: retry only network and 5xx errors; data stays fresh for 30 s between pages |
| P7 | LOW | Opening an internship waited for its request after the click | **Fixed**: details are prefetched when the title is hovered or focused |
| P8 | LOW | The MongoDB pool defaulted to 100 connections per serverless instance | **Fixed**: `maxPoolSize: 10`, idle connections closed after 60 s, to stay well under Atlas connection limits as instances scale |

**Measured** (`server/tests/perf.test.ts`: one user with 3,000 listings with about 6 kB descriptions, in-memory MongoDB, median of 5 requests through the full Express stack):

| Endpoint | Before | After |
|---|---|---|
| `/matches` sorted by match, page 3 | 91 ms | 19 ms |
| `/matches` sorted by date / company / stipend | 85–91 ms | 16–19 ms |
| `/matches` relevant view | 47 ms | 14 ms |
| `/matches` with job filters (mode + country) | 244 ms | 254 ms (same, within noise; much less memory) |
| `/matches/facets` | 87 ms | 78 ms |
| `/dashboard` | 47 ms | 43 ms |

The same test checks that every sort order is correct, that paging through all results gives each listing exactly once, and that lists contain no descriptions. A first attempt used `$lookup` sub-pipelines. It was measured as slower (filtered 347 ms, facets 200 ms) because a sub-pipeline runs once per document, and was replaced by the plain join that MongoDB merges with `$unwind` and `$match`.

**Search architecture (unchanged by design):** independent source adapters, per-source budgets, the SerpApi MongoDB cache and cross-instance lease, duplicate protection, and provider-specific failure handling are preserved. Phase 2 added the 200 s search budget so searches finish inside Vercel's 300 s limit.

## 5. Code Quality Audit (baseline)

- The code is TypeScript `strict` throughout and well commented, with a clear split between controllers, services and integrations.
- `Record<string, any>` is used in a few controllers (`importSave`, `updateAnalysis`, `savePreferences`) where Zod types are already available.
- The client repeats `inline-flex h-9 ... bg-brand-600` link-button classes across many pages instead of sharing one component.

## 6. Dependency Audit

`npm audit` (run 2026-12-20):

| Package | Severity | Scope | Notes |
|---|---|---|---|
| root | none | | 0 vulnerabilities |
| client | none | | 0 vulnerabilities |
| server: `mongodb@7.5.0` via `mongodb-memory-server@11.4.0` | CRITICAL (3 advisories: GHSA-qmhq-mh7j-xr7c, GHSA-77w5-j825-v4qm, GHSA-c5cf-gf4q-92vj) | **Development only** | Pulled in only by the embedded test and dev database, which is excluded from the Vercel function. The production driver (`mongodb@7.9.1` via Mongoose) is **not** in the vulnerable range. **Fixed in Phase 2:** `mongodb-memory-server` moved to `devDependencies` and upgraded to 12.1.0 (driver 7.10.1). `npm audit` for the server now reports **0 vulnerabilities**, and all tests pass on the new version |

Outdated packages: only patch or minor releases within the declared ranges (Mongoose 9.13.6, Vite 8.4.4, axios 1.22.0, and others). `helmet` 9, `unpdf` 3 and `@vercel/functions` 4 are major upgrades and are not applied blindly.

## 7. Fixes Implemented

### Phase 2: critical and high-severity fixes

| Finding | Fix | Files | Regression test |
|---|---|---|---|
| S1 reset tokens and emails in logs | Without SMTP, production logs only the subject ("Email not sent: SMTP is not configured"). The reset link is printed only by a local development server | `services/mailer.ts`, `controllers/authController.ts` | `security.test.ts`: "logs neither the recipient nor the message" |
| S8 reset timing | The reset email is sent after the response (`runInBackground`), so known and unknown emails answer alike | `controllers/authController.ts` | existing reset test |
| S2 cross-user job tampering | Manual imports are stored as **private** jobs (`savePrivateImport`): never merged into shared listings, never merged into by providers, and re-importing a link updates only the user's own copy. Shared-job dedupe (`findDuplicate`) excludes private imports. Identity keys that older versions bound to a manual import are released when a provider finds the same link | `services/jobStore.ts`, `controllers/jobsController.ts` | 4 tests in `security.test.ts` ("manual imports are private…") |
| S9 imports kept after deletion | Account deletion removes the user's private imports (and their identity keys) unless another user still uses them | `services/jobStore.ts` (`removeImportsOf`), `controllers/authController.ts` | "removes private imports, files and records when the account is deleted" |
| B1 stuck searches | `expireStaleSearches` marks searches still `running` 6 minutes after their start as failed (unfinished sources say so) on read, list, delete and the cron. "Is a search running" is now checked in MongoDB, not only in the instance's memory. Searches have a 200 s budget: sources not started in time are reported, so the search finishes inside the 300 s function limit | `services/searchService.ts`, `controllers/searchController.ts`, `services/scheduler.ts` | 2 tests ("searches cut off by the serverless time limit") |
| S3 DNS rebinding, S7 ports and body size | `pinnedFetch` (Node `http`/`https`) connects through `publicOnlyLookup`, which checks every resolved address **at connect time** and connects only to those addresses. Ports are limited to 80, 443, 8080 and 8443. Bodies are decompressed with a cap and read up to 3 MB. Redirects are still re-checked hop by hop | `utils/http.ts`, `services/importService.ts`, `services/linkVerifier.ts` | "checks the address at connect time", "refuses unusual ports". Manually verified against live hosts: a gzip page decodes, and a name resolving to 127.0.0.1 is refused at connect |
| S4 parser resource exhaustion | `inspectDocx` checks the ZIP central directory (at most 1,000 entries, `word/document.xml` present) and **actually inflates** every entry with `maxOutputLength`, against a 40 MB total, so lying size fields do not help. PDFs over 30 pages are refused, and parsing has time limits | `services/resumeParser.ts` | "refuses a DOCX zip bomb", "refuses a ZIP that is not a Word document", "refuses a PDF with more than 30 pages" |
| B6 parser internals leaked | `PARSE_FAILED` no longer returns the parser's message | `services/resumeParser.ts` | "answers 422 … without leaking parser internals" |
| S5 approximate rate limits | `MongoRateLimitStore` (express-rate-limit `Store`, fixed windows, one atomic upsert, TTL clean-up) is used for the auth, account and search limits. It fails open if MongoDB cannot count. New per-account limiter: 10 failed logins per 15 minutes per email | `middleware/security.ts`, `models/RateLimit.ts`, `routes/index.ts` | "counts requests from two app instances together", "counts only failed logins per account" |
| CSRF defence in depth | `checkOrigin`: POST, PUT, PATCH and DELETE with an `Origin` header must match the request's own host or `CLIENT_URL` | `middleware/security.ts`, `app.ts` | "refuses a cross-site Origin…" |
| S6 headers on SPA pages | `vercel.json` `headers`: CSP (`script-src 'self'`, `frame-ancestors 'none'`…), `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS, COOP, immutable caching for hashed assets. The API now sends `Cache-Control: no-store` | `vercel.json`, `server/src/app.ts` | checked on the deployment |
| B3 production mode | `NODE_ENV` defaults to `production` when running on Vercel | `config/env.ts` | |
| B4 cookie lifetime | The cookie `Expires` equals the JWT `exp` | `middleware/auth.ts` | "expires together with the token inside it" |
| U2, U3, U4 missing error states | New `ErrorState` component (message from the API plus a "Try again" button). Dashboard, Results and Search Progress use it. Stale data stays visible on a failed refetch. Search Progress stops polling on errors and has a real "not found" state | `components/ui/index.tsx`, `pages/Dashboard.tsx`, `pages/Results.tsx`, `pages/SearchProgress.tsx` | verified in the browser (API stopped, then restarted, then "Try again") |
| U5 expired sessions | An axios interceptor clears the session on any 401 from a protected endpoint, so the route guard sends the user to login with a toast. A failed session check (server down) now shows an error page instead of pretending the user is logged out | `hooks/useAuth.tsx`, `App.tsx` | browser check |
| B5 onboarding after a search | A finished or failed search refreshes `me`, the search history, matches, the dashboard and notifications | `pages/SearchProgress.tsx` | |
| P3 (part) | Index on `Job.importedBy` | `models/Job.ts` | |
| Dependency | `mongodb-memory-server` 11.4 → 12.1 (dev only) | `server/package.json` | full suite |

## 8. Remaining Risks

See the tables above. They are tracked into the next phases.

## 9. Testing Results

| Command | Baseline (Phase 1) | After Phase 2 |
|---|---|---|
| `npm run typecheck --prefix server` | Pass | Pass |
| `npm run build` (server `tsc` and client `tsc` plus `vite build`) | Pass | Pass |
| `npm test` (Vitest and Supertest, in-memory MongoDB, external keys blanked) | 160 / 160 pass, 5 files | **182 / 182 pass**, 7 files (19 security regression tests, dashboard API assertions, 3 performance and correctness tests) |
| `npm audit` (root, server, client) | Server: 3 critical (dev-only) | **0 vulnerabilities** in all three |
| `server/tests/perf.test.ts` (Phase 4) | | 3 tests pass; timings in section 4 |
| Browser checks (Phase 3, local dev server) | | Every app page at 360 px and 768 px has no horizontal overflow (scripted check of `scrollWidth` and unclipped elements). Visual checks at 1366 px and 390 px. A real search with two free public sources (Remotive, Himalayas) ran end to end. Keyword filter, filter chips, mobile drawer focus and scroll lock all verified |

## 10. Production Readiness (baseline)

The three blockers found in Phase 1 (S1, S2, B1) are fixed and covered by regression tests. Remaining before production-ready:

- **Configure SMTP** (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) on Vercel. Without it, users cannot receive password-reset links (by design they are no longer logged).
- The UX, accessibility and performance work in Phases 3 and 4.
