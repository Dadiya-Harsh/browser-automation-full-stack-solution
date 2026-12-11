# syntax=docker/dockerfile:1
# Backend and worker share this image; only the command differs.
ARG PLAYWRIGHT_VERSION
ARG UV_VERSION

FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

FROM mcr.microsoft.com/playwright/python:v${PLAYWRIGHT_VERSION}-noble
COPY --from=uv /uv /usr/local/bin/uv

# Use the image's own Python and put the environment outside /app, so mounting the source over
# /app in development never hides the installed packages.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON=/usr/bin/python3 \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app

# Dependencies first so source edits don't invalidate this layer. --frozen installs exactly uv.lock.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project

COPY . .

# Compose overrides the command and passes --port from BACKEND_PORT.
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0"]
