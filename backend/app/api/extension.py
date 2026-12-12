import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ExtensionAuth,
    get_app_settings,
    get_current_user,
    get_db,
    get_extension_token,
    require_scope,
)
from app.config import Settings
from app.models import User
from app.models.enums import ProfileType
from app.schemas.extension import (
    ExtensionDocumentList,
    ExtensionMe,
    ExtensionProfileList,
    ExtensionStatus,
    ExtensionTokenInfo,
    ExtensionUser,
    MapRequest,
    MapResponse,
    SaveMappingResultsRequest,
    SaveMappingResultsResponse,
)
from app.services import extension_map, extension_package
from app.services import tokens as tokens_service

router = APIRouter(prefix="/extension", tags=["extension"])

ZIP_MEDIA_TYPE = "application/zip"
MAX_SEARCH_LENGTH = 255


@router.get("/package", response_class=Response, status_code=status.HTTP_200_OK)
async def download_package(
    _user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> Response:
    content = await extension_package.build_package(settings.extension_dist_dir)
    return Response(
        content=content,
        media_type=ZIP_MEDIA_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{extension_package.PACKAGE_FILENAME}"'
        },
    )


@router.get("/status", response_model=ExtensionStatus, status_code=status.HTTP_200_OK)
async def read_status(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> ExtensionStatus:
    return await tokens_service.get_status(session, user)


@router.get("/me", response_model=ExtensionMe, status_code=status.HTTP_200_OK)
async def read_me(auth: Annotated[ExtensionAuth, Depends(get_extension_token)]) -> ExtensionMe:
    return ExtensionMe(
        user=ExtensionUser(id=auth.user.id, email=auth.user.email),
        token=ExtensionTokenInfo(
            id=auth.token.id, name=auth.token.name, scopes=list(auth.token.scopes)
        ),
    )


@router.get("/profiles", response_model=ExtensionProfileList, status_code=status.HTTP_200_OK)
async def list_profiles(
    _auth: Annotated[ExtensionAuth, Depends(require_scope(tokens_service.SCOPE_PROFILES_READ))],
    session: Annotated[AsyncSession, Depends(get_db)],
    type: ProfileType | None = None,  # noqa: A002 - query param name fixed by docs/API.md
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
) -> ExtensionProfileList:
    return await extension_map.list_extension_profiles(session, type, q)


@router.get("/documents", response_model=ExtensionDocumentList, status_code=status.HTTP_200_OK)
async def list_documents(
    _auth: Annotated[ExtensionAuth, Depends(require_scope(tokens_service.SCOPE_DOCUMENTS_READ))],
    session: Annotated[AsyncSession, Depends(get_db)],
    type: ProfileType | None = None,  # noqa: A002 - query param name fixed by docs/API.md
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
) -> ExtensionDocumentList:
    return await extension_map.list_extension_documents(session, type, q)


@router.post("/map", response_model=MapResponse, status_code=status.HTTP_200_OK)
async def map_fields(
    body: MapRequest,
    auth: Annotated[ExtensionAuth, Depends(get_extension_token)],
    session: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> MapResponse:
    return await extension_map.map_form_fields(session, auth, body, settings)


@router.get("/documents/{document_id}/file", response_model=None, status_code=status.HTTP_200_OK)
async def download_document_file(
    document_id: uuid.UUID,
    auth: Annotated[ExtensionAuth, Depends(require_scope(tokens_service.SCOPE_DOCUMENTS_READ))],
    session: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> FileResponse:
    document, path, safe_filename = await extension_map.get_extension_document_for_download(
        session, settings.artifacts_dir, auth.user.id, document_id
    )
    return FileResponse(
        path,
        media_type=document.mime_type,
        filename=safe_filename,
        content_disposition_type="attachment",
        headers={
            "X-Filename": safe_filename,
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post(
    "/mappings", response_model=SaveMappingResultsResponse, status_code=status.HTTP_201_CREATED
)
async def save_mapping_results(
    body: SaveMappingResultsRequest,
    auth: Annotated[ExtensionAuth, Depends(require_scope(tokens_service.SCOPE_MAPPINGS_WRITE))],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> SaveMappingResultsResponse:
    return await extension_map.save_mapping_results(session, auth, body)
