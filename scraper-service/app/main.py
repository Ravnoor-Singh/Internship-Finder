"""
Internal scraping service. Only the Internship Finder backend calls it, with a shared secret.
It never accepts URLs: a caller can only name a source from the allowlist in sources.py.
"""

import asyncio
import json
import logging
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from .fetch import Site, SourceError, Transport, scrapling_get
from .models import Listing, ScrapeRequest, ScrapeResponse, SourceFailure, SourceInfo
from .sources import SOURCES

CACHE_SEC = 3600
FAILURE_PAUSE_SEC = 300
CRAWL_BUDGET_SEC = 25
MAX_BODY_BYTES = 10_000

logging.basicConfig(level=logging.INFO, format="%(message)s")
logging.getLogger("scrapling").setLevel(logging.WARNING)
log = logging.getLogger("scraper")


class SourceState:
    """Last answer of one source. The lock makes simultaneous requests share a single crawl."""

    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self.jobs: list[Listing] = []
        self.partial = False
        self.checked_at: datetime | None = None
        self.failure: SourceFailure | None = None
        self.fresh_until = 0.0


def create_app(token: str, transport: Transport = scrapling_get, delay: float = 1.0) -> FastAPI:
    if len(token) < 24:
        raise RuntimeError("SCRAPLING_SERVICE_TOKEN must be set to a random string of at least 24 characters")
    app = FastAPI(title="Internship Finder scraper", version="1.0.0", docs_url=None, redoc_url=None, openapi_url=None)
    states = {key: SourceState() for key in SOURCES}
    expected = f"Bearer {token}".encode()

    @app.middleware("http")
    async def guard(request: Request, call_next):
        # Checked before the body is read, and for every /v1 route, so none can be left open.
        if request.url.path != "/health":
            if not secrets.compare_digest(request.headers.get("authorization", "").encode(), expected):
                return JSONResponse({"detail": "Unauthorized"}, status_code=401)
            length = request.headers.get("content-length", "")
            if request.method == "POST" and (not length.isdigit() or int(length) > MAX_BODY_BYTES):
                return JSONResponse({"detail": "Body too large"}, status_code=413)
        return await call_next(request)

    async def refresh(key: str, request_id: str) -> None:
        source, state = SOURCES[key], states[key]
        started = time.monotonic()
        site = Site(source.host, started + CRAWL_BUDGET_SEC, transport, delay)
        try:
            state.jobs, state.partial = await source.crawl(site)
            state.failure, pause = None, CACHE_SEC
        except SourceError as err:
            state.jobs, state.partial, state.failure = [], False, err.failure
            pause = max(FAILURE_PAUSE_SEC, min(err.failure.retryAfterSec or 0, CACHE_SEC))
        except Exception:
            # An unexpected page must not make every request crawl the site again.
            log.exception("crawl of %s failed unexpectedly", key)
            state.jobs, state.partial, pause = [], False, FAILURE_PAUSE_SEC
            state.failure = SourceFailure(code="structure_changed", message=f"{source.name} returned something unexpected")
        state.checked_at = datetime.now(timezone.utc)
        state.fresh_until = time.monotonic() + pause
        log.info(json.dumps({"event": "crawl", "source": key, "requestId": request_id, "ok": state.failure is None, "jobs": len(state.jobs), "partial": state.partial, "error": state.failure.code if state.failure else None, "durationMs": round((time.monotonic() - started) * 1000)}))

    @app.get("/health")
    async def health() -> dict[str, bool]:
        return {"ok": True}

    @app.get("/v1/sources")
    async def list_sources() -> list[SourceInfo]:
        return [
            SourceInfo(key=s.key, name=s.name, homepage=f"https://{s.host}/", access=s.access, lastCheckedAt=st.checked_at, lastCount=len(st.jobs) if st.checked_at and not st.failure else None, lastError=st.failure)
            for s, st in ((s, states[s.key]) for s in SOURCES.values())
        ]

    @app.post("/v1/scrape/{source_key}")
    async def scrape(source_key: str, body: ScrapeRequest, request: Request) -> ScrapeResponse:
        if source_key not in SOURCES:
            raise HTTPException(404, "Unknown source")
        given = request.headers.get("x-request-id", "")
        request_id = given if re.fullmatch(r"[\w-]{1,64}", given) else str(uuid.uuid4())
        state = states[source_key]
        async with state.lock:
            cached = time.monotonic() < state.fresh_until
            if not cached:
                await refresh(source_key, request_id)
        now = datetime.now(timezone.utc)
        cutoff = now - timedelta(days=body.maxAgeDays) if body.maxAgeDays else None
        jobs = [j for j in state.jobs if (not cutoff or not j.postedAt or j.postedAt >= cutoff) and (not j.deadline or j.deadline > now)]
        return ScrapeResponse(source=source_key, ok=state.failure is None, cached=cached, checkedAt=state.checked_at, partial=state.partial or len(jobs) > body.limit, jobs=jobs[: body.limit], error=state.failure)

    return app


def production_app() -> FastAPI:
    return create_app(os.environ.get("SCRAPLING_SERVICE_TOKEN", ""))
