"""Zip of the extension's production build, served for download."""

import asyncio
import io
import zipfile
from pathlib import Path

from fastapi import status

from app.core.errors import AppError, ErrorCode

PACKAGE_FILENAME = "autofill-agent-extension.zip"
MANIFEST_NAME = "manifest.json"
NOT_BUILT_MESSAGE = "The extension has not been built; rebuild the backend image"


def _zip_directory(dist_dir: Path) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(dist_dir.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(dist_dir).as_posix())
    return buffer.getvalue()


async def build_package(dist_dir: Path) -> bytes:
    # A build always has a manifest; an empty or missing folder means nothing was built.
    if not (dist_dir / MANIFEST_NAME).is_file():
        raise AppError(ErrorCode.NOT_FOUND, NOT_BUILT_MESSAGE, status.HTTP_404_NOT_FOUND)
    return await asyncio.to_thread(_zip_directory, dist_dir)
