import logging
import uuid
from http import HTTPStatus
from pathlib import Path

from sqlalchemy import Text, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.models import Document, Profile
from app.models.enums import DocStatus, ProfileType
from app.schemas.documents import DocumentSummary
from app.services import storage

logger = logging.getLogger(__name__)


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def create_document(
    session: AsyncSession,
    root: Path,
    raw_filename: str | None,
    data: bytes,
    hint: ProfileType | None,
) -> Document:
    """Validate, store the file under a generated name, and add a `processing` row."""
    filename = storage.clean_filename(raw_filename)
    kind = storage.validate_upload(filename, data)
    document_id = uuid.uuid4()
    relative = storage.new_relative_path(document_id, kind)
    await storage.save_file(root, relative, data)
    document = Document(
        id=document_id,
        filename=filename,
        mime_type=kind.mime_type,
        size_bytes=len(data),
        storage_path=relative,
        status=DocStatus.PROCESSING,
        profile_type_hint=hint,
    )
    session.add(document)
    try:
        await session.commit()
    except Exception:
        await storage.delete_file(root, relative)
        raise
    await session.refresh(document)
    logger.info("document uploaded", extra={"document_id": str(document.id)})
    return document


async def list_documents(
    session: AsyncSession, params: PageParams, status: DocStatus | None, q: str | None
) -> Page[DocumentSummary]:
    query = select(Document)
    if status is not None:
        query = query.where(Document.status == status)
    if q:
        query = query.where(Document.filename.ilike(f"%{_escape_like(q)}%", escape="\\"))
    page = await paginate(session, query.order_by(Document.created_at.desc(), Document.id), params)
    return Page(
        items=[DocumentSummary.model_validate(item) for item in page.items],
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


async def get_document(session: AsyncSession, document_id: uuid.UUID) -> Document:
    document = await session.get(Document, document_id)
    if document is None:
        raise AppError(ErrorCode.NOT_FOUND, "Document not found", HTTPStatus.NOT_FOUND)
    return document


async def mark_processing(
    session: AsyncSession, document_id: uuid.UUID, hint: ProfileType | None
) -> Document:
    """Reset a document for a new extraction run. A new hint replaces the old one."""
    document = await get_document(session, document_id)
    if hint is not None:
        document.profile_type_hint = hint
    document.status = DocStatus.PROCESSING
    document.error = None
    document.extracted_data = None
    await session.commit()
    await session.refresh(document)
    return document


async def delete_document(
    session: AsyncSession, root: Path, document_id: uuid.UUID, force: bool
) -> None:
    document = await get_document(session, document_id)
    if not force:
        in_use = await session.scalar(
            select(func.count())
            .select_from(Profile)
            .where(
                or_(
                    Profile.source_document_id == document_id,
                    cast(Profile.files, Text).contains(str(document_id)),
                )
            )
        )
        if in_use:
            raise AppError(
                ErrorCode.CONFLICT,
                "A profile still uses this document. Pass force=true to delete it anyway.",
                HTTPStatus.CONFLICT,
                {"profile_count": in_use},
            )
    stored_path = document.storage_path
    await session.delete(document)
    await session.commit()
    await storage.delete_file(root, stored_path)
    logger.info("document deleted", extra={"document_id": str(document_id)})
