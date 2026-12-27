"""
The allowlist: every website this service may read, and how to read it.

A site is added only after its Terms and robots.txt were checked (docs/source-compliance-matrix.md).
Both boards are small, so each crawl reads the whole list of internships.
"""

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import urljoin, urlsplit

from scrapling.parser import Selector

from .fetch import Site, SourceError
from .models import Listing

MAX_DETAIL_PAGES = 15
INTERN = re.compile(r"\b(intern(ship)?s?|trainee|apprentice(ship)?)\b", re.I)
# The lookbehind keeps long unbroken text linear instead of quadratic.
EMAIL = re.compile(r"(?<![\w.+%-])[\w.+%-]+\s*@\s*[\w-]+(\s*\.\s*[\w-]+)+")


@dataclass(frozen=True)
class Source:
    key: str
    name: str
    host: str
    access: str
    crawl: Callable[[Site], Awaitable[tuple[list[Listing], bool]]]


def clean(text: str | None) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def first(node: Selector, css: str) -> str:
    return clean(node.css(css).get())


def body_text(node: Selector, css: str) -> str:
    """Plain text of an element, without the personal e-mail addresses some posts contain."""
    found = node.css(css)
    if not found:
        return ""
    lines = (clean(line) for line in str(found[0].get_all_text(separator="\n")).splitlines())
    return EMAIL.sub("[e-mail on the original page]", "\n".join(line for line in lines if line))[:20_000]


def when(value: str) -> datetime | None:
    """An ISO date in UTC; a malformed one is unknown, never guessed."""
    try:
        d = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


def web_url(value: str | None) -> str | None:
    return value if value and urlsplit(value).scheme in ("http", "https") else None


async def read_details(site: Site, urls: list[str], parse: Callable[[str, Selector], Listing | None]) -> tuple[list[Listing], bool]:
    """Reads the detail pages within the page and time budget. One bad page never loses the others."""
    jobs: list[Listing] = []
    failures: list[SourceError] = []
    partial = len(urls) > MAX_DETAIL_PAGES
    for url in urls[:MAX_DETAIL_PAGES]:
        if site.out_of_time():
            partial = True
            break
        try:
            job = parse(url, Selector(await site.get(url), url=url))
            if job is None:
                raise SourceError("structure_changed", f"{site.host}'s job page looks different than expected")
            jobs.append(job)
        except (ValueError, OverflowError):  # a field out of range: skip this post, keep the others
            failures.append(SourceError("structure_changed", f"{site.host} has a job post that could not be read"))
        except SourceError as err:
            failures.append(err)
            if err.failure.code in ("rate_limited", "blocked"):
                break  # the site said stop
    if failures and not jobs:
        raise failures[0]
    return jobs, partial or bool(failures)


# ---------- Hasjob: schema.org JobPosting microdata, with its own "Internship" job type ----------


def parse_hasjob(url: str, page: Selector) -> Listing | None:
    title = first(page, '[itemprop="title"]::text')
    company = first(page, '[itemprop="hiringOrganization"] [itemprop="name"]::text')
    if not title or not company:
        return None
    location = clean(", ".join(page.css('[itemprop="jobLocation"] [itemprop="name"]::text').getall()))
    return Listing(
        externalId=urlsplit(url).path.strip("/"),
        title=title[:300],
        company=company[:200],
        description=body_text(page, '[itemprop="description"]'),
        location=(location or first(page, "#post-location::text"))[:300],
        tags=[t for t in [first(page, '[itemprop="occupationalCategory"]::text')] if t],
        postedAt=when(first(page, '[itemprop="datePosted"]::attr(datetime)')),
        deadline=when(first(page, '[itemprop="validThrough"]::attr(datetime)')),
        applyUrl=url,
    )


async def crawl_hasjob(site: Site) -> tuple[list[Listing], bool]:
    start = f"https://{site.host}/?t=intern"
    page = Selector(await site.get(start), url=start)
    if not page.css("#stickie-area"):
        raise SourceError("structure_changed", "Hasjob's list page looks different than expected")
    urls = [urljoin(start, h) for h in page.css("#stickie-area a.stickie::attr(href)").getall()]
    return await read_details(site, [u for u in dict.fromkeys(urls) if site.on_site(u)], parse_hasjob)


# ---------- Python.org Job Board ----------


def parse_pythonorg(url: str, page: Selector) -> Listing | None:
    heading = [clean(t) for t in page.css("h1.listing-company .company-name::text").getall() if clean(t)]
    if len(heading) < 2:
        return None
    links = page.css(".job-description a::attr(href)").getall()
    return Listing(
        externalId=urlsplit(url).path.strip("/").split("/")[-1],
        title=heading[0][:300],
        company=heading[1][:200],
        companyUrl=web_url(links[-1]) if links else None,
        description=body_text(page, ".job-description"),
        location=first(page, ".listing-location a::text")[:300],
        tags=[clean(t) for t in page.css(".listing-job-type a::text").getall()][:20],
        postedAt=when(first(page, ".listing-posted time::attr(datetime)")),
        applyUrl=url,
    )


async def crawl_pythonorg(site: Site) -> tuple[list[Listing], bool]:
    start = f"https://{site.host}/jobs/"
    page = Selector(await site.get(start), url=start)
    rows = page.css(".list-recent-jobs li h2 a[href]")
    if not page.css(".list-recent-jobs"):
        raise SourceError("structure_changed", "Python.org's job list looks different than expected")
    urls = [urljoin(start, a.attrib["href"]) for a in rows if INTERN.search(clean(a.text)) and re.fullmatch(r"/jobs/\d+/", a.attrib["href"])]
    return await read_details(site, [u for u in dict.fromkeys(urls) if site.on_site(u)], parse_pythonorg)


SOURCES: dict[str, Source] = {
    s.key: s
    for s in (
        Source("hasjob", "Hasjob", "hasjob.co", "Public pages; robots.txt allows them and the terms do not restrict automated reading.", crawl_hasjob),
        Source("pythonorg", "Python.org Job Board", "www.python.org", "Public pages; robots.txt allows them and the terms do not restrict automated reading.", crawl_pythonorg),
    )
}
