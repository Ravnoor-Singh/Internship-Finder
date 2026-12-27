# Scraping service

A small internal service (FastAPI + [Scrapling](https://github.com/D4Vinci/Scrapling)) that reads internships from job boards that permit it: **Hasjob** and **Python.org jobs**. The Node API is its only client. The app works without it; those two sources are then shown as "Needs configuration".

It uses Scrapling's plain HTTP fetcher with an honest User-Agent. There is no browser, no disguise and no proxy. It obeys `robots.txt`, reads one page a second per site, and keeps each answer for an hour.

## Run locally

```powershell
uv run --directory scraper-service --env-file .env uvicorn app.main:production_app --factory --port 8000
```

`scraper-service/.env` needs one line, `SCRAPLING_SERVICE_TOKEN=...` (at least 24 characters). Put the same token in `server/.env`, with `SCRAPLING_SERVICE_URL=http://127.0.0.1:8000`. To make one:

```powershell
python -c "import secrets; print(secrets.token_hex(32))"
```

Tests use made-up pages and need no internet:

```powershell
uv run --directory scraper-service pytest
```

## API

Everything except `/health` needs `Authorization: Bearer <token>`.

| Route | Purpose |
|---|---|
| `GET /health` | Liveness; reveals nothing else |
| `GET /v1/sources` | The allowlisted sources and their state |
| `POST /v1/scrape/{source}` | Body `{"maxAgeDays": 30, "limit": 100}`. Returns listings, or `ok: false` with an error code: `not_permitted`, `blocked`, `rate_limited`, `timeout`, `unavailable`, `structure_changed` |

It accepts no URLs and no search terms, so it cannot be pointed at another site and never sees user data.

## Deploy

### Render

`render.yaml` in the repository root describes the service (free plan, Singapore).

1. Open <https://dashboard.render.com/blueprint/new?repo=https://github.com/Ravnoor-Singh/Internship-Finder>, sign in and press **Apply**. Render builds the image and generates the token.
2. When the service is live, copy its address (`https://….onrender.com`), and the value of `SCRAPLING_SERVICE_TOKEN` from its **Environment** page.
3. Continue with step 5 below.

### Any other host

Any host that runs a container works (Render, Railway, Fly.io, Google Cloud Run...).

1. Create a web service from this repository with **root directory `scraper-service`** and the **Dockerfile** runtime. 512 MB of memory is enough.
2. Set `SCRAPLING_SERVICE_TOKEN` to a new random token. The host usually sets `PORT` itself.
3. Set the health check path to `/health`.
4. Keep it at **one instance**: the cache and the per-site pause live in memory.
5. In the Vercel project of the web app, set `SCRAPLING_SERVICE_URL` (the service's `https` address) and `SCRAPLING_SERVICE_TOKEN` (the same token) for Production, then redeploy.
6. Open **Job sources** in the app and press **Test connection** on Hasjob and Python.org.

Free plans put an idle service to sleep (Render: after 15 minutes). The first search after that waits about a minute for these two sources; the results of all others are shown meanwhile.

**Change the token:** set the new one on both sides and redeploy both. **Switch off:** remove `SCRAPLING_SERVICE_URL` in Vercel and redeploy.
