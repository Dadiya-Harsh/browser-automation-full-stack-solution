"""Dashboard mapping logs: paginated list and detail views."""

import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.models import ApiToken, Document, ExtensionMapping, Profile
from app.models.enums import MappingSourceType
from app.schemas.extraction import Confidence
from app.schemas.mappings import (
    MappingFieldDetail,
    MappingLogDetail,
    MappingLogSummary,
    MappingLogSummaryCounts,
    MappingMethod,
    MappingResultStatus,
    MappingSource,
)
from app.services.field_matcher import looks_like_password


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _start_of_day(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=UTC)


def _summarize_results(mapping: ExtensionMapping) -> MappingLogSummaryCounts:
    filled = 0
    failed = 0
    skipped = 0
    edited = 0
    for item in mapping.results:
        res = item.get("result")
        if res == MappingResultStatus.FILLED.value:
            filled += 1
        elif res == MappingResultStatus.FAILED.value:
            failed += 1
        elif res == MappingResultStatus.SKIPPED.value:
            skipped += 1
        if item.get("edited") is True:
            edited += 1
    return MappingLogSummaryCounts(
        total=len(mapping.fields),
        filled=filled,
        failed=failed,
        skipped=skipped,
        edited=edited,
    )


async def _resolve_lookups(
    session: AsyncSession, rows: list[ExtensionMapping]
) -> tuple[dict[uuid.UUID, str], dict[uuid.UUID, str], dict[uuid.UUID, str]]:
    profile_ids = {r.source_id for r in rows if r.source_type == MappingSourceType.PROFILE}
    doc_ids = {r.source_id for r in rows if r.source_type == MappingSourceType.DOCUMENT}
    token_ids = {r.token_id for r in rows if r.token_id is not None}

    profiles: dict[uuid.UUID, str] = {}
    if profile_ids:
        profiles = dict(
            (
                await session.execute(
                    select(Profile.id, Profile.name).where(Profile.id.in_(profile_ids))
                )
            )
            .tuples()
            .all()
        )
    documents: dict[uuid.UUID, str] = {}
    if doc_ids:
        documents = dict(
            (
                await session.execute(
                    select(Document.id, Document.filename).where(Document.id.in_(doc_ids))
                )
            )
            .tuples()
            .all()
        )
    tokens: dict[uuid.UUID, str] = {}
    if token_ids:
        tokens = dict(
            (
                await session.execute(
                    select(ApiToken.id, ApiToken.name).where(ApiToken.id.in_(token_ids))
                )
            )
            .tuples()
            .all()
        )
    return profiles, documents, tokens


def _to_summary(
    row: ExtensionMapping,
    profiles: dict[uuid.UUID, str],
    documents: dict[uuid.UUID, str],
    tokens: dict[uuid.UUID, str],
) -> MappingLogSummary:
    if row.source_type == MappingSourceType.PROFILE:
        source_name = profiles.get(row.source_id, "Deleted profile")
    else:
        source_name = documents.get(row.source_id, "Deleted document")
    token_name = tokens.get(row.token_id) if row.token_id is not None else None
    return MappingLogSummary(
        id=row.id,
        page_url=row.page_url,
        page_title=row.page_title,
        source=MappingSource(type=row.source_type, id=row.source_id, name=source_name),
        token_name=token_name,
        summary=_summarize_results(row),
        confirmed=row.confirmed,
        created_at=row.created_at,
    )


async def list_mappings(
    session: AsyncSession,
    user_id: uuid.UUID,
    params: PageParams,
    *,
    source_type: MappingSourceType | None,
    source_id: uuid.UUID | None,
    date_from: date | None,
    date_to: date | None,
    q: str | None,
) -> Page[MappingLogSummary]:
    if date_from is not None and date_to is not None and date_from > date_to:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "from must not be later than to",
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            {"field": "from"},
        )
    query = select(ExtensionMapping).where(ExtensionMapping.user_id == user_id)
    if source_type is not None:
        query = query.where(ExtensionMapping.source_type == source_type)
    if source_id is not None:
        query = query.where(ExtensionMapping.source_id == source_id)
    if date_from is not None:
        query = query.where(ExtensionMapping.created_at >= _start_of_day(date_from))
    if date_to is not None:
        query = query.where(
            ExtensionMapping.created_at < _start_of_day(date_to) + timedelta(days=1)
        )
    if q:
        query = query.where(ExtensionMapping.page_url.ilike(f"%{_escape_like(q)}%", escape="\\"))

    page = await paginate(
        session, query.order_by(ExtensionMapping.created_at.desc(), ExtensionMapping.id), params
    )
    profiles, documents, tokens = await _resolve_lookups(session, page.items)
    return Page(
        items=[_to_summary(row, profiles, documents, tokens) for row in page.items],
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


def _field_detail(field: dict[str, Any], result: dict[str, Any] | None) -> MappingFieldDetail:
    field_type = str(field.get("type", "text"))
    is_pw = bool(field.get("is_password")) or looks_like_password(
        field_type, field.get("name"), field.get("id"), field.get("label")
    )
    try:
        confidence = Confidence(field.get("confidence", Confidence.NONE.value))
    except ValueError:
        confidence = Confidence.NONE
    try:
        method = MappingMethod(field.get("method", MappingMethod.RULE.value))
    except ValueError:
        method = MappingMethod.RULE

    parsed_result: MappingResultStatus | None = None
    if result is not None and result.get("result") is not None:
        try:
            parsed_result = MappingResultStatus(result["result"])
        except ValueError:
            parsed_result = None

    return MappingFieldDetail(
        field_id=str(field.get("field_id", "")),
        label=field.get("label"),
        name=field.get("name"),
        type=field_type,
        proposed_value=None if is_pw else field.get("value"),
        display_value=None if is_pw else field.get("display_value"),
        source_key=field.get("source_key"),
        confidence=confidence,
        method=method,
        note=field.get("note"),
        final_value=None if (is_pw or result is None) else result.get("final_value"),
        edited=bool(result.get("edited", False)) if result is not None else False,
        result=parsed_result,
        error=result.get("error") if result is not None else None,
    )


async def get_mapping(
    session: AsyncSession, user_id: uuid.UUID, mapping_id: uuid.UUID
) -> MappingLogDetail:
    row = await session.scalar(
        select(ExtensionMapping).where(
            ExtensionMapping.id == mapping_id, ExtensionMapping.user_id == user_id
        )
    )
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "Mapping not found", status.HTTP_404_NOT_FOUND)
    profiles, documents, tokens = await _resolve_lookups(session, [row])
    summary = _to_summary(row, profiles, documents, tokens)
    results_by_id = {str(r.get("field_id")): r for r in row.results}
    fields = [
        _field_detail(field, results_by_id.get(str(field.get("field_id")))) for field in row.fields
    ]
    return MappingLogDetail(**summary.model_dump(), fields=fields)
