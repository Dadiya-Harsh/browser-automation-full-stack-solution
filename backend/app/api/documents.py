import uuid
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Annotated, cast

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.api.deps import get_app_settings, get_current_user, get_db
from app.config import Settings
from app.core.pagination import Page, PageParamsDep
from app.models import User
from app.models.enums import DocStatus, ProfileType
from app.schemas.documents import (
    DocumentAccepted,
    DocumentRead,
    DocumentSummary,
    ExtractAccepted,
    ExtractRequest,
)
from app.services import documents as document_service
from app.services import extraction, storage

router = APIRouter(prefix="/documents", tags=["documents"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]
MAX_SEARCH_LENGTH = 255
READ_CHUNK_BYTES = 1024 * 1024

SessionScope = Callable[[], AbstractAsyncContextManager[AsyncSession]]


def get_session_scope(request: Request) -> SessionScope:
    """Background jobs outlive the request's session, so they open their own."""
    engine = cast(AsyncEngine, request.app.state.engine)

    @asynccontextmanager
    async def scope():  # type: ignore[no-untyped-def]
        async with AsyncSession(engine, expire_on_commit=False) as session:
            yield session

    return scope


SessionScopeDep = Annotated[SessionScope, Depends(get_session_scope)]


async def _read_limited(upload: UploadFile) -> bytes:
    """Read at most one byte over the limit, so an oversized upload is refused early."""
    limit = storage.MAX_UPLOAD_BYTES + 1
    chunks: list[bytes] = []
    total = 0
    while total < limit:
        chunk = await upload.read(min(READ_CHUNK_BYTES, limit - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
    return b"".join(chunks)


async def _extract_in_background(
    scope: SessionScope, document_id: uuid.UUID, settings: Settings
) -> None:
    async with scope() as session:
        await extraction.run_extraction(session, document_id, settings.artifacts_dir)


@router.post("", response_model=DocumentAccepted, status_code=status.HTTP_202_ACCEPTED)
async def upload_document(
    background: BackgroundTasks,
    _user: CurrentUser,
    session: SessionDep,
    settings: SettingsDep,
    scope: SessionScopeDep,
    file: Annotated[UploadFile, File()],
    profile_type_hint: Annotated[ProfileType | None, Form()] = None,
) -> DocumentAccepted:
    data = await _read_limited(file)
    document = await document_service.create_document(
        session, settings.artifacts_dir, file.filename, data, profile_type_hint
    )
    background.add_task(_extract_in_background, scope, document.id, settings)
    return DocumentAccepted.model_validate(document)


@router.get("", response_model=Page[DocumentSummary], status_code=status.HTTP_200_OK)
async def list_documents(
    _user: CurrentUser,
    session: SessionDep,
    params: PageParamsDep,
    status: DocStatus | None = None,  # noqa: A002 - query param name fixed by docs/API.md
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
) -> Page[DocumentSummary]:
    return await document_service.list_documents(session, params, status, q)


@router.get("/{document_id}", response_model=DocumentRead, status_code=status.HTTP_200_OK)
async def read_document(
    document_id: uuid.UUID, _user: CurrentUser, session: SessionDep
) -> DocumentRead:
    return DocumentRead.model_validate(await document_service.get_document(session, document_id))


@router.get("/{document_id}/file", response_model=None, status_code=status.HTTP_200_OK)
async def download_file(
    document_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> FileResponse:
    document = await document_service.get_document(session, document_id)
    path = storage.resolve_path(settings.artifacts_dir, document.storage_path)
    return FileResponse(
        path,
        media_type=document.mime_type,
        filename=document.filename,
        content_disposition_type="inline",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.post(
    "/{document_id}/extract", response_model=ExtractAccepted, status_code=status.HTTP_202_ACCEPTED
)
async def extract_document(
    document_id: uuid.UUID,
    background: BackgroundTasks,
    _user: CurrentUser,
    session: SessionDep,
    settings: SettingsDep,
    scope: SessionScopeDep,
    body: ExtractRequest | None = None,
) -> ExtractAccepted:
    hint = body.profile_type_hint if body else None
    document = await document_service.mark_processing(session, document_id, hint)
    background.add_task(_extract_in_background, scope, document.id, settings)
    return ExtractAccepted.model_validate(document)


@router.delete("/{document_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    document_id: uuid.UUID,
    _user: CurrentUser,
    session: SessionDep,
    settings: SettingsDep,
    force: bool = False,
) -> None:
    await document_service.delete_document(session, settings.artifacts_dir, document_id, force)
