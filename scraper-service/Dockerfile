# HTTP fetching only: no browser is installed, so 512 MB of memory is enough.
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
WORKDIR /srv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app ./app
RUN useradd --system --no-create-home scraper
USER scraper
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD [".venv/bin/python", "-c", "import os,urllib.request; urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('PORT','8000')}/health\", timeout=4)"]
# One worker: the per-source cache and crawl lock live in its memory.
CMD ["sh", "-c", "exec .venv/bin/uvicorn app.main:production_app --factory --host 0.0.0.0 --port ${PORT:-8000} --no-server-header"]
