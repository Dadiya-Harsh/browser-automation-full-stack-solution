"""Playwright traces hold typed values and form bodies, so secrets are masked first."""

import base64
import binascii
import hashlib
import json
import os
import re
import stat
import zipfile
from collections.abc import AsyncIterator
from pathlib import Path
from urllib.parse import quote, quote_plus

import pytest

from app.engine import artifacts
from app.engine.browser import BrowserPool
from app.engine.step_types import MASK
from tests import portal_helpers as ph

SECRET = 's3cr3t p@ss&w/rd"é'
OTHER_SECRET = "second-secret"


def _variants(secret: str) -> list[str]:
    once = json.dumps(secret)[1:-1]
    return [secret, once, quote(secret, safe=""), quote(secret), quote_plus(secret)]


def _make_trace(path: Path) -> None:
    body = f"password={quote_plus(SECRET)}".encode()
    resource = f"resources/{hashlib.sha1(body).hexdigest()}.dat"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("trace.trace", json.dumps({"type": "input", "value": SECRET}) + "\n")
        archive.writestr(
            "trace.network",
            json.dumps({"url": f"/x?p={quote(SECRET)}", "_file": resource}),
        )
        archive.writestr(resource, body)
        archive.writestr("screencast/frame.jpeg", b"\xff\xd8" + SECRET.encode() + b"\xff\xd9")
        archive.writestr("notes.txt", OTHER_SECRET)


def _entries(path: Path) -> dict[str, bytes]:
    with zipfile.ZipFile(path) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


def test_every_entry_and_encoding_of_a_secret_is_masked(tmp_path: Path) -> None:
    trace = tmp_path / "trace.zip"
    _make_trace(trace)

    artifacts.redact_trace(trace, {SECRET, OTHER_SECRET, ""})

    entries = _entries(trace)
    assert "trace.trace" in entries
    for name, data in entries.items():
        for secret in (SECRET, OTHER_SECRET):
            for form in _variants(secret):
                assert form.encode() not in data, f"{name} holds {form!r}"
    assert MASK.encode() in entries["trace.trace"]
    assert entries["screencast/frame.jpeg"].startswith(b"\xff\xd8")


def test_resources_named_after_their_content_are_renamed_and_references_follow(
    tmp_path: Path,
) -> None:
    trace = tmp_path / "trace.zip"
    _make_trace(trace)

    artifacts.redact_trace(trace, {SECRET})

    entries = _entries(trace)
    referenced = json.loads(entries["trace.network"])["_file"]
    body = entries[referenced]
    assert referenced == f"resources/{hashlib.sha1(body).hexdigest()}.dat"


def test_redaction_is_atomic_private_and_leaves_no_temp_file(tmp_path: Path) -> None:
    trace = tmp_path / "trace.zip"
    _make_trace(trace)

    artifacts.redact_trace(trace, {SECRET})

    assert [p.name for p in tmp_path.iterdir()] == ["trace.zip"]
    assert stat.S_IMODE(os.stat(trace).st_mode) == 0o600


def test_no_secrets_leaves_the_file_untouched(tmp_path: Path) -> None:
    trace = tmp_path / "trace.zip"
    _make_trace(trace)
    before = trace.read_bytes()

    artifacts.redact_trace(trace, set())

    assert trace.read_bytes() == before


def test_a_corrupt_zip_raises_and_keeps_no_temp_file(tmp_path: Path) -> None:
    trace = tmp_path / "trace.zip"
    trace.write_bytes(b"not a zip")

    with pytest.raises(zipfile.BadZipFile):
        artifacts.redact_trace(trace, {SECRET})

    assert [p.name for p in tmp_path.iterdir()] == ["trace.zip"]


FERNET_LIKE = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM="
TOKEN_LIKE = "af_ext_4f9c2b7a1d"


def _embedded_encodings(secret: str, before: bytes, after: bytes) -> list[bytes]:
    raw = before + secret.encode() + after
    return [
        base64.b64encode(raw),
        base64.b64encode(raw).rstrip(b"="),
        base64.urlsafe_b64encode(raw),
        base64.urlsafe_b64encode(raw).rstrip(b"="),
    ]


@pytest.mark.parametrize("secret", [SECRET, FERNET_LIKE, TOKEN_LIKE])
def test_base64_and_hex_encoded_secrets_are_masked_at_any_offset(
    tmp_path: Path, secret: str
) -> None:
    trace = tmp_path / "trace.zip"
    leaks: list[bytes] = []
    with zipfile.ZipFile(trace, "w") as archive:
        for before in range(4):
            for after in range(4):
                for index, encoded in enumerate(
                    _embedded_encodings(secret, b"u" * before, b"x" * after)
                ):
                    leaks.append(encoded)
                    archive.writestr(f"resources/{before}{after}{index}.txt", b"hdr " + encoded)
        archive.writestr(
            "trace.network",
            b"Authorization: Basic " + base64.b64encode(b"admin:" + secret.encode()),
        )
        archive.writestr("hex.txt", binascii.hexlify(secret.encode()))

    artifacts.redact_trace(trace, {secret})

    entries = _entries(trace)
    core = base64.b64encode(secret.encode()).decode().rstrip("=")
    for name, data in entries.items():
        assert core.encode()[: len(core) - 2] not in data, name
    for name, data in entries.items():
        if name.startswith("resources/"):
            before, after = int(name[10]), int(name[11])
            plain = secret.encode()
            # The secret's own characters can never survive in any encoding of the payload.
            assert plain not in data
            assert MASK.encode() in data, f"{name} (before={before}, after={after}) not masked"
    assert binascii.hexlify(secret.encode()) not in entries["hex.txt"]
    assert b"YWRtaW46" in entries["trace.network"]  # "admin:" prefix is kept, secret part is not
    assert MASK.encode() in entries["trace.network"]


def test_short_secrets_get_no_encoded_forms_that_would_corrupt_other_entries(
    tmp_path: Path,
) -> None:
    trace = tmp_path / "trace.zip"
    # Too short to be told apart from unrelated bytes, so only the raw spelling is masked.
    frame = bytes([0xFF, 0xD8]) + b"YWJj 616263" + bytes([0xFF, 0xD9])
    with zipfile.ZipFile(trace, "w") as archive:
        archive.writestr("screencast/frame.jpeg", frame)
    artifacts.redact_trace(trace, {"abc"})
    assert _entries(trace)["screencast/frame.jpeg"] == frame


@pytest.fixture
async def pool() -> AsyncIterator[BrowserPool]:
    ph.require_portal()
    async with BrowserPool() as browser_pool:
        yield browser_pool


@pytest.mark.browser
async def test_a_real_playwright_trace_is_clean_and_still_a_valid_trace(
    pool: BrowserPool, tmp_path: Path
) -> None:
    trace = tmp_path / "trace.zip"
    context = await pool.new_context()
    await context.tracing.start(screenshots=True, snapshots=True)
    page = await context.new_page()
    await page.goto(f"{ph.PORTAL_URL}/login?modal=0")
    await page.fill("#password", SECRET)
    await page.evaluate(
        """secret => Promise.all([
            fetch('/x', {method: 'POST', body: new URLSearchParams({password: secret})}),
            fetch('/x?p=' + encodeURIComponent(secret), {
                method: 'POST', headers: {'content-type': 'application/json'},
                body: JSON.stringify({password: secret})}),
        ]).catch(() => null)""",
        SECRET,
    )
    await context.tracing.stop(path=str(trace))
    await context.close()
    raw = _entries(trace)
    for form in (json.dumps(SECRET, ensure_ascii=False)[1:-1], quote_plus(SECRET)):
        assert any(form.encode() in data for data in raw.values()), f"{form!r}: test is vacuous"

    artifacts.redact_trace(trace, {SECRET})

    entries = ph.trace_entries(str(trace))
    assert "trace.trace" in entries and "trace.network" in entries
    for name, data in entries.items():
        for form in _variants(SECRET):
            assert form.encode() not in data, f"{name} holds {form!r}"
    for line in entries["trace.trace"].splitlines():
        json.loads(line)
    for reference in re.findall(rb'"_file":"([^"]+)"', entries["trace.network"]):
        assert reference.decode() in entries
