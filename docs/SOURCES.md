# Job sources: access decisions

Checked on **28 December 2026** by reading each site's terms, `robots.txt` and developer pages. This is a careful reading by a developer, not legal advice. Terms change, so check again before relying on a decision.

A source is read automatically only when it offers an official API or feed, or when neither its terms nor its `robots.txt` object to automated reading. If a page could not be read or the wording is unclear, the site stays link-only. Nothing here uses logins, cookies, proxies, CAPTCHA solving or browser disguises, and no source costs money.

## Read automatically

| Source | Access | Key | Terms and limits | Cache | Parallel requests | Attribution |
|---|---|---|---|---|---|---|
| Himalayas | Official API, internship and country filters | none | At most 20 listings a page; keep the application link unchanged | 2 h | 3 | Visible link to Himalayas |
| We Work Remotely | Public RSS feeds | none | **Terms page answered 403, so it could not be read in full.** The feeds are published for reuse with attribution | 1 h | per feed | Link to the listing |
| Remotive | Official API | none | About 4 calls a day advised, blocked above 2 a minute; listings are 24 h old | 6 h | 1 | Link back and name |
| Remote OK | Official JSON API | none | Must link back and name Remote OK | 2 h | 1 | Link back and name |
| Simplify | `listings.json` in public GitHub repositories | none | Public files | 6 h | per repository | Link to the employer's page |
| Company boards | Public job-board APIs of Greenhouse, Lever and Ashby | none | Published for showing a company's openings | 6 h | 12 | The company's own application page |
| Hasjob | Scrapling service, public pages | service token | `robots.txt` allows it; the terms have no clause on automated reading | 1 h | 1, one second apart | Link to the post |
| Python.org jobs | Scrapling service, public pages | service token | `robots.txt` allows it; no clause on automated reading | 1 h | 1, one second apart | Link to the post |

The last check, last success, number of results and duration of each source are recorded live on the app's **Job sources** page.

## Search links only

| Site | Why it is not scraped |
|---|---|
| Internshala, LinkedIn, Indeed, Handshake, Wellfound, Welcome to the Jungle, Y Combinator | The terms prohibit automated collection |
| HiringCafe, Startup.jobs, Glassdoor | The site refused our requests (403), so permission could not be confirmed. Treated as prohibited |
| AICTE Internship Portal | Listings come from an address its `robots.txt` disallows, and applying needs a student login |

## Removed

Google Jobs (SerpApi), Adzuna and Jooble were removed because they are paid or quota-limited search APIs. Nothing falls back to them. Jobs they found earlier stay in the database with their original source name.

## Maintaining a scraped source

1. **"Structure changed"** on the Job sources page means the page answered, but listings could not be read. Open the site, compare it with the selectors in `scraper-service/app/sources.py`, update them and the made-up page in `tests/fixtures/`, then run `uv run --directory scraper-service pytest`.
2. **"Not permitted"** means `robots.txt` or the site now refuses us. Do not work around it: remove the source from the allowlist and add search links instead.
3. **"Rate limited"** clears by itself. The service waits as long as the site asks.

## Adding a scraped source

1. Read the terms and `robots.txt`. Stop if either objects, or if a login is needed. Record the decision here with the date.
2. Add a `Source` and its parser to `scraper-service/app/sources.py`, with a small made-up page as a test fixture. Return only what the page says; leave unknown fields empty.
3. Add the same key to `scrapedSources` in `server/src/integrations/sources/scrapling.ts`.
4. Run both test suites, then **Test connection** on the Job sources page.
