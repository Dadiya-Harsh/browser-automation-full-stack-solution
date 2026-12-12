# syntax=docker/dockerfile:1
# Backend and worker share this image; only the command differs.
ARG PLAYWRIGHT_VERSION
ARG UV_VERSION
ARG NODE_VERSION

FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

# Builds the extension so GET /extension/package can zip it. The `extension` build context is
# the repo's extension/ folder (additional_contexts in docker-compose.yml); node_modules is never
# copied from the host.
FROM node:${NODE_VERSION}-alpine AS extension-build
WORKDIR /extension
COPY --from=extension package.json package-lock.json ./
RUN npm ci
COPY --from=extension manifest.json tsconfig.json vite.config.ts ./
COPY --from=extension src ./src
RUN npm run build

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

# Live takeover (worker only, but one image): a virtual display (Xvfb), a VNC server on it
# (x11vnc, run twice: read-write and view-only) and noVNC + websockify to reach it from a browser.
# Versions are pinned to the noble archive; bump them together with the base image.
ARG XVFB_VERSION=2:21.1.12-1ubuntu1.9
ARG X11VNC_VERSION=0.9.16-10
ARG NOVNC_VERSION=1:1.3.0-2
ARG WEBSOCKIFY_VERSION=0.10.0+dfsg1-5build2
RUN apt-get update     && apt-get install -y --no-install-recommends         xvfb=${XVFB_VERSION} x11vnc=${X11VNC_VERSION}         novnc=${NOVNC_VERSION} websockify=${WEBSOCKIFY_VERSION}     && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first so source edits don't invalidate this layer. --frozen installs exactly uv.lock.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project

COPY . .

# Outside /app so mounting the source over /app in development keeps the build.
COPY --from=extension-build /extension/dist /opt/extension-dist

# Compose overrides the command and passes --port from BACKEND_PORT.
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0"]
