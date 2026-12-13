"""Extension working endpoints: source listing, field mapping, document download, and fill save."""

import asyncio
import json
import logging
import uuid
from collections import defaultdict, deque
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import status
from sqlalchemy import Text, cast, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ExtensionAuth
from app.config import Settings
from app.core.errors import AppError, ErrorCode
from app.models import Document, ExtensionMapping, Profile
from app.models.enums import DocStatus, MappingSourceType, ProfileType
from app.schemas.extension import (
    ExtensionDocumentList,
    ExtensionDocumentSummary,
    ExtensionProfileList,
    ExtensionProfileSummary,
    MapAiInfo,
    MapFieldProposal,
    MapRequest,
    MapResponse,
    MapSummary,
    SaveMappingResultsRequest,
    SaveMappingResultsResponse,
    SaveMappingSummary,
)
from app.schemas.extraction import Confidence
from app.schemas.mappings import MappingMethod, MappingResultStatus, MappingSource
from app.services import llm, storage, tokens
from app.services.field_matcher import (
    AiMapResponse,
    MappingSourceData,
    build_ai_messages,
    build_document_source,
    build_profile_source,
    compute_form_hash,
    field_signature,
    is_password_field,
    looks_like_password,
    match_field_by_rules,
    validate_ai_proposal,
)

logger = logging.getLogger(__name__)

CACHE_LOOKBACK_LIMIT = 20


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _count_extracted_fields(extracted_data: dict[str, Any] | None) -> int:
    if not isinstance(extracted_data, dict):
        return 0
    count = 0
    for entry in extracted_data.values():
        val = entry["value"] if isinstance(entry, dict) and "value" in entry else entry
        if val is not None:
            count += 1
    return count


async def list_extension_profiles(
    session: AsyncSession, profile_type: ProfileType | None, q: str | None
) -> ExtensionProfileList:
    query = select(Profile)
    if profile_type is not None:
        query = query.where(Profile.type == profile_type)
    if q:
        query = query.where(Profile.name.ilike(f"%{_escape_like(q)}%", escape="\\"))
    rows = await session.scalars(query.order_by(Profile.created_at.desc(), Profile.id))
    return ExtensionProfileList(
        items=[
            ExtensionProfileSummary(
                id=row.id,
                name=row.name,
                type=row.type,
                field_count=len(row.data),
                last_used_at=row.last_used_at,
            )
            for row in rows
        ]
    )


async def list_extension_documents(
    session: AsyncSession, profile_type: ProfileType | None, q: str | None
) -> ExtensionDocumentList:
    query = select(Document).where(Document.status == DocStatus.DONE)
    if profile_type is not None:
        query = query.where(Document.profile_type_hint == profile_type)
    if q:
        query = query.where(Document.filename.ilike(f"%{_escape_like(q)}%", escape="\\"))
    rows = await session.scalars(query.order_by(Document.created_at.desc(), Document.id))
    return ExtensionDocumentList(
        items=[
            ExtensionDocumentSummary(
                id=row.id,
                filename=row.filename,
                mime_type=row.mime_type,
                profile_type_hint=row.profile_type_hint,
                field_count=_count_extracted_fields(row.extracted_data),
                created_at=row.created_at,
            )
            for row in rows
        ]
    )


async def _is_document_authorized_for_extension(
    session: AsyncSession, user_id: uuid.UUID, document_id: uuid.UUID
) -> bool:
    # The app is single-tenant: profiles and documents have no owner column, so any signed-in
    # user's token may use any profile's files. The check narrows a download to documents that
    # are part of a profile or were already mapped, not to a particular owner.
    doc_id_str = str(document_id)
    profile_rows = await session.scalars(
        select(Profile).where(
            or_(
                Profile.source_document_id == document_id,
                cast(Profile.files, Text).contains(doc_id_str),
            )
        )
    )
    for profile in profile_rows:
        if profile.source_document_id == document_id or doc_id_str in profile.files.values():
            return True

    mapping_hit = await session.scalar(
        select(ExtensionMapping.id)
        .where(
            ExtensionMapping.user_id == user_id,
            ExtensionMapping.source_type == MappingSourceType.DOCUMENT,
            ExtensionMapping.source_id == document_id,
        )
        .limit(1)
    )
    return mapping_hit is not None


def _safe_header_filename(raw_filename: str) -> str:
    cleaned = storage.clean_filename(raw_filename)
    latin_safe = cleaned.encode("latin-1", "ignore").decode("latin-1").strip()
    return latin_safe or "document"


async def get_extension_document_for_download(
    session: AsyncSession, root: Path, user_id: uuid.UUID, document_id: uuid.UUID
) -> tuple[Document, Path, str]:
    document = await session.get(Document, document_id)
    if document is None:
        raise AppError(ErrorCode.NOT_FOUND, "Document not found", status.HTTP_404_NOT_FOUND)
    if not await _is_document_authorized_for_extension(session, user_id, document_id):
        raise AppError(
            ErrorCode.FORBIDDEN,
            "Document is not attached to any profile or mapping",
            status.HTTP_403_FORBIDDEN,
        )
    path = storage.resolve_path(root, document.storage_path)
    if not await asyncio.to_thread(path.is_file):
        raise AppError(ErrorCode.NOT_FOUND, "File not found", status.HTTP_404_NOT_FOUND)
    return document, path, _safe_header_filename(document.filename)


async def _load_source(
    session: AsyncSession, auth: ExtensionAuth, body: MapRequest
) -> MappingSourceData:
    if body.profile_id is not None:
        tokens.require_scope(auth.token, tokens.SCOPE_PROFILES_READ)
        profile = await session.get(Profile, body.profile_id)
        if profile is None:
            raise AppError(ErrorCode.NOT_FOUND, "Profile not found", status.HTTP_404_NOT_FOUND)
        doc_ids: set[uuid.UUID] = set()
        for raw_id in profile.files.values():
            try:
                doc_ids.add(uuid.UUID(str(raw_id)))
            except ValueError:
                continue
        docs_by_id: dict[uuid.UUID, Document] = {}
        if doc_ids:
            docs = await session.scalars(select(Document).where(Document.id.in_(doc_ids)))
            docs_by_id = {doc.id: doc for doc in docs}
        return build_profile_source(profile, docs_by_id)

    assert body.document_id is not None
    tokens.require_scope(auth.token, tokens.SCOPE_DOCUMENTS_READ)
    document = await session.get(Document, body.document_id)
    if document is None:
        raise AppError(ErrorCode.NOT_FOUND, "Document not found", status.HTTP_404_NOT_FOUND)
    if document.status != DocStatus.DONE:
        raise AppError(
            ErrorCode.CONFLICT,
            "Document extraction is not finished yet",
            status.HTTP_409_CONFLICT,
        )
    return build_document_source(document)


def _signature_key(sig: dict[str, Any]) -> str:
    return json.dumps(sig, sort_keys=True)


async def _lookup_cached_proposals(
    session: AsyncSession,
    user_id: uuid.UUID,
    source: MappingSourceData,
    form_hash: str,
    body: MapRequest,
) -> list[MapFieldProposal] | None:
    recent = await session.scalars(
        select(ExtensionMapping)
        .where(
            ExtensionMapping.user_id == user_id,
            ExtensionMapping.source_type == source.source_type,
            ExtensionMapping.source_id == source.source_id,
        )
        .order_by(ExtensionMapping.created_at.desc(), ExtensionMapping.id)
        .limit(CACHE_LOOKBACK_LIMIT)
    )
    matched_row: ExtensionMapping | None = None
    for row in recent:
        if (
            row.fields
            and row.fields[0].get("_form_hash") == form_hash
            and row.fields[0].get("_cacheable") is True
        ):
            matched_row = row
            break
    if matched_row is None:
        return None

    buckets: dict[str, deque[dict[str, Any]]] = defaultdict(deque)
    for item in matched_row.fields:
        sig = item.get("signature")
        if isinstance(sig, dict):
            buckets[_signature_key(sig)].append(item)

    proposals: list[MapFieldProposal] = []
    for req_field in body.fields:
        sig_key = _signature_key(field_signature(req_field))
        cached_item = buckets[sig_key].popleft() if buckets[sig_key] else None
        if cached_item is None:
            return None
        if is_password_field(req_field):
            proposals.append(
                MapFieldProposal(
                    field_id=req_field.field_id,
                    value=None,
                    display_value=None,
                    source_key=None,
                    confidence=Confidence.NONE,
                    method=MappingMethod.CACHE,
                    note="Password fields are never auto-filled",
                )
            )
            continue
        raw_conf = cached_item.get("confidence", Confidence.NONE.value)
        try:
            conf = Confidence(raw_conf)
        except ValueError:
            conf = Confidence.NONE
        proposals.append(
            MapFieldProposal(
                field_id=req_field.field_id,
                value=cached_item.get("value"),
                display_value=cached_item.get("display_value"),
                source_key=cached_item.get("source_key"),
                confidence=conf,
                method=MappingMethod.CACHE,
                note=cached_item.get("note"),
            )
        )
    return proposals


def _summarize_proposals(proposals: list[MapFieldProposal]) -> MapSummary:
    matched = 0
    low_confidence = 0
    no_match = 0
    for proposal in proposals:
        if proposal.value is None or proposal.confidence == Confidence.NONE:
            no_match += 1
        elif proposal.confidence == Confidence.LOW:
            low_confidence += 1
        else:
            matched += 1
    return MapSummary(
        total=len(proposals),
        matched=matched,
        low_confidence=low_confidence,
        no_match=no_match,
    )


async def map_form_fields(
    session: AsyncSession, auth: ExtensionAuth, body: MapRequest, settings: Settings
) -> MapResponse:
    source = await _load_source(session, auth, body)
    partial = False
    ai_info = MapAiInfo(used=False, provider=None, model=None, cached=False)
    proposals: list[MapFieldProposal] = []
    form_hash: str | None = None

    if body.fields:
        form_hash = compute_form_hash(
            body.page.url,
            body.fields,
            source.source_type,
            source.source_id,
            source.updated_at,
            [(k, f.document_id) for k, f in source.files.items()],
        )
        cached = await _lookup_cached_proposals(session, auth.user.id, source, form_hash, body)
        if cached is not None:
            proposals = cached
            ai_info = MapAiInfo(used=False, provider=None, model=None, cached=True)
        else:
            drafts: list[MapFieldProposal | None] = [
                match_field_by_rules(field, source) for field in body.fields
            ]
            unmatched_indices = [idx for idx, item in enumerate(drafts) if item is None]
            if unmatched_indices:
                unmatched_fields = [body.fields[idx] for idx in unmatched_indices]
                messages = build_ai_messages(unmatched_fields, source)
                meta = llm.CallMeta()
                try:
                    ai_response = await llm.complete_json(
                        messages,
                        AiMapResponse,
                        providers=llm.build_providers(settings),
                        meta=meta,
                    )
                except AppError as exc:
                    if exc.code != ErrorCode.AI_PROVIDER_ERROR:
                        raise
                    rule_matches = sum(1 for d in drafts if d is not None and d.value is not None)
                    if rule_matches == 0:
                        raise
                    logger.warning(
                        "extension map AI failed, returning partial rule matches",
                        extra={"user_id": str(auth.user.id), "rule_matches": rule_matches},
                    )
                    partial = True
                    for idx in unmatched_indices:
                        drafts[idx] = MapFieldProposal(
                            field_id=body.fields[idx].field_id,
                            value=None,
                            display_value=None,
                            source_key=None,
                            confidence=Confidence.NONE,
                            method=MappingMethod.RULE,
                        )
                else:
                    by_field_id = {m.field_id: m for m in ai_response.mappings}
                    for idx in unmatched_indices:
                        req_field = body.fields[idx]
                        drafts[idx] = validate_ai_proposal(
                            req_field, by_field_id.get(req_field.field_id), source
                        )
                    ai_info = MapAiInfo(
                        used=True,
                        provider=meta.provider,
                        model=meta.model,
                        cached=False,
                    )
            proposals = [d for d in drafts if d is not None]

    stored_fields: list[dict[str, Any]] = []
    for idx, (req_field, proposal) in enumerate(zip(body.fields, proposals, strict=True)):
        is_pw = is_password_field(req_field)
        entry: dict[str, Any] = {
            "field_id": req_field.field_id,
            "tag": req_field.tag,
            "type": req_field.type,
            "name": req_field.name,
            "id": req_field.id,
            "label": req_field.label,
            "is_password": is_pw,
            "signature": field_signature(req_field),
            "value": None if is_pw else proposal.value,
            "display_value": None if is_pw else proposal.display_value,
            "source_key": proposal.source_key,
            "confidence": proposal.confidence.value,
            "method": proposal.method.value,
            "note": proposal.note,
        }
        if idx == 0 and form_hash is not None:
            entry["_form_hash"] = form_hash
            entry["_cacheable"] = not partial
        stored_fields.append(entry)

    mapping = ExtensionMapping(
        user_id=auth.user.id,
        token_id=auth.token.id,
        page_url=body.page.url,
        page_title=body.page.title,
        source_type=source.source_type,
        source_id=source.source_id,
        fields=stored_fields,
        results=[],
        confirmed=False,
    )
    session.add(mapping)
    await session.commit()
    await session.refresh(mapping)

    return MapResponse(
        mapping_id=mapping.id,
        source=MappingSource(type=source.source_type, id=source.source_id, name=source.source_name),
        summary=_summarize_proposals(proposals),
        fields=proposals,
        ai=ai_info,
        partial=partial,
    )


def _stored_field_is_password(field: dict[str, Any]) -> bool:
    return bool(field.get("is_password")) or looks_like_password(
        str(field.get("type", "")), field.get("name"), field.get("id"), field.get("label")
    )


async def save_mapping_results(
    session: AsyncSession, auth: ExtensionAuth, body: SaveMappingResultsRequest
) -> SaveMappingResultsResponse:
    mapping = await session.scalar(
        select(ExtensionMapping).where(
            ExtensionMapping.id == body.mapping_id,
            ExtensionMapping.user_id == auth.user.id,
        )
    )
    if mapping is None:
        raise AppError(ErrorCode.NOT_FOUND, "Mapping not found", status.HTTP_404_NOT_FOUND)

    known_field_ids = {str(field.get("field_id")) for field in mapping.fields}
    password_field_ids = {
        str(field.get("field_id")) for field in mapping.fields if _stored_field_is_password(field)
    }

    seen_field_ids: set[str] = set()
    stored_results: list[dict[str, Any]] = []
    filled = 0
    failed = 0
    skipped = 0
    edited = 0

    for item in body.results:
        if item.field_id not in known_field_ids:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"results: unknown field_id '{item.field_id}'",
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                {"field": "results"},
            )
        if item.field_id in seen_field_ids:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"results: duplicate field_id '{item.field_id}'",
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                {"field": "results"},
            )
        seen_field_ids.add(item.field_id)
        final_value = None if item.field_id in password_field_ids else item.final_value
        stored_results.append(
            {
                "field_id": item.field_id,
                "final_value": final_value,
                "edited": item.edited,
                "result": item.result.value,
                "error": item.error,
            }
        )
        if item.result == MappingResultStatus.FILLED:
            filled += 1
        elif item.result == MappingResultStatus.FAILED:
            failed += 1
        elif item.result == MappingResultStatus.SKIPPED:
            skipped += 1
        if item.edited:
            edited += 1

    mapping.results = stored_results
    mapping.confirmed = True

    if mapping.source_type == MappingSourceType.PROFILE:
        await session.execute(
            update(Profile)
            .where(Profile.id == mapping.source_id)
            .values(last_used_at=datetime.now(UTC))
            .execution_options(synchronize_session=False)
        )

    await session.commit()
    logger.info(
        "extension mapping results saved",
        extra={"mapping_id": str(mapping.id), "user_id": str(auth.user.id)},
    )
    return SaveMappingResultsResponse(
        mapping_id=mapping.id,
        summary=SaveMappingSummary(filled=filled, failed=failed, skipped=skipped, edited=edited),
    )
