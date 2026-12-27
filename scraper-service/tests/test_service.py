"""Everything runs on synthetic pages through a fake transport: no test contacts a real website."""

import asyncio
import time
from datetime import timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from scrapling.parser import Selector

from app import fetch, main, sources
from app.fetch import Page, Site, SourceError
from app.main import create_app

FIXTURES = Path(__file__).parent / "fixtures"
TOKEN = "test-token-test-token-test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
html = lambda name: Page(200, {}, (FIXTURES / name).read_bytes())  # noqa: E731
ROBOTS = Page(200, {}, b"User-agent: *\nDisallow: /admin/\n")
OK_ROUTES = {
    "https://hasjob.co/robots.txt": ROBOTS,
    "https://hasjob.co/?t=intern": html("hasjob_list.html"),
    "https://hasjob.co/acme.example/aaaaa": html("hasjob_detail.html"),
    "https://hasjob.co/globex.example/bbbbb": html("hasjob_detail.html"),
    "https://www.python.org/robots.txt": ROBOTS,
    "https://www.python.org/jobs/": html("pythonorg_list.html"),
    "https://www.python.org/jobs/2/": html("pythonorg_detail.html"),
}


class FakeWeb:
    def __init__(self, routes=None, delay=0.0):
        self.routes, self.delay, self.calls = {**OK_ROUTES, **(routes or {})}, delay, []
        self.active = self.max_active = 0

    async def __call__(self, url):
        self.calls.append(url)
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        await asyncio.sleep(self.delay)
        self.active -= 1
        page = self.routes[url]
        if isinstance(page, Exception):
            raise page
        return page.pop(0) if isinstance(page, list) else page


def client(web):
    return TestClient(create_app(TOKEN, web, delay=0))


def scrape(c, key="hasjob", **body):
    return c.post(f"/v1/scrape/{key}", json=body, headers=AUTH).json()


# ---------- parsers ----------


def test_hasjob_reads_every_field_and_hides_personal_data():
    r = scrape(client(FakeWeb()))
    assert r["ok"] and not r["cached"] and len(r["jobs"]) == 2  # duplicate and off-site links dropped
    job = r["jobs"][0]
    assert (job["title"], job["company"], job["location"]) == ("Backend Engineer Intern", "Acme Labs", "Madhya Pradesh, India")
    assert job["applyUrl"] == "https://hasjob.co/acme.example/aaaaa"
    assert job["postedAt"].startswith("2026-12-26T07:26:25") and job["deadline"].startswith("2027-01-25")
    assert "Stipend: Rs 12,000/month" in job["description"]
    for hidden in ("jane.doe", "alert(1)", "<p>", "Some Person"):
        assert hidden not in job["description"]


def test_pythonorg_keeps_only_internships():
    web = FakeWeb()
    r = scrape(client(web), "pythonorg")
    assert [j["title"] for j in r["jobs"]] == ["Software Developer Intern (Python)"]
    job = r["jobs"][0]
    assert (job["company"], job["location"], job["companyUrl"], job["deadline"]) == ("Initech Pvt Ltd", "Hyderabad, Telangana, India", "https://initech.example/careers", None)
    assert "hr@" not in job["description"].replace(" ", "").replace("\n", "")
    assert "https://www.python.org/jobs/3/" not in web.calls  # "Internal" is not "intern"


def test_missing_and_malformed_fields_are_left_empty():
    page = Selector('<h1 itemprop="title">Intern</h1><i itemprop="hiringOrganization"><b itemprop="name">Co</b></i><time itemprop="datePosted" datetime="soon"></time>')
    job = sources.parse_hasjob("https://hasjob.co/a/b", page)
    assert (job.postedAt, job.deadline, job.location, job.description) == (None, None, "", "")
    assert sources.parse_hasjob("https://hasjob.co/a/b", Selector("<h1>Something else</h1>")) is None
    assert sources.when("2026-01-02T00:00:00").tzinfo == timezone.utc


@pytest.mark.parametrize("change", [{"applyUrl": u} for u in ("javascript:alert(1)", "/jobs/1", "https://", "ftp://hasjob.co/1", "https://user@hasjob.co/1", "")] + [{"externalId": ""}, {"title": ""}, {"company": ""}])
def test_a_listing_needs_an_id_title_company_and_web_link(change):
    good = {"externalId": "1", "title": "Intern", "company": "Co", "applyUrl": "https://hasjob.co/co/1?a=b"}
    assert sources.Listing(**good)
    with pytest.raises(ValueError):
        sources.Listing(**{**good, **change})


# ---------- refusals and failures ----------


@pytest.mark.parametrize(
    "routes, code",
    [
        ({"https://hasjob.co/robots.txt": Page(200, {}, b"User-agent: *\nDisallow: /")}, "not_permitted"),
        ({"https://hasjob.co/robots.txt": Page(403, {}, b"")}, "not_permitted"),
        ({"https://hasjob.co/robots.txt": Page(503, {}, b"")}, "unavailable"),
        ({"https://hasjob.co/?t=intern": Page(403, {}, b"")}, "blocked"),
        ({"https://hasjob.co/?t=intern": Page(200, {}, b"<title>Just a moment...</title>")}, "blocked"),
        ({"https://hasjob.co/?t=intern": Page(302, {"location": "http://169.254.169.254/latest"}, b"")}, "blocked"),
        ({"https://hasjob.co/?t=intern": Page(302, {"location": "https://hasjob.co.evil.example/"}, b"")}, "blocked"),
        ({"https://hasjob.co/?t=intern": Page(429, {"retry-after": "900"}, b"")}, "rate_limited"),
        ({"https://hasjob.co/?t=intern": Page(200, {}, b"<html>redesigned</html>")}, "structure_changed"),
        ({"https://hasjob.co/?t=intern": Page(200, {}, b"x" * (fetch.MAX_BYTES + 1))}, "structure_changed"),
        ({"https://hasjob.co/?t=intern": Page(302, {"location": "https://[bad"}, b"")}, "structure_changed"),
        ({"https://hasjob.co/?t=intern": Page(302, {"location": "/admin/jobs"}, b"")}, "not_permitted"),
        ({"https://hasjob.co/?t=intern": OSError("connection reset")}, "unavailable"),
        ({"https://hasjob.co/acme.example/aaaaa": Page(200, {}, b"<p>?</p>"), "https://hasjob.co/globex.example/bbbbb": Page(404, {}, b"")}, "structure_changed"),
    ],
)
def test_failures_are_classified_and_not_hammered(routes, code):
    web = FakeWeb(routes)
    c = client(web)
    r = scrape(c)
    assert (r["ok"], r["jobs"], r["error"]["code"]) == (False, [], code)
    if code in ("blocked", "not_permitted", "rate_limited"):
        assert len(web.calls) == len(set(web.calls))  # a refusal is never retried
    calls = len(web.calls)
    assert scrape(c)["cached"] and len(web.calls) == calls  # paused after a failure


@pytest.mark.parametrize(
    "address, public",
    [("127.0.0.1", False), ("10.0.0.5", False), ("192.168.1.1", False), ("169.254.169.254", False), ("100.64.0.1", False), ("0.0.0.0", False), ("::1", False), ("fe80::1%eth0", False), ("fd00::1", False), ("::ffff:10.0.0.5", False), ("64:ff9b::a9fe:a9fe", False), ("64:ff9b::9765:df", True), ("151.101.0.223", True), ("2a04:4e42::223", True)],
)
def test_a_name_pointing_inside_our_network_is_never_contacted(monkeypatch, address, public):
    opened = []

    class Session:
        def __init__(self, **options):
            opened.append(options)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            pass

        async def get(self, url):
            return SimpleNamespace(status=200, headers={"Server": "x"}, body=b"ok")

    async def run():
        async def resolve(host, port, **_):
            return [(0, 0, 0, "", ("151.101.0.223", port)), (0, 0, 0, "", (address, port))]

        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
        return await fetch.scrapling_get("https://hasjob.co/")

    monkeypatch.setattr(fetch, "FetcherSession", Session)
    if public:
        assert asyncio.run(run()).body == b"ok"
        # Polite and recognisable: our own name, no disguise, no proxy.
        assert opened[0]["headers"]["User-Agent"].startswith("InternshipFinder/") and opened[0]["impersonate"] is None
        assert opened[0]["stealthy_headers"] is False and "proxy" not in opened[0]
    else:
        with pytest.raises(SourceError) as err:
            asyncio.run(run())
        assert err.value.failure.code == "blocked" and not opened


def test_a_private_address_is_refused_at_once_not_retried():
    web = FakeWeb({"https://hasjob.co/robots.txt": SourceError("blocked", "hasjob.co points to a non-public address")})
    assert scrape(client(web))["error"]["code"] == "blocked" and len(web.calls) == 1


def test_a_transient_error_is_retried_once():
    web = FakeWeb({"https://hasjob.co/?t=intern": [Page(502, {}, b""), html("hasjob_list.html")]})
    assert scrape(client(web))["ok"]


@pytest.mark.parametrize("bad", [Page(404, {}, b""), Page(200, {}, html("hasjob_detail.html").body.replace(b"2026-12-26T07:26:25.843423+00:00", b"0001-01-01T00:00:00+05:00"))])
def test_one_broken_job_page_keeps_the_others(bad):
    r = scrape(client(FakeWeb({"https://hasjob.co/globex.example/bbbbb": bad})))
    assert r["ok"] and r["partial"] and len(r["jobs"]) == 1


def test_a_huge_crawl_delay_fails_fast_instead_of_blocking_the_source():
    web = FakeWeb({"https://hasjob.co/robots.txt": Page(200, {}, b"User-agent: *\nCrawl-delay: 600")})
    started = time.monotonic()
    assert scrape(client(web))["error"]["code"] == "timeout"
    assert time.monotonic() - started < 2


def test_long_unbroken_text_is_cleaned_quickly():
    page = Selector(f"<div class=d>{'a' * 60_000}</div>")
    started = time.monotonic()
    sources.body_text(page, ".d")
    assert time.monotonic() - started < 1


# ---------- budgets, sharing, filters ----------


def test_page_budget(monkeypatch):
    monkeypatch.setattr(sources, "MAX_DETAIL_PAGES", 1)
    r = scrape(client(FakeWeb()))
    assert len(r["jobs"]) == 1 and r["partial"]


def test_time_budget(monkeypatch):
    monkeypatch.setattr(main, "CRAWL_BUDGET_SEC", 0.25)
    started = time.monotonic()
    r = scrape(client(FakeWeb(delay=0.1)))
    assert time.monotonic() - started < 1
    assert r["partial"] or not r["ok"]


def test_requests_to_a_site_are_spaced_out():
    async def run():
        web = FakeWeb()
        site = Site("hasjob.co", time.monotonic() + 5, web, delay=0.1)
        started = time.monotonic()
        await site.get("https://hasjob.co/?t=intern")
        assert time.monotonic() - started >= 0.09
        with pytest.raises(SourceError):
            await site.get("https://hasjob.co/admin/")

    asyncio.run(run())


def test_simultaneous_requests_share_one_crawl():
    web = FakeWeb(delay=0.02)
    app = create_app(TOKEN, web, delay=0)

    async def run():
        import httpx

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", headers=AUTH) as c:
            return await asyncio.gather(*(c.post("/v1/scrape/hasjob", json={}) for _ in range(5)))

    results = [r.json() for r in asyncio.run(run())]
    assert all(r["ok"] for r in results) and [r["cached"] for r in results].count(False) == 1
    assert web.calls.count("https://hasjob.co/?t=intern") == 1 and web.max_active == 1


def test_age_and_limit_filters():
    c = client(FakeWeb())
    limited = scrape(c, limit=1)
    assert len(limited["jobs"]) == 1 and limited["partial"]
    assert scrape(c, "pythonorg", maxAgeDays=1)["jobs"] == []


# ---------- authentication and input ----------


def test_only_the_backend_gets_in():
    web = FakeWeb()
    c = client(web)
    assert c.get("/health").json() == {"ok": True}
    for headers in ({}, {"Authorization": "Bearer nope"}, {"Authorization": TOKEN}):
        assert c.post("/v1/scrape/hasjob", json={}, headers=headers).status_code == 401
        assert c.get("/v1/sources", headers=headers).status_code == 401
    assert web.calls == []
    with pytest.raises(RuntimeError):
        create_app("short")


@pytest.mark.parametrize("key", ["internshala", "linkedin", "indeed", "glassdoor", "hiringcafe", "wellfound", "ycombinator", "welcometothejungle", "handshake", "aicte", "startupjobs"])
def test_restricted_sites_are_not_scrapable_at_all(key):
    web = FakeWeb()
    assert client(web).post(f"/v1/scrape/{key}", json={}, headers=AUTH).status_code == 404
    assert web.calls == [] and {s.host for s in sources.SOURCES.values()} == {"hasjob.co", "www.python.org"}


def test_input_is_validated():
    c = client(FakeWeb())
    post = lambda path, **kw: c.post(path, headers=AUTH, **kw).status_code  # noqa: E731
    assert post("/v1/scrape/linkedin", json={}) == 404
    assert post("/v1/scrape/hasjob", json={"url": "http://localhost"}) == 422
    assert post("/v1/scrape/hasjob", json={"limit": 1000}) == 422
    assert post("/v1/scrape/hasjob", content=b"x" * (main.MAX_BODY_BYTES + 1)) == 413


def test_sources_report_real_checks_only():
    c = client(FakeWeb({"https://www.python.org/jobs/": Page(403, {}, b"")}))
    before = {s["key"]: s for s in c.get("/v1/sources", headers=AUTH).json()}
    assert before["hasjob"]["lastCheckedAt"] is None
    scrape(c)
    scrape(c, "pythonorg")
    after = {s["key"]: s for s in c.get("/v1/sources", headers=AUTH).json()}
    assert after["hasjob"]["lastCount"] == 2 and after["pythonorg"]["lastError"]["code"] == "blocked"
