# Source compliance matrix

Checked on **28 December 2026** with plain requests: no login, no bypass, no retry after a refusal. This is a developer's careful reading, not legal advice. Terms change, so check again before relying on a decision.

**The rule:** a site is read automatically only if it offers an official API or feed, or if neither its terms nor its `robots.txt` object. If that could not be confirmed, it stays link-only.

## Read automatically

| Source | Domain | Current integration | Terms checked | robots.txt checked | Permitted method | Decision | Fallback | Checked at |
|---|---|---|---|---|---|---|---|---|
| Himalayas | himalayas.app | JSON API | [API page](https://himalayas.app/api): free to use, keep the application link, show a link to Himalayas | Not needed for the API | API only; scraping the site is prohibited | `official_public_api` | Stored listings | 2026-12-28 |
| Remotive | remotive.com | JSON API | [API page](https://remotive.com/remote-jobs/api): link back and name Remotive, about 4 calls a day | Disallows `/api/`, although the documentation invites API use | API only | `official_public_api` | Stored listings | 2026-12-28 |
| Remote OK | remoteok.com | JSON API | Notice inside the [API answer](https://remoteok.com/api): followed link and name | Not needed for the API | API | `official_public_api` | Stored listings | 2026-12-28 |
| We Work Remotely | weworkremotely.com | RSS feeds | [Feed page](https://weworkremotely.com/remote-job-rss-feed): anyone may use the feeds with attribution. **Seen only as a search summary, because the site answered 403 to us.** The [terms of its separate API](https://weworkremotely.com/api-terms-and-guidelines) forbid storing data; whether that covers the feeds is unclear | Not confirmed | RSS with attribution | `public_feed` | Stored listings | 2026-12-28 |
| Simplify | github.com/SimplifyJobs | `listings.json` files | Public repositories | Not applicable | Public files | `public_feed` | Stored listings | 2026-12-28 |
| Company career boards | boards-api.greenhouse.io, api.lever.co, api.ashbyhq.com | 79 employers' job boards | [Greenhouse](https://developers.greenhouse.io/job-board.html), [Lever](https://github.com/lever/postings-api), [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api): public APIs for showing a company's openings | Not needed for the APIs | API; the apply link is always the employer's own | `official_public_api` | Other boards continue if one fails | 2026-12-28 |
| Hasjob | hasjob.co | Scrapling service | [Terms](https://hasjob.co/tos): no clause on automated reading | [Allows](https://hasjob.co/robots.txt) the pages read | Public pages, one request a second | `permitted_public_scrape` | Stored listings | 2026-12-28 |
| Python.org jobs | python.org | Scrapling service | [Legal page](https://www.python.org/about/legal/): no clause on automated reading | [Allows](https://www.python.org/robots.txt) the pages read | Public pages, one request a second | `permitted_public_scrape` | Stored listings | 2026-12-28 |

## Search links only (never contacted: not in a search, an import or a link check)

| Source | Domain | Current integration | Terms checked | robots.txt checked | Permitted method | Decision | Fallback | Checked at |
|---|---|---|---|---|---|---|---|---|
| Internshala | internshala.com | Search links | [Terms](https://internshala.com/terms): no bots, scripts, data mining or scraping without written consent | [Disallows](https://internshala.com/robots.txt) search, detail and `/api/` pages | None found | `terms_restricted` | Links, manual import | 2026-12-28 |
| LinkedIn | linkedin.com | Search links | [User Agreement](https://www.linkedin.com/legal/user-agreement), effective 3 November 2025: no scripts or crawlers that copy the service | [`Disallow: /`](https://www.linkedin.com/robots.txt) for general crawlers | None found | `terms_restricted` | Links, manual import | 2026-12-28 |
| Indeed | indeed.com | Search links | [Terms](https://www.indeed.com/legal), updated 29 September 2026: no bots or scraping without express written permission | [Disallows](https://www.indeed.com/robots.txt) `?rss` addresses | None; the Publisher API is closed to new developers | `terms_restricted` | Links, manual import | 2026-12-28 |
| Wellfound | wellfound.com | Search links | [Terms](https://wellfound.com/terms): no harvesting or scraping, except by public search engines | [Not decisive](https://wellfound.com/robots.txt) | None found | `terms_restricted` | Links; many employers' own boards | 2026-12-28 |
| Y Combinator, Work at a Startup | ycombinator.com, workatastartup.com | Search links | [Terms](https://www.ycombinator.com/legal/), updated November 2026: no data mining, robots or scraping. We assume they cover Work at a Startup, which answered 406 | [Open](https://www.ycombinator.com/robots.txt), which does not override the terms | None found | `terms_restricted` | Links; many employers' own boards | 2026-12-28 |
| Welcome to the Jungle | welcometothejungle.com | Search links | [Terms](https://www.welcometothejungle.com/en/pages/terms): no software, scripts or robots that scrape or copy the site | [Not decisive](https://www.welcometothejungle.com/robots.txt) | None found | `terms_restricted` | Links, manual import | 2026-12-28 |
| Handshake | joinhandshake.com | Search links | [Terms](https://joinhandshake.com/legal/tos/), updated 22 July 2025: no bulk collection of job descriptions | [Not decisive](https://joinhandshake.com/robots.txt) | None; needs a university account | `login_required` | Links | 2026-12-28 |
| AICTE portal | internship.aicte-india.org | Search link | [Terms](https://internship.aicte-india.org/terms-and-conditions), updated 15 September 2026: silent on listings | [Disallows `/api/`](https://internship.aicte-india.org/robots.txt), which serves the listings | None; ask the portal | `robots_disallowed` | Link | 2026-12-28 |
| HiringCafe | hiringcafe.com, hiring.cafe | Search links | [Terms](https://hiringcafe.com/terms-and-conditions), updated 27 October 2026: personal use only; no copying, republishing or redistributing its material | [Allows](https://hiringcafe.com/robots.txt) `/jobs/`, disallows `/viewjob/` and search pages; the terms still apply | None found; ask the site | `terms_restricted` | Links, manual import | 2026-12-28 |
| Glassdoor | glassdoor.com | Search links | [Terms](https://www.glassdoor.com/about/terms), revised 1 July 2026: no automated agents, scraping or data mining without express written permission | [Disallows](https://www.glassdoor.com/robots.txt) `/jobview/` and paged results | None found; ask the site | `terms_restricted` | Links, manual import | 2026-12-28 |
| Startup.jobs | startup.jobs | Search links | Refused our request (403) | [Does not block](https://startup.jobs/robots.txt) listings; that alone is not permission | Not confirmed; ask the site | `needs_authorization` | Links, manual import | 2026-12-28 |

Welcome to the Jungle's terms were read earlier on 28 December. A second request the same day was refused (403), so it was not repeated.

The app shows each decision, its page and its date under **Check access status** on the Job sources page. After a new check, update this file and `CHECKED_ON` in `server/src/integrations/sources/external.ts` together.

## Employers' own job boards: the permitted route to startup jobs

Many startups that advertise on Y Combinator and Wellfound publish the same openings on their own Greenhouse, Lever or Ashby board. The app reads those boards through their public APIs, names the employer and links to the employer's application page. It takes nothing from Y Combinator or Wellfound.

## Looked at and not added

| Option | Why not |
|---|---|
| Hacker News "Who is hiring?" (official API) | Permitted, but free text with personal email addresses, and only about 8 internship posts in December 2026 |
| SmartRecruiters API | Its API host disallows all crawlers; ask first |
| Recruitee API | Needs a token from each company |
| Search engines as a way into restricted sites | A workaround, not permission |

## Getting a restricted source approved

Ask the site for written permission or partner API access. Then record the permission here, and only after that write an adapter for the method it allows.
