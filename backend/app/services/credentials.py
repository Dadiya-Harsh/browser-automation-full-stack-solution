"""Credential CRUD. Passwords are encrypted on the way in and never read back out here."""

import asyncio
import logging
import uuid

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.engine import browser
from app.models import Credential, Workflow
from app.schemas.credentials import CredentialCreate, CredentialRead, CredentialUpdate
from app.services import crypto

logger = logging.getLogger(__name__)

NOT_FOUND_MESSAGE = "Credential not found"
ENCRYPTION_UNAVAILABLE_MESSAGE = "Credential encryption is not configured"


def to_read(credential: Credential) -> CredentialRead:
    return CredentialRead(
        id=credential.id,
        name=credential.name,
        site_url=credential.site_url,
        username=credential.username,
        has_password=bool(credential.password_encrypted),
        has_saved_session=credential.storage_state_path is not None,
        last_used_at=credential.last_used_at,
        created_at=credential.created_at,
    )


def _encrypt_password(password: str, settings: Settings) -> str:
    try:
        return crypto.encrypt(password, settings)
    except crypto.CryptoError as exc:
        logger.error("credential encryption unavailable: %s", exc)
        raise AppError(
            ErrorCode.INTERNAL_ERROR,
            ENCRYPTION_UNAVAILABLE_MESSAGE,
            status.HTTP_500_INTERNAL_SERVER_ERROR,
        ) from exc


async def _get(session: AsyncSession, credential_id: uuid.UUID) -> Credential:
    credential = await session.get(Credential, credential_id)
    if credential is None:
        raise AppError(ErrorCode.NOT_FOUND, NOT_FOUND_MESSAGE, status.HTTP_404_NOT_FOUND)
    return credential


async def list_credentials(session: AsyncSession, params: PageParams) -> Page[CredentialRead]:
    query = select(Credential).order_by(Credential.created_at.desc(), Credential.id)
    page = await paginate(session, query, params)
    return Page(
        items=[to_read(item) for item in page.items],
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


async def create_credential(
    session: AsyncSession, body: CredentialCreate, settings: Settings
) -> CredentialRead:
    credential = Credential(
        name=body.name,
        site_url=body.site_url,
        username=body.username,
        password_encrypted=_encrypt_password(body.password.get_secret_value(), settings),
    )
    session.add(credential)
    await session.commit()
    await session.refresh(credential)
    logger.info("credential created id=%s", credential.id)
    return to_read(credential)


def _apply_update(credential: Credential, body: CredentialUpdate, settings: Settings) -> bool:
    """Apply the changes; True when the saved session must be dropped."""
    changes = body.model_dump(exclude_unset=True, exclude={"password", "clear_session"})
    reset_session = body.clear_session
    if "site_url" in changes and changes["site_url"] != credential.site_url:
        reset_session = True
    if body.password is not None:
        credential.password_encrypted = _encrypt_password(
            body.password.get_secret_value(), settings
        )
        reset_session = True
    for field, value in changes.items():
        setattr(credential, field, value)
    if reset_session:
        credential.storage_state_path = None
    return reset_session


async def _delete_session_file(credential_id: uuid.UUID, settings: Settings) -> None:
    """The DB column already says "no session"; this removes the cookies from disk too."""
    try:
        await asyncio.to_thread(browser.delete_session_file, settings.artifacts_dir, credential_id)
    except OSError:
        logger.error("could not delete saved session file id=%s", credential_id, exc_info=True)
        raise


async def update_credential(
    session: AsyncSession,
    credential_id: uuid.UUID,
    body: CredentialUpdate,
    settings: Settings,
) -> CredentialRead:
    credential = await _get(session, credential_id)
    reset_session = _apply_update(credential, body, settings)
    await session.commit()
    if reset_session:
        await _delete_session_file(credential.id, settings)
    await session.refresh(credential)
    logger.info("credential updated id=%s", credential.id)
    return to_read(credential)


async def delete_credential(session: AsyncSession, credential_id: uuid.UUID, force: bool) -> None:
    credential = await _get(session, credential_id)
    in_use = await session.scalar(
        select(func.count()).select_from(Workflow).where(Workflow.credential_id == credential.id)
    )
    if in_use and not force:
        raise AppError(
            ErrorCode.CONFLICT,
            "Credential is used by a workflow; pass force=true to delete it anyway",
            status.HTTP_409_CONFLICT,
            {"workflow_count": in_use},
        )
    await session.delete(credential)
    await session.commit()
    logger.info("credential deleted id=%s", credential_id)
