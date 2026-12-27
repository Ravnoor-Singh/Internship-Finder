# Search performance report

Measured on **28 December 2026**. Every number comes from a real run. Repeat it with:

```
npm run bench:search --prefix server
```

**Conditions:** one Windows 11 laptop on a home connection, real sources, a throwaway in-memory MongoDB on the same machine, the scraping service running locally, default preferences. One run of each case, so treat the numbers as a guide, not an average. In production the database, the network and a sleeping free scraping service all behave differently.

## Whole searches

| | Empty database and cache | Same search again | Another user, another role |
|---|---|---|---|
| First relevant listing visible | 0.68 s | 0.34 s | 0.31 s |
| First 10 relevant listings visible | 0.68 s | 0.34 s | Only 9 matched |
| Everything finished | 5.0 s | 1.06 s | 0.56 s |
| Listings received | 947 | 947 | 291 |
| Unique listings | 899 | 899 | 272 |
| Duplicates merged | 5.1% | 5.1% | 6.5% |
| Relevant to the user | 15 | 15 | 9 |
| Sources that failed | 0 of 8 | 0 of 8 | 0 of 8 |
| Processor time of the backend | 4.0 s | 1.1 s | 0.6 s |
| Peak memory of the backend process, including test tools | 413 MB | 469 MB | 540 MB |

The scraping service used 95 MB of memory and 1.0 s of processor time, including its start.

## Per source

| Source | Nothing cached | Repeat |
|---|---|---|
| Remotive | 0.19 s | 0.04 s |
| We Work Remotely | 0.37 s | 0.10 s |
| Himalayas | 0.43 s | 0.03 s |
| Simplify | 1.60 s | 0.15 s |
| Python.org jobs (scraped) | 2.34 s | 0.28 s |
| Remote OK | 2.56 s | 0.03 s |
| Hasjob (scraped) | 4.69 s | 0.28 s |
| Company boards (79 employers) | 4.69 s | 0.28 s |

The two scraped sites are slow on purpose: one request a second to each.

**Cache:** repeat searches reuse the stored answers of every source. The app does not record a hit rate over time, so none is given here.

## Company boards

| | Before | Now |
|---|---|---|
| Employers | 34 | 79 |
| Listings kept, no date limit | 257 | 450 |
| Of these, internships | 204 | 368 |

Reading all 79 boards without a date limit, as "Test connection" does, took 355 requests and 11.5 s with no failures. A normal search applies the user's date limit and needs far fewer.

**Greenhouse has a request limit.** A second uncached run directly after that one was refused after 100 requests: 88 of its 257 listings had no description. The app then stops asking and keeps the listings. Descriptions that failed are not cached, so a later search asks again. In normal use answers are cached for 6 hours, so this should be rare.

No before-and-after time is given for this source: the earlier runs did not record refusals, so they are not comparable.

Loading all Greenhouse descriptions in one request per board was tried and rejected: 90 MB instead of 8 MB.

## Compared with the previous release

The last measurement of the previous release took 5.3 s cold, with the first match after 1.7 s, and 1.1 s for a repeat. Reading 45 more employers did not make a search slower in this run. The two measurements used different scripts, so compare them loosely.
