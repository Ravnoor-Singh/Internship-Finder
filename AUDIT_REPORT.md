# Internship Finder: Audit Report

Status: **Phase 1 of 5 (repository inspection and baseline)**. This report is updated at the end of every phase.

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository inspection, baseline builds and tests, findings | Done |
| 2 | Critical and high-severity bug and security fixes | Planned |
| 3 | UX/UI redesign, responsiveness, accessibility | Planned |
| 4 | Performance optimization | Planned |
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
| U1 | MEDIUM | All data pages | No `isError` handling in any page (15 pages use `useQuery`, none renders an error). A failed request shows nothing or a misleading empty state | Confirmed |
| U2 | MEDIUM | `pages/Dashboard.tsx` | When `/dashboard` fails, the page renders only the header: no message, no retry | Confirmed |
| U3 | MEDIUM | `pages/Results.tsx` | When `/matches` fails, nothing renders below the toolbar, and the header says "Loading…" forever | Confirmed |
| U4 | MEDIUM | `pages/SearchProgress.tsx` | A network error is shown as "Search not found". A search stuck in `running` polls every 1.5 s forever | Confirmed |
| U5 | MEDIUM | Session expiry | A 401 on any protected request does not return the user to the login page | Confirmed |
| U6 | LOW | `pages/Results.tsx` | The keyword box is uncontrolled: "Clear all filters" empties the URL but leaves the old text in the box. No active-filter chips | Confirmed |
| U7 | LOW | `components/ui` `Field` | Labels are not linked to their inputs (`htmlFor` and `id` are missing). The Modal does not move or trap focus | Confirmed |
| U8 | LOW | Forgot password | On a deployment without email, users are told a link "has been sent" but never get it | Confirmed (no SMTP variables on Vercel) |
| U9 | LOW | Scheduled searches | The hour picker suggests local-time scheduling. On Vercel the cron runs once a day at 06:00 UTC, and times are computed in UTC | Confirmed |

A full page-by-page redesign is planned for Phase 3.

## 2. Bug Audit

| # | Severity | File | Root cause | Impact | Status |
|---|---|---|---|---|---|
| B1 | HIGH | `server/src/services/searchService.ts` | "Search running" is an in-memory `Set` per serverless instance. A search killed at the 300 s function limit (or by a crash) stays `status: running` | Its progress page spins forever. `DELETE /searches/:id` refuses running searches, so the record can never be removed. Another instance does not see the lock, so concurrent searches are possible | Confirmed by code path |
| B2 | MEDIUM | `client/src/pages/*` | Missing error states (see U1 to U4) | Blank pages on API failure | Confirmed |
| B3 | MEDIUM | `server/src/config/env.ts` | `isProd` depends only on `NODE_ENV`. If the runtime does not set it, production protections (Secure cookie, CSP, hidden error details) are off | Weaker cookies and headers | Potential (depends on the Vercel runtime) |
| B4 | LOW | `server/src/middleware/auth.ts` | The cookie `maxAge` is hard-coded to 7 days, independent of `JWT_EXPIRES_IN` | Cookie and token lifetimes can disagree | Confirmed |
| B5 | LOW | `client/src/pages/SearchProgress.tsx` | A completed search does not refresh the `me` onboarding state or the search history | The checklist keeps showing "Run your first search" for up to 60 s | Confirmed |
| B6 | LOW | `server/src/services/resumeParser.ts` | `PARSE_FAILED` returns the parser's raw error message to the client | Leaks internal library messages | Confirmed |

## 3. Security Audit

### Confirmed vulnerabilities

| # | Severity | File | Finding | Impact |
|---|---|---|---|---|
| S1 | HIGH | `server/src/controllers/authController.ts`, `services/mailer.ts` | Without SMTP, `forgotPassword` logs the reset link (a live token) and `sendMail` logs the whole message. The production Vercel project has no SMTP variables | Anyone with log access can take over any account that requests a reset. Email addresses are also written to the logs |
| S2 | HIGH | `server/src/controllers/jobsController.ts` `importSave`, `services/jobStore.ts` | A manual import goes through the shared `upsertJob`. It merges into any existing job with the same URL, provider id or company+title, and it can replace the description, stipend, dates and work mode (or the title and company of another user's import) | Cross-user content tampering: one user can change job data that other users see in their results and reports |
| S3 | MEDIUM | `server/src/utils/http.ts` | DNS rebinding: `assertPublicUrl` resolves the host, then `fetch` resolves it again (already documented in the README) | A hostile domain could point the second lookup at an internal address |
| S4 | MEDIUM | `server/src/services/resumeParser.ts` | DOCX files are unzipped by mammoth without checking the declared uncompressed size or entry count. PDFs have no page limit | A small "zip bomb" DOCX or a huge PDF can exhaust the function's 1 GB memory |
| S5 | MEDIUM | `server/src/middleware/security.ts` | Login, register, reset and search limits are kept in memory per instance. There is no per-account login throttle | Brute force is only roughly limited across Vercel instances |
| S6 | MEDIUM | `vercel.json` | Security headers (CSP, `X-Frame-Options`, `Referrer-Policy`...) come from Helmet, but Vercel serves the SPA's static files directly, so the HTML pages get none of them | Clickjacking and weaker XSS defence on the app pages |
| S7 | LOW | `server/src/utils/http.ts` | User-supplied URLs may use any port, and response bodies are read fully before truncation | Port scanning of public hosts; memory use on very large pages |
| S8 | LOW | `server/src/controllers/authController.ts` | `forgotPassword` sends the email before answering, so known emails answer more slowly | Timing-based account enumeration |
| S9 | LOW | Account deletion | Jobs the user imported manually (their own text) are not deleted with the account | Leftover user-supplied content |

### Checked and found sound

- **Authorization and data isolation.** Every route on resumes, matches, saved jobs, applications, searches, reports and notifications filters by `user`. Job details need a match, save, application or import by the requester (`assertAccess`). No IDOR path was found.
- **JWT.** `HS256` is pinned on sign and verify, the `sub` is validated as an ObjectId, and `tokenVersion` is checked against the database on every request. Logout-all, password change and password reset bump the version. Reset tokens are random (256 bits), stored only as SHA-256 hashes, and expire after 30 minutes.
- **Passwords.** bcrypt with 12 rounds. Login compares against a dummy hash for unknown emails.
- **NoSQL injection.** Zod validates bodies, params and queries. `sanitizeBody` strips `$`, dotted and prototype keys. `strictQuery` is on. Regex input is escaped.
- **CSRF.** The session cookie is `SameSite=Lax` and `HttpOnly`, and the API only parses `application/json`, which a cross-site form cannot send. An `Origin` check is planned as defence in depth.
- **XSS.** No `dangerouslySetInnerHTML` anywhere. Job descriptions are stored and rendered as plain text. Stored links are limited to `http(s)` on the server.
- **Secrets.** No secrets are committed. `.env*` is ignored except `.env.example`. API keys never reach the client. SerpApi cache keys exclude the key. Production secrets are stored as Vercel "sensitive" variables.
- **Cron.** Authenticated with a constant-time comparison of `CRON_SECRET`.
- **CSV export.** Spreadsheet formula injection is neutralised.
- **MongoDB Atlas `0.0.0.0/0`.** This is required because Vercel functions have no fixed egress IPs. The real protection is a strong, least-privilege database user (readWrite on this one database only), TLS (default on Atlas), and rotating the password if it leaks. Static IPs or private networking would need a paid Vercel feature.

## 4. Performance Audit (baseline)

| # | Severity | Finding |
|---|---|---|
| P1 | MEDIUM | `Dashboard` chunk is 421 kB (120 kB gzip), almost all of it Recharts, which is used for one small bar chart |
| P2 | LOW | Main `index` chunk is 424 kB (135 kB gzip). `AuthLayout` is 118 kB because of shared form and validation code |
| P3 | LOW | No index on `Job.importedBy`, which access checks query. Notifications are listed by `user` sorted by date, which the existing `{user, read, createdAt}` index does not serve |
| P4 | LOW | `/dashboard` runs three separate `$lookup` aggregations over the same matches |

Profiling and fixes are planned for Phase 4.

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
| server: `mongodb@7.5.0` via `mongodb-memory-server@11.4.0` | CRITICAL (3 advisories: GHSA-qmhq-mh7j-xr7c, GHSA-77w5-j825-v4qm, GHSA-c5cf-gf4q-92vj) | **Development only** | Pulled in only by the embedded test and dev database, which is excluded from the Vercel function. The production driver (`mongodb@7.9.1` via Mongoose) is **not** in the vulnerable range. Fix: move `mongodb-memory-server` to `devDependencies` and upgrade it to 12.x (major, test-only) in Phase 2 |

Outdated packages: only patch or minor releases within the declared ranges (Mongoose 9.13.6, Vite 8.4.4, axios 1.22.0, and others). `helmet` 9, `unpdf` 3 and `@vercel/functions` 4 are major upgrades and are not applied blindly.

## 7. Fixes Implemented

None yet (Phase 1 is inspection only).

## 8. Remaining Risks

See the tables above. They are tracked into the next phases.

## 9. Testing Results (baseline)

| Command | Result |
|---|---|
| `npm run typecheck --prefix server` | Pass |
| `npm run build` (server `tsc` and client `tsc` plus `vite build`) | Pass |
| `npm test` (Vitest and Supertest, in-memory MongoDB, external keys blanked) | **160 / 160 tests pass**, 5 files |
| `npm audit` (root, server, client) | Root and client: 0. Server: 3 critical in the dev-only `mongodb-memory-server` |

## 10. Production Readiness (baseline)

The app runs in production today. Before calling it production-ready, S1 (reset tokens in the logs), S2 (cross-user job tampering) and B1 (stuck searches) must be fixed. All three are scheduled for Phase 2.
