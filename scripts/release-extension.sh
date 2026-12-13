#!/usr/bin/env bash
# Builds the extension zip for a GitHub release with the same code GET /extension/package uses,
# so the file you attach and the dashboard's Download button are identical. Needs Docker only.
# Usage: scripts/release-extension.sh [version]   (default 1.0.0) -> release/autofill-agent-extension-v<version>.zip
set -euo pipefail

version="${1:-1.0.0}"
cd "$(dirname "$0")/.."
mkdir -p release
out="release/autofill-agent-extension-v${version}.zip"

# The backend image builds extension/ in its first stage and keeps the result in /opt/extension-dist.
docker compose build backend
docker compose run --rm --no-deps -T backend python -c "
import asyncio, sys
from pathlib import Path
from app.services.extension_package import build_package
sys.stdout.buffer.write(asyncio.run(build_package(Path('/opt/extension-dist'))))
" > "$out"

echo "Wrote $out" >&2
