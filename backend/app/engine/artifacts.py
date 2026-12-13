"""Evidence saved when a step fails: a full-page screenshot and the raw DOM.

Files live in the run's folder under the artifacts directory. The DOM is stored as a file and only
ever served as an attachment. Failing to capture is logged and never hides the step's own error.
"""

import asyncio
import base64
import binascii
import hashlib
import html
import json
import logging
import os
import re
import uuid
import zipfile
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote, quote_plus

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import Page

from app.engine.step_types import MASK
from app.engine.templates import mask_secrets

logger = logging.getLogger(__name__)

SCREENSHOT_TIMEOUT_MS = 15_000
PRIVATE_FILE_MODE = 0o600
MASK_BYTES = MASK.encode("utf-8")
# Playwright names network bodies after the SHA-1 of their content: `resources/<sha1>.<ext>`.
_RESOURCE_ENTRY = re.compile(r"^resources/([0-9a-f]{40})(\.[A-Za-z0-9]+)?$")


@dataclass
class FailureArtifacts:
    screenshot_path: str | None = None
    dom_path: str | None = None


def screenshot_file(run_dir: Path, step_order: int) -> Path:
    return run_dir / f"step-{step_order}-screenshot.png"


def dom_file(run_dir: Path, step_order: int) -> Path:
    return run_dir / f"step-{step_order}-dom.html"


def pruned_file(run_dir: Path, step_order: int, variant: str = "") -> Path:
    """The selector heal's list is the step's main one; other lists get a `variant` suffix."""
    suffix = f"-{variant}" if variant else ""
    return run_dir / f"step-{step_order}-pruned{suffix}.json"


async def save_pruned(
    run_dir: Path,
    step_order: int,
    lines: list[str],
    token_estimate: int,
    secrets: set[str],
    variant: str = "",
) -> str | None:
    """The numbered list the AI saw, in the shape `GET /run-steps/{id}/pruned-dom` returns."""
    path = pruned_file(run_dir, step_order, variant)
    body = {"token_estimate": token_estimate, "element_count": len(lines), "lines": lines}
    try:
        await _write_text(path, mask_secrets(json.dumps(body, ensure_ascii=False), secrets))
    except OSError:
        logger.error("could not save the pruned DOM", exc_info=True)
        return None
    return str(path)


async def _write_text(path: Path, text: str) -> None:
    def write() -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    await asyncio.to_thread(write)


async def _save_screenshot(page: Page, path: Path) -> str | None:
    try:
        await asyncio.to_thread(path.parent.mkdir, parents=True, exist_ok=True)
        await page.screenshot(path=str(path), full_page=True, timeout=SCREENSHOT_TIMEOUT_MS)
    except PlaywrightError:
        logger.error("could not save failure screenshot", exc_info=True)
        return None
    return str(path)


async def _save_dom(page: Page, path: Path, secrets: set[str]) -> str | None:
    try:
        html = await page.content()
        await _write_text(path, mask_secrets(html, secrets))
    except (PlaywrightError, OSError):
        logger.error("could not save failure DOM", exc_info=True)
        return None
    return str(path)


async def capture_failure(
    page: Page,
    run_dir: Path,
    step_order: int,
    *,
    secrets: set[str],
    skip_screenshot: bool,
) -> FailureArtifacts:
    """Screenshot is skipped for credential steps (typed secrets); the DOM is always masked."""
    screenshot = (
        None
        if skip_screenshot
        else await _save_screenshot(page, screenshot_file(run_dir, step_order))
    )
    dom = await _save_dom(page, dom_file(run_dir, step_order), secrets)
    return FailureArtifacts(screenshot, dom)


# Shorter encodings would also match unrelated bytes in screenshots and other binary entries.
MIN_ENCODED_LENGTH = 8
# Characters of a base64 string that depend on bytes before the secret, by its offset in the
# 3-byte group; the end needs the trailing partial group trimmed, see `_base64_forms`.
_BASE64_LEADING_SKIP = {0: 0, 1: 2, 2: 3}
_BASE64_ALPHABETS = (None, b"-_")


def _base64_forms(secret: str) -> set[str]:
    """Base64 spellings of a secret wherever it sits inside a larger encoded value.

    A secret starting at any of the three offsets of a 3-byte group encodes differently, and the
    characters shared with its neighbours change. Only the characters that depend on the secret
    alone are kept, in the standard and URL-safe alphabets, so `user:secret` in a Basic auth
    header or a base64 JSON body is still found. Padding is never part of a form.
    """
    data = secret.encode("utf-8")
    forms: set[str] = set()
    for offset, skip in _BASE64_LEADING_SKIP.items():
        total = offset + len(data)
        trailing = 0 if total % 3 == 0 else 1
        for alphabet in _BASE64_ALPHABETS:
            raw = bytes(offset) + data
            encoded = (
                base64.b64encode(raw)
                if alphabet is None
                else base64.b64encode(raw, altchars=alphabet)
            )
            core = encoded.rstrip(b"=").decode("ascii")
            core = core[skip : len(core) - trailing]
            if len(core) >= MIN_ENCODED_LENGTH:
                forms.add(core)
    return forms


def _hex_forms(secret: str) -> set[str]:
    hexed = binascii.hexlify(secret.encode("utf-8")).decode("ascii")
    return {hexed, hexed.upper()} if len(hexed) >= MIN_ENCODED_LENGTH else set()


def _secret_variants(secrets: Iterable[str]) -> list[bytes]:
    """Every spelling a secret can take in a trace: raw, JSON-escaped (also nested), URL, HTML,
    base64 (standard and URL-safe, at any offset) and hex."""
    forms: set[str] = set()
    for secret in secrets:
        if not secret:
            continue
        once = json.dumps(secret)[1:-1]
        forms.update(
            {
                secret,
                once,
                json.dumps(secret, ensure_ascii=False)[1:-1],
                json.dumps(once)[1:-1],
                quote(secret, safe=""),
                quote(secret),
                quote_plus(secret),
                html.escape(secret),
            }
        )
        forms.update(_base64_forms(secret))
        forms.update(_hex_forms(secret))
    # Longest first so a shorter secret can't leave the tail of a longer one behind.
    return sorted((form.encode("utf-8") for form in forms if form), key=len, reverse=True)


def _redact_bytes(data: bytes, variants: list[bytes]) -> bytes:
    for variant in variants:
        data = data.replace(variant, MASK_BYTES)
    return data


def _resource_renames(source: zipfile.ZipFile, variants: list[bytes]) -> dict[str, str]:
    """Resource files are named by the hash of their content; a redacted body needs a new name."""
    renames: dict[str, str] = {}
    for info in source.infolist():
        match = _RESOURCE_ENTRY.match(info.filename)
        if match is None:
            continue
        data = source.read(info)
        redacted = _redact_bytes(data, variants)
        if redacted != data:
            old = f"{match.group(1)}{match.group(2) or ''}"
            renames[old] = f"{hashlib.sha1(redacted).hexdigest()}{match.group(2) or ''}"
    return renames


def _rewrite_entries(
    source: zipfile.ZipFile, target: zipfile.ZipFile, variants: list[bytes]
) -> None:
    renames = _resource_renames(source, variants)
    written: set[str] = set()
    for info in source.infolist():
        data = _redact_bytes(source.read(info), variants)
        name = info.filename
        for old, new in renames.items():
            data = data.replace(old.encode("utf-8"), new.encode("utf-8"))
            name = name.replace(old, new)
        if name in written:
            continue
        written.add(name)
        entry = zipfile.ZipInfo(name, info.date_time)
        entry.compress_type = zipfile.ZIP_DEFLATED
        target.writestr(entry, data)


def redact_trace(path: Path, secrets: Iterable[str]) -> None:
    """Rewrite a Playwright trace zip with every known secret masked, in every entry.

    Playwright records typed values, form bodies and DOM snapshots, so a trace holds the portal
    password in clear text. The rewrite goes to a private temp file and replaces the original
    atomically. Raises on any problem; the caller must then delete the trace.
    """
    variants = _secret_variants(secrets)
    if not variants:
        return
    temp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, PRIVATE_FILE_MODE)
    try:
        with (
            os.fdopen(fd, "wb") as raw,
            zipfile.ZipFile(path) as source,
            zipfile.ZipFile(raw, "w") as target,
        ):
            _rewrite_entries(source, target, variants)
        temp.replace(path)
    except BaseException:
        temp.unlink(missing_ok=True)
        raise
