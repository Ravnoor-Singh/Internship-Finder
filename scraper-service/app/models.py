"""Request and response shapes of the v1 API. Mirrored in server/src/integrations/sources/scrapling.ts."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ErrorCode = Literal[
    "not_permitted",  # robots.txt or the site refuses automated access
    "blocked",  # login wall, challenge page or 401/403: never bypassed
    "rate_limited",
    "timeout",
    "unavailable",  # network failure or 5xx
    "structure_changed",  # the page loaded but no longer looks as expected
]


class ScrapeRequest(BaseModel):
    """No search terms: each source's whole internship list is read once and shared by every caller."""

    model_config = ConfigDict(extra="forbid")

    maxAgeDays: int = Field(default=0, ge=0, le=365, description="0 = any age")
    limit: int = Field(default=50, ge=1, le=100)


class Listing(BaseModel):
    externalId: str = Field(min_length=1, max_length=300)
    title: str = Field(min_length=1, max_length=300)
    company: str = Field(min_length=1, max_length=200)
    companyLogo: str | None = None
    companyUrl: str | None = None
    description: str = Field(default="", max_length=20_000)
    location: str = Field(default="", max_length=300)
    tags: list[str] = Field(default_factory=list, max_length=20)
    postedAt: datetime | None = None
    deadline: datetime | None = None
    applyUrl: str = Field(pattern=r"^https?://[^\s/@]+(/\S*)?$", max_length=2000)


class SourceFailure(BaseModel):
    code: ErrorCode
    message: str
    retryAfterSec: int | None = None


class ScrapeResponse(BaseModel):
    """A failing website is a normal answer (ok = false); HTTP errors mean this service itself failed."""

    source: str
    ok: bool
    cached: bool = False
    checkedAt: datetime | None = None
    partial: bool = False
    jobs: list[Listing] = Field(default_factory=list)
    error: SourceFailure | None = None


class SourceInfo(BaseModel):
    key: str
    name: str
    homepage: str
    access: str
    lastCheckedAt: datetime | None = None
    lastCount: int | None = None
    lastError: SourceFailure | None = None
