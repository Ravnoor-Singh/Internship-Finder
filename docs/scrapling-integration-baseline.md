# Baseline before the platform integration work

State of the app on **28 December 2026** at commit `1220305`, before any change on the `platform-integrations` branch.

## What already existed

| Area | Behaviour |
|---|---|
| Sources read automatically | Himalayas, We Work Remotely, Simplify, Remotive, Remote OK, 34 company boards (Greenhouse, Lever, Ashby), Hasjob and Python.org |
| Sources with search links only | Internshala, LinkedIn, Indeed, Glassdoor, Handshake, AICTE, HiringCafe, Welcome to the Jungle, Wellfound, Y Combinator, Startup.jobs |
| Scraping service | FastAPI and Scrapling, plain HTTP only. Shared secret, fixed list of two sites, `robots.txt` obeyed, one request a second, no caller-supplied URLs |
| Search | Runs in the background. Stored listings show first, then each source as it answers |
| Caching | Shared answers in MongoDB with a lease, so simultaneous searches ask a provider once |
| Paid search APIs | Already removed (Google Jobs through SerpApi, Adzuna, Jooble) |

## Why each link-only source was link-only

It was a decision, not a missing feature: the terms or `robots.txt` object, a login is needed, or permission could not be confirmed. The evidence is in the [compliance matrix](source-compliance-matrix.md).

## Gaps found

1. All link-only sources showed the same "External search" status, without the reason or a link to the rule.
2. Few startup internships outside the US. The default board list was mostly American.
3. The company board source was slow when nothing was cached: descriptions waited for the slowest board.
4. The scraping service trusted DNS. A listed name that pointed at a private address would have been contacted.
5. Searches never contacted restricted sites, but importing a link or checking one could, if `robots.txt` allowed that page.
6. No test proved that restricted sites are never contacted.

## Risks and how they were handled

| Risk | Handling |
|---|---|
| Losing data | No migration and no schema change |
| Breaking saved selections | Source keys are unchanged |
| Overloading employers' boards | One list request per board, at most 15 descriptions, cached for 6 hours |
| Breaking a site's rules | No restricted site was added; tests now enforce it |
