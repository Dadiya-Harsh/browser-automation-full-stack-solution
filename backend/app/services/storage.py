"""Upload validation and file storage under the artifacts directory.

Files are saved under server-generated names. The client's filename is only kept as a label.
"""

import asyncio
import re
import uuid
import zipfile
from dataclasses import dataclass
from http import HTTPStatus
from io import BytesIO
from pathlib import Path

from app.core.errors import AppError, ErrorCode

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_FILENAME_LENGTH = 255
DOCUMENTS_SUBDIR = "documents"

PDF_MIME = "application/pdf"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
CSV_MIME = "text/csv"

PDF_MAGIC = b"%PDF-"
ZIP_MAGIC = b"PK\x03\x04"
# Zip members that identify the Office format, so a renamed .zip is not accepted as .xlsx.
OFFICE_MARKERS = {XLSX_MIME: "xl/workbook.xml", DOCX_MIME: "word/document.xml"}

_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")


@dataclass(frozen=True)
class FileKind:
    extension: str
    mime_type: str


ALLOWED_KINDS: dict[str, FileKind] = {
    ".pdf": FileKind(".pdf", PDF_MIME),
    ".xlsx": FileKind(".xlsx", XLSX_MIME),
    ".docx": FileKind(".docx", DOCX_MIME),
    ".csv": FileKind(".csv", CSV_MIME),
}


def _unsupported(message: str) -> AppError:
    return AppError(ErrorCode.UNSUPPORTED_FILE_TYPE, message, HTTPStatus.UNSUPPORTED_MEDIA_TYPE)


def clean_filename(raw: str | None) -> str:
    """Keep only a display name: no directories, no control characters, bounded length."""
    name = (raw or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = _CONTROL_CHARS.sub("", name).strip()
    if not name:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "file: a filename is required",
            HTTPStatus.UNPROCESSABLE_ENTITY,
            {"field": "file"},
        )
    return name[-MAX_FILENAME_LENGTH:]


def _is_office_zip(data: bytes, marker: str) -> bool:
    if not data.startswith(ZIP_MAGIC):
        return False
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            return marker in archive.namelist()
    except zipfile.BadZipFile:
        return False


def _content_matches(kind: FileKind, data: bytes) -> bool:
    if kind.mime_type == PDF_MIME:
        return data.startswith(PDF_MAGIC)
    if kind.mime_type == CSV_MIME:
        return b"\x00" not in data
    return _is_office_zip(data, OFFICE_MARKERS[kind.mime_type])


def validate_upload(filename: str, data: bytes) -> FileKind:
    """Check size and type from the bytes themselves; the client's content type is ignored."""
    if len(data) > MAX_UPLOAD_BYTES:
        raise AppError(
            ErrorCode.FILE_TOO_LARGE,
            f"File is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB",
            HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
        )
    if not data:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "file: the file is empty",
            HTTPStatus.UNPROCESSABLE_ENTITY,
            {"field": "file"},
        )
    kind = ALLOWED_KINDS.get(Path(filename).suffix.lower())
    if kind is None:
        raise _unsupported("Only PDF, XLSX, CSV and DOCX files are accepted")
    if not _content_matches(kind, data):
        raise _unsupported("The file content does not match its type")
    return kind


def new_relative_path(document_id: uuid.UUID, kind: FileKind) -> str:
    return f"{DOCUMENTS_SUBDIR}/{document_id}{kind.extension}"


def resolve_path(root: Path, relative: str) -> Path:
    """Map a stored path to disk, refusing anything that escapes `root`."""
    base = root.resolve()
    path = (base / relative).resolve()
    if not path.is_relative_to(base):
        raise AppError(ErrorCode.NOT_FOUND, "File not found", HTTPStatus.NOT_FOUND)
    return path


def _write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


async def save_file(root: Path, relative: str, data: bytes) -> None:
    await asyncio.to_thread(_write, resolve_path(root, relative), data)


async def read_file(root: Path, relative: str) -> bytes:
    path = resolve_path(root, relative)
    try:
        return await asyncio.to_thread(path.read_bytes)
    except FileNotFoundError as exc:
        raise AppError(ErrorCode.NOT_FOUND, "File not found", HTTPStatus.NOT_FOUND) from exc


async def delete_file(root: Path, relative: str) -> None:
    path = resolve_path(root, relative)
    await asyncio.to_thread(path.unlink, True)
