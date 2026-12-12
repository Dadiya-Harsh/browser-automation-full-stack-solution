import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_current_user, get_db
from app.config import Settings
from app.core.pagination import Page, PageParamsDep
from app.models import User
from app.models.enums import RunTrigger
from app.schemas.heals import PrunedDomRead
from app.schemas.runs import (
    DownloadList,
    LiveTicket,
    ResumeRequest,
    RunDetail,
    RunRead,
    RunStepDetail,
)
from app.services import runs as run_service
from app.services import takeover as takeover_service

router = APIRouter(tags=["runs"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]
MAX_SEARCH_LENGTH = 255
NOSNIFF = {"X-Content-Type-Options": "nosniff"}
# A snapshot is attacker-controlled page HTML: the sandbox CSP stops scripts even if it is opened.
DOM_HEADERS = {**NOSNIFF, "Content-Security-Policy": "sandbox; default-src 'none'"}
ZIP_MIME = "application/zip"
PNG_MIME = "image/png"
HTML_MIME = "text/html"
BINARY_MIME = "application/octet-stream"


@router.get("/runs", response_model=Page[RunRead], status_code=status.HTTP_200_OK)
async def list_runs(
    _user: CurrentUser,
    session: SessionDep,
    params: PageParamsDep,
    run_status: Annotated[str | None, Query(alias="status", max_length=MAX_SEARCH_LENGTH)] = None,
    workflow_id: uuid.UUID | None = None,
    trigger: RunTrigger | None = None,
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
) -> Page[RunRead]:
    return await run_service.list_runs(
        session,
        params,
        statuses=run_service.parse_statuses(run_status),
        workflow_id=workflow_id,
        trigger=trigger,
        date_from=date_from,
        date_to=date_to,
        q=q,
    )


@router.get("/runs/{run_id}", response_model=RunDetail, status_code=status.HTTP_200_OK)
async def read_run(run_id: uuid.UUID, _user: CurrentUser, session: SessionDep) -> RunDetail:
    return await run_service.to_detail(session, await run_service.get_run(session, run_id))


@router.post("/runs/{run_id}/cancel", response_model=RunDetail, status_code=status.HTTP_200_OK)
async def cancel_run(run_id: uuid.UUID, _user: CurrentUser, session: SessionDep) -> RunDetail:
    return await run_service.cancel_run(session, run_id)


@router.post("/runs/{run_id}/takeover", response_model=RunDetail, status_code=status.HTTP_200_OK)
async def start_takeover(run_id: uuid.UUID, _user: CurrentUser, session: SessionDep) -> RunDetail:
    return await takeover_service.start_takeover(session, run_id)


@router.post("/runs/{run_id}/resume", response_model=RunDetail, status_code=status.HTTP_200_OK)
async def resume_run(
    run_id: uuid.UUID, body: ResumeRequest, _user: CurrentUser, session: SessionDep
) -> RunDetail:
    return await takeover_service.resume_run(session, run_id, body)


@router.get("/runs/{run_id}/live", response_model=LiveTicket, status_code=status.HTTP_200_OK)
async def live_view_ticket(
    run_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> LiveTicket:
    return await takeover_service.issue_live_ticket(session, run_id, settings)


@router.get("/runs/{run_id}/trace", response_model=None, status_code=status.HTTP_200_OK)
async def download_trace(
    run_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> FileResponse:
    path, filename = await run_service.trace_file(session, settings.artifacts_dir, run_id)
    return FileResponse(
        path,
        media_type=ZIP_MIME,
        filename=filename,
        content_disposition_type="attachment",
        headers=NOSNIFF,
    )


@router.get("/runs/{run_id}/downloads", response_model=DownloadList, status_code=status.HTTP_200_OK)
async def list_downloads(
    run_id: uuid.UUID, _user: CurrentUser, session: SessionDep
) -> DownloadList:
    return await run_service.list_downloads(session, run_id)


@router.get(
    "/runs/{run_id}/downloads/{file_id}", response_model=None, status_code=status.HTTP_200_OK
)
async def download_run_file(
    run_id: uuid.UUID,
    file_id: uuid.UUID,
    _user: CurrentUser,
    session: SessionDep,
    settings: SettingsDep,
) -> FileResponse:
    path, filename = await run_service.download_file(
        session, settings.artifacts_dir, run_id, file_id
    )
    return FileResponse(
        path,
        media_type=BINARY_MIME,
        filename=filename,
        content_disposition_type="attachment",
        headers=NOSNIFF,
    )


@router.get("/run-steps/{step_id}", response_model=RunStepDetail, status_code=status.HTTP_200_OK)
async def read_run_step(
    step_id: uuid.UUID, _user: CurrentUser, session: SessionDep
) -> RunStepDetail:
    return await run_service.get_step_detail(session, step_id)


@router.get(
    "/run-steps/{step_id}/pruned-dom",
    response_model=PrunedDomRead,
    status_code=status.HTTP_200_OK,
)
async def read_pruned_dom(
    step_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> PrunedDomRead:
    return await run_service.pruned_dom(session, settings.artifacts_dir, step_id)


@router.get("/run-steps/{step_id}/screenshot", response_model=None, status_code=status.HTTP_200_OK)
async def read_screenshot(
    step_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> FileResponse:
    path = await run_service.screenshot_file(session, settings.artifacts_dir, step_id)
    return FileResponse(path, media_type=PNG_MIME, headers=NOSNIFF)


@router.get("/run-steps/{step_id}/dom", response_model=None, status_code=status.HTTP_200_OK)
async def download_dom(
    step_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> FileResponse:
    path = await run_service.dom_file(session, settings.artifacts_dir, step_id)
    return FileResponse(
        path,
        media_type=HTML_MIME,
        filename=f"run-step-{step_id}.html",
        content_disposition_type="attachment",
        headers=DOM_HEADERS,
    )
