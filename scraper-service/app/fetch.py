"""Polite HTTP access to one allowlisted website, using Scrapling's plain HTTP fetcher."""

import asyncio
import ipaddress
import random
import socket
import time
from collections.abc import Awaitable, Callable, Mapping
from typing import NamedTuple
from urllib.parse import urljoin, urlsplit

from protego import Protego
from scrapling.fetchers import FetcherSession

from .models import SourceFailure

USER_AGENT = "InternshipFinder/1.0 (job-search assistant; respects robots.txt)"
ROBOTS_AGENT = "InternshipFinder"
REQUEST_TIMEOUT_SEC = 10
MAX_BYTES = 3 * 1024 * 1024
MIN_DELAY_SEC = 1.0
MAX_REDIRECTS = 3
NAT64 = ipaddress.ip_network("64:ff9b::/96")  # carries an IPv4 address in its last 32 bits
CHALLENGE_MARKERS = (b"Just a moment...", b"cf-challenge", b"g-recaptcha", b"h-captcha")


class SourceError(Exception):
    def __init__(self, code: str, message: str, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.failure = SourceFailure(code=code, message=message, retryAfterSec=retry_after)


class Page(NamedTuple):
    status: int
    headers: Mapping[str, str]
    body: bytes


async def refuse_private_address(host: str) -> None:
    """Stops a crawl whose allowlisted name points inside our network (loopback, private, link-local, cloud metadata)."""
    # shortcut: the client resolves the name again; fine for a fixed allowlist over verified HTTPS, pin the address if hosts ever become configurable.
    found = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    for *_, address in found:
        ip = ipaddress.ip_address(address[0].split("%")[0])
        if ip in NAT64:
            ip = ipaddress.ip_address(int(ip) & 0xFFFFFFFF)
        ip = getattr(ip, "ipv4_mapped", None) or ip
        if not ip.is_global or ip.is_multicast:
            raise SourceError("blocked", f"{host} points to a non-public address")


Transport = Callable[[str], Awaitable[Page]]


async def scrapling_get(url: str) -> Page:
    """One GET with our own User-Agent: no browser impersonation, no stealth headers, no proxy."""
    await refuse_private_address(urlsplit(url).hostname or "")
    async with FetcherSession(
        impersonate=None,
        stealthy_headers=False,
        follow_redirects=False,
        retries=1,
        timeout=REQUEST_TIMEOUT_SEC,
        headers={"User-Agent": USER_AGENT},
    ) as session:
        r = await session.get(url)
    return Page(r.status, {k.lower(): v for k, v in r.headers.items()}, r.body)


class Site:
    """Every request of one crawl: same host only, robots.txt obeyed, one at a time, spaced out."""

    def __init__(self, host: str, deadline: float, transport: Transport = scrapling_get, delay: float = MIN_DELAY_SEC) -> None:
        self.host = host
        self.deadline = deadline
        self._transport = transport
        self._delay = delay
        self._last = 0.0
        self._robots: Protego | None = None

    def out_of_time(self) -> bool:
        return time.monotonic() >= self.deadline

    def on_site(self, url: str) -> bool:
        u = urlsplit(url)
        return u.scheme == "https" and u.netloc == self.host

    async def _once(self, url: str) -> Page:
        remaining = self.deadline - time.monotonic()
        wait = self._last + self._delay - time.monotonic()
        if remaining <= max(wait, 0):
            raise SourceError("timeout", f"{self.host} took too long")
        if wait > 0:
            await asyncio.sleep(wait)
        try:
            return await asyncio.wait_for(self._transport(url), timeout=min(REQUEST_TIMEOUT_SEC + 2, self.deadline - time.monotonic()))
        except TimeoutError:
            raise SourceError("timeout", f"{self.host} did not answer in time") from None
        except SourceError:
            raise
        except Exception as err:  # curl_cffi raises many transport error types
            kind = "timeout" if "timed out" in str(err).lower() else "unavailable"
            raise SourceError(kind, f"Could not reach {self.host}") from err
        finally:
            self._last = time.monotonic()

    async def _request(self, url: str) -> Page:
        """Follows same-host redirects and retries one transient failure, with backoff and jitter."""
        for _ in range(MAX_REDIRECTS + 1):
            if not self.on_site(url):
                raise SourceError("blocked", f"{self.host} redirected to another site")
            if self._robots and not self._robots.can_fetch(url, ROBOTS_AGENT):
                raise SourceError("not_permitted", f"{self.host}'s robots.txt does not allow this page")
            try:
                page = await self._once(url)
                transient = page.status >= 500 and "cf-mitigated" not in page.headers
            except SourceError as err:
                if err.failure.code == "blocked":
                    raise  # a refusal, not a hiccup
                page, transient = None, True
            if transient:
                backoff = self._delay * random.uniform(1, 2)
                if time.monotonic() + backoff >= self.deadline:
                    raise SourceError("timeout", f"{self.host} took too long")
                await asyncio.sleep(backoff)
                page = await self._once(url)
            location = page.headers.get("location")
            if 300 <= page.status < 400 and location:
                url = urljoin(url, location)
                continue
            return page
        raise SourceError("unavailable", f"{self.host} redirected too many times")

    async def _load_robots(self) -> Protego:
        page = await self._request(f"https://{self.host}/robots.txt")
        if page.status in (401, 403):
            raise SourceError("not_permitted", f"{self.host} refuses automated access")
        if page.status == 429 or page.status >= 500:
            # An unreadable robots.txt is not permission.
            raise SourceError("unavailable", f"{self.host} did not provide its robots.txt (HTTP {page.status})")
        robots = Protego.parse(page.body.decode("utf-8", "replace") if page.status == 200 else "")
        self._delay = max(self._delay, robots.crawl_delay(ROBOTS_AGENT) or 0)
        return robots

    async def get(self, url: str) -> str:
        """The page's HTML, or a classified SourceError. Refusals are never retried or worked around."""
        if self._robots is None:
            self._robots = await self._load_robots()
        page = await self._request(url)
        if page.status == 429:
            retry = page.headers.get("retry-after", "")
            raise SourceError("rate_limited", f"{self.host} asked us to slow down", int(retry) if retry.isdigit() else None)
        challenged = "cf-mitigated" in page.headers or any(m in page.body[:20_000] for m in CHALLENGE_MARKERS)
        if page.status in (401, 403) or challenged:
            raise SourceError("blocked", f"{self.host} blocks automated access or needs a login")
        if page.status != 200:
            raise SourceError("unavailable", f"{self.host} answered HTTP {page.status}")
        # shortcut: size is checked after download (the timeout bounds it); stream if a large site is ever added.
        if len(page.body) > MAX_BYTES:
            raise SourceError("structure_changed", f"{self.host} returned an unexpectedly large page")
        return page.body.decode("utf-8", "replace")
