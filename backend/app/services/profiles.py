import logging
import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.models import Document, Profile, Workflow
from app.models.enums import ProfileType
from app.schemas.profiles import ProfileCreate, ProfileRead, ProfileUpdate

logger = logging.getLogger(__name__)

HTTP_NOT_FOUND = 404
HTTP_CONFLICT = 409
HTTP_UNPROCESSABLE = 422


def _not_found() -> AppError:
    return AppError(ErrorCode.NOT_FOUND, "Profile not found", HTTP_NOT_FOUND)


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _require_documents(session: AsyncSession, ids: set[uuid.UUID], field: str) -> None:
    if not ids:
        return
    found = set(await session.scalars(select(Document.id).where(Document.id.in_(ids))))
    missing = ids - found
    if missing:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"{field}: document {sorted(missing)[0]} does not exist",
            HTTP_UNPROCESSABLE,
            {"field": field},
        )


async def list_profiles(
    session: AsyncSession,
    params: PageParams,
    profile_type: ProfileType | None,
    q: str | None,
) -> Page[ProfileRead]:
    query = select(Profile)
    if profile_type is not None:
        query = query.where(Profile.type == profile_type)
    if q:
        query = query.where(Profile.name.ilike(f"%{_escape_like(q)}%", escape="\\"))
    page = await paginate(session, query.order_by(Profile.created_at.desc(), Profile.id), params)
    return Page(
        items=[ProfileRead.model_validate(item) for item in page.items],
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


async def get_profile(session: AsyncSession, profile_id: uuid.UUID) -> Profile:
    profile = await session.get(Profile, profile_id)
    if profile is None:
        raise _not_found()
    return profile


async def create_profile(session: AsyncSession, body: ProfileCreate) -> Profile:
    await _require_documents(session, set(body.files.values()), "files")
    if body.source_document_id is not None:
        await _require_documents(session, {body.source_document_id}, "source_document_id")
    profile = Profile(
        name=body.name,
        type=body.type,
        data=body.data,
        files={key: str(value) for key, value in body.files.items()},
        source_document_id=body.source_document_id,
    )
    session.add(profile)
    await session.commit()
    await session.refresh(profile)
    logger.info("profile created", extra={"profile_id": str(profile.id)})
    return profile


async def update_profile(
    session: AsyncSession, profile_id: uuid.UUID, body: ProfileUpdate
) -> Profile:
    profile = await get_profile(session, profile_id)
    changes: dict[str, Any] = body.model_dump(exclude_unset=True)
    if "files" in changes:
        await _require_documents(session, set(changes["files"].values()), "files")
        changes["files"] = {key: str(value) for key, value in changes["files"].items()}
    for field, value in changes.items():
        setattr(profile, field, value)
    await session.commit()
    await session.refresh(profile)
    logger.info("profile updated", extra={"profile_id": str(profile.id)})
    return profile


async def delete_profile(session: AsyncSession, profile_id: uuid.UUID, force: bool) -> None:
    profile = await get_profile(session, profile_id)
    if not force:
        in_use = await session.scalar(
            select(func.count()).select_from(Workflow).where(Workflow.profile_id == profile_id)
        )
        if in_use:
            raise AppError(
                ErrorCode.CONFLICT,
                "Profile is used by a workflow. Pass force=true to delete it anyway.",
                HTTP_CONFLICT,
                {"workflow_count": in_use},
            )
    await session.delete(profile)
    await session.commit()
    logger.info("profile deleted", extra={"profile_id": str(profile_id)})
