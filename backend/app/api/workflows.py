import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.pagination import Page, PageParamsDep
from app.models import User
from app.schemas.workflows import (
    StepsRead,
    StepsReplace,
    WorkflowCreate,
    WorkflowDetail,
    WorkflowDuplicate,
    WorkflowRead,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowUpdate,
)
from app.services import workflows as workflow_service

router = APIRouter(prefix="/workflows", tags=["workflows"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
MAX_SEARCH_LENGTH = 255


@router.get("", response_model=Page[WorkflowRead], status_code=status.HTTP_200_OK)
async def list_workflows(
    _user: CurrentUser,
    session: SessionDep,
    params: PageParamsDep,
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
    is_active: bool | None = None,
) -> Page[WorkflowRead]:
    return await workflow_service.list_workflows(session, params, q, is_active)


@router.post("", response_model=WorkflowDetail, status_code=status.HTTP_201_CREATED)
async def create_workflow(
    body: WorkflowCreate, _user: CurrentUser, session: SessionDep
) -> WorkflowDetail:
    return await workflow_service.create_workflow(session, body)


@router.get("/{workflow_id}", response_model=WorkflowDetail, status_code=status.HTTP_200_OK)
async def read_workflow(
    workflow_id: uuid.UUID, _user: CurrentUser, session: SessionDep
) -> WorkflowDetail:
    workflow = await workflow_service.get_workflow(session, workflow_id)
    return await workflow_service.to_detail(session, workflow)


@router.patch("/{workflow_id}", response_model=WorkflowRead, status_code=status.HTTP_200_OK)
async def update_workflow(
    workflow_id: uuid.UUID, body: WorkflowUpdate, _user: CurrentUser, session: SessionDep
) -> WorkflowRead:
    return await workflow_service.update_workflow(session, workflow_id, body)


@router.delete("/{workflow_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def delete_workflow(workflow_id: uuid.UUID, _user: CurrentUser, session: SessionDep) -> None:
    await workflow_service.delete_workflow(session, workflow_id)


@router.put("/{workflow_id}/steps", response_model=StepsRead, status_code=status.HTTP_200_OK)
async def replace_steps(
    workflow_id: uuid.UUID, body: StepsReplace, _user: CurrentUser, session: SessionDep
) -> StepsRead:
    return await workflow_service.replace_steps(session, workflow_id, body)


@router.post(
    "/{workflow_id}/duplicate", response_model=WorkflowDetail, status_code=status.HTTP_201_CREATED
)
async def duplicate_workflow(
    workflow_id: uuid.UUID,
    _user: CurrentUser,
    session: SessionDep,
    body: WorkflowDuplicate | None = None,
) -> WorkflowDetail:
    return await workflow_service.duplicate_workflow(
        session, workflow_id, body or WorkflowDuplicate()
    )


@router.post(
    "/{workflow_id}/run", response_model=WorkflowRunResponse, status_code=status.HTTP_202_ACCEPTED
)
async def run_workflow(
    workflow_id: uuid.UUID,
    _user: CurrentUser,
    session: SessionDep,
    body: WorkflowRunRequest | None = None,
) -> WorkflowRunResponse:
    return await workflow_service.queue_run(session, workflow_id, body or WorkflowRunRequest())


@router.post(
    "/{workflow_id}/reset-breaker", response_model=WorkflowRead, status_code=status.HTTP_200_OK
)
async def reset_breaker(
    workflow_id: uuid.UUID, _user: CurrentUser, session: SessionDep
) -> WorkflowRead:
    return await workflow_service.reset_breaker(session, workflow_id)
