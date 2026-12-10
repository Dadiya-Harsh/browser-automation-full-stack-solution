"""PostToolUse hook: format the file Claude just edited.

Reads the hook payload from stdin, formats only that one file, and stays quiet
if the formatter isn't installed. Never blocks Claude: always exits 0.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

PY_EXT = {".py"}
WEB_EXT = {".ts", ".tsx", ".js", ".jsx", ".json", ".css", ".md"}
SKIP_PARTS = {".worktrees", "node_modules", "dist", "build", ".venv", "alembic"}


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0

    file_path = (payload.get("tool_input") or {}).get("file_path")
    if not file_path:
        return 0

    path = Path(file_path)
    if not path.is_file() or SKIP_PARTS.intersection(path.parts):
        return 0

    ext = path.suffix.lower()
    if ext in PY_EXT:
        if shutil.which("ruff"):
            cmd = ["ruff", "format", str(path)]
        elif shutil.which("uvx"):
            cmd = ["uvx", "ruff", "format", str(path)]
        else:
            return 0
    elif ext in WEB_EXT and ".claude" not in path.parts:
        if not shutil.which("npx"):
            return 0
        cmd = ["npx", "--no-install", "prettier", "--write", "--log-level", "warn", str(path)]
    else:
        return 0

    try:
        subprocess.run(cmd, capture_output=True, timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired):
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
