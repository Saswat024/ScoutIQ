FROM node:22-bookworm-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim-bookworm AS web
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMEXPR_NUM_THREADS=1 MALLOC_ARENA_MAX=2
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 10001 scoutiq
COPY requirements-runtime.txt ./
RUN python -m pip install --no-cache-dir --only-binary=:all: -r requirements-runtime.txt

FROM web AS models
COPY requirements.txt ./
RUN python -m pip install --no-cache-dir --only-binary=:all: -r requirements.txt
COPY scoutiq/ scoutiq/
COPY data/phase2/ data/phase2/
COPY data/phase3b/ data/phase3b/
COPY data/phase3c/ data/phase3c/
RUN python -m scoutiq.precompute /app/forecasts

FROM web
COPY --from=models /app/forecasts forecasts/
COPY scoutiq/ scoutiq/
COPY data/phase2/ data/phase2/
COPY data/phase3c/ data/phase3c/
COPY data/processed/ data/processed/
COPY --chown=scoutiq:scoutiq data/live/ data/live/
COPY ScoutIQ-2025-26.html ./
COPY --from=ui /ui/dist frontend/dist/
ENV PORT=10000 SCOUTIQ_PRECOMPUTED=/app/forecasts SCOUTIQ_REFRESH=1
USER scoutiq
EXPOSE 10000
CMD ["sh", "-c", "exec python -m uvicorn scoutiq.api:app --host 0.0.0.0 --port \"$PORT\" --workers 1 --no-access-log"]
