import uuid
from datetime import datetime
from typing import Annotated, Any, Self
from urllib.parse import urlsplit, urlunsplit

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.models.enums import ProfileType, TokenSource
from app.schemas.extraction import Confidence
from app.schemas.mappings import MappingMethod, MappingResultStatus, MappingSource

MAX_TOKEN_NAME_LENGTH = 100
MAX_CONNECT_CODE_LENGTH = 200
MAX_MAP_FIELDS = 150
MAX_FIELD_OPTIONS = 200
MAX_FIELD_TEXT_CHARS = 200
MAX_PAGE_URL_CHARS = 2048
MAX_RESULT_ERROR_CHARS = 500
MAX_FINAL_VALUE_CHARS = 5000
MAX_FINAL_LIST_ITEMS = 200
MAX_FILENAME_CHARS = 255
ALLOWED_URL_SCHEMES = ("http", "https")


def _validate_page_url(value: str) -> str:
    value = value.strip()
    try:
        parts = urlsplit(value)
        host = parts.hostname
    except ValueError as exc:
        raise ValueError("url must be a valid URL") from exc
    if parts.scheme.lower() not in ALLOWED_URL_SCHEMES or not host:
        raise ValueError("url must be a valid http(s) URL with a host")
    # The query string, fragment and any user:password@ often carry session tokens or ids,
    # and nothing downstream needs them.
    netloc = parts.netloc.rsplit("@", 1)[-1]
    return urlunsplit((parts.scheme, netloc, parts.path, "", ""))


def _check_final_scalar(value: Any, path: str) -> None:
    if isinstance(value, str):
        if len(value) > MAX_FINAL_VALUE_CHARS:
            raise ValueError(f"{path} is longer than {MAX_FINAL_VALUE_CHARS} characters")
    elif value is not None and not isinstance(value, int | float | bool):
        raise ValueError(f"{path} must be a scalar, list of scalars, or file reference")


def _validate_final_value(value: Any) -> Any:
    if isinstance(value, list):
        if len(value) > MAX_FINAL_LIST_ITEMS:
            raise ValueError(f"final_value has more than {MAX_FINAL_LIST_ITEMS} items")
        for item in value:
            _check_final_scalar(item, "final_value")
        return value
    if isinstance(value, dict):
        if set(value.keys()) != {"document_id", "filename"}:
            raise ValueError("final_value object must have only document_id and filename")
        doc_id = value.get("document_id")
        filename = value.get("filename")
        if not isinstance(doc_id, str) or not doc_id.strip():
            raise ValueError("final_value.document_id must be a UUID string")
        try:
            uuid.UUID(doc_id)
        except ValueError as exc:
            raise ValueError("final_value.document_id must be a valid UUID") from exc
        if (
            not isinstance(filename, str)
            or not filename.strip()
            or len(filename) > MAX_FILENAME_CHARS
        ):
            raise ValueError(f"final_value.filename must be 1 to {MAX_FILENAME_CHARS} characters")
        return value
    _check_final_scalar(value, "final_value")
    return value


def _truncate(limit: int) -> BeforeValidator:
    def _cut(value: Any) -> Any:
        if isinstance(value, str):
            return value[:limit]
        return value

    return BeforeValidator(_cut)


TruncatedText = Annotated[str, _truncate(MAX_FIELD_TEXT_CHARS)]
TruncatedRequiredText = Annotated[
    str, _truncate(MAX_FIELD_TEXT_CHARS), StringConstraints(min_length=1)
]
OptionalTruncatedText = Annotated[str | None, _truncate(MAX_FIELD_TEXT_CHARS)]
TruncatedUrl = Annotated[str, _truncate(MAX_PAGE_URL_CHARS), StringConstraints(min_length=1)]
OptionalResultError = Annotated[str | None, _truncate(MAX_RESULT_ERROR_CHARS)]


class TokenCreate(BaseModel):
    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TOKEN_NAME_LENGTH),
    ]


class ConnectApproveRequest(BaseModel):
    device_name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TOKEN_NAME_LENGTH),
    ]


class ConnectApproved(BaseModel):
    code: str
    expires_at: datetime
    redirect_url: str


class ConnectExchangeRequest(BaseModel):
    code: Annotated[str, StringConstraints(min_length=1, max_length=MAX_CONNECT_CODE_LENGTH)]


class TokenRead(BaseModel):
    """Has no token or hash field of any kind, so a secret can't be serialized by accident."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    prefix: str
    scopes: list[str]
    created_via: TokenSource
    last_used_at: datetime | None
    created_at: datetime


class TokenList(BaseModel):
    items: list[TokenRead]


class TokenCreated(BaseModel):
    """The only response that carries the plain token."""

    id: uuid.UUID
    name: str
    token: str
    prefix: str
    scopes: list[str]
    created_at: datetime


class ExtensionStatus(BaseModel):
    connected: bool
    last_seen_at: datetime | None
    active_tokens: int


class ExtensionUser(BaseModel):
    id: uuid.UUID
    email: str


class ExtensionTokenInfo(BaseModel):
    id: uuid.UUID
    name: str
    scopes: list[str]


class ConnectExchanged(BaseModel):
    token: str
    token_id: uuid.UUID
    user: ExtensionUser


class ExtensionMe(BaseModel):
    user: ExtensionUser
    token: ExtensionTokenInfo


class ExtensionProfileSummary(BaseModel):
    id: uuid.UUID
    name: str
    type: ProfileType
    field_count: int
    last_used_at: datetime | None


class ExtensionProfileList(BaseModel):
    items: list[ExtensionProfileSummary]


class ExtensionDocumentSummary(BaseModel):
    id: uuid.UUID
    filename: str
    mime_type: str
    profile_type_hint: ProfileType | None
    field_count: int
    created_at: datetime


class ExtensionDocumentList(BaseModel):
    items: list[ExtensionDocumentSummary]


class MapPage(BaseModel):
    url: TruncatedUrl
    title: OptionalTruncatedText = None
    form_heading: OptionalTruncatedText = None

    @field_validator("url")
    @classmethod
    def _check_url(cls, value: str) -> str:
        return _validate_page_url(value)


class MapFieldOption(BaseModel):
    value: TruncatedText
    text: TruncatedText = ""


class MapFieldInput(BaseModel):
    field_id: TruncatedRequiredText
    tag: TruncatedText = "input"
    type: TruncatedRequiredText
    name: OptionalTruncatedText = None
    id: OptionalTruncatedText = None
    label: OptionalTruncatedText = None
    placeholder: OptionalTruncatedText = None
    aria_label: OptionalTruncatedText = None
    required: bool = False
    section: OptionalTruncatedText = None
    options: list[MapFieldOption] | None = Field(default=None, max_length=MAX_FIELD_OPTIONS)
    current_value: OptionalTruncatedText = None
    date_format_hint: OptionalTruncatedText = None
    accept: OptionalTruncatedText = None


class MapRequest(BaseModel):
    profile_id: uuid.UUID | None = None
    document_id: uuid.UUID | None = None
    page: MapPage
    fields: list[MapFieldInput] = Field(max_length=MAX_MAP_FIELDS)

    @model_validator(mode="after")
    def _exactly_one_source(self) -> Self:
        if (self.profile_id is None) == (self.document_id is None):
            raise ValueError("Provide exactly one of profile_id or document_id")
        return self


class MapSummary(BaseModel):
    total: int
    matched: int
    low_confidence: int
    no_match: int


class MapFieldProposal(BaseModel):
    field_id: str
    value: Any = None
    display_value: str | None = None
    source_key: str | None = None
    confidence: Confidence
    method: MappingMethod
    note: str | None = None


class MapAiInfo(BaseModel):
    used: bool
    provider: str | None = None
    model: str | None = None
    cached: bool = False


class MapResponse(BaseModel):
    mapping_id: uuid.UUID
    source: MappingSource
    summary: MapSummary
    fields: list[MapFieldProposal]
    ai: MapAiInfo
    partial: bool = False


class MappingFieldResultInput(BaseModel):
    field_id: TruncatedRequiredText
    final_value: Any = None
    edited: bool = False
    result: MappingResultStatus
    error: OptionalResultError = None

    @field_validator("final_value")
    @classmethod
    def _check_final_value(cls, value: Any) -> Any:
        return _validate_final_value(value)


class SaveMappingResultsRequest(BaseModel):
    mapping_id: uuid.UUID
    results: list[MappingFieldResultInput] = Field(max_length=MAX_MAP_FIELDS)


class SaveMappingSummary(BaseModel):
    filled: int
    failed: int
    skipped: int
    edited: int


class SaveMappingResultsResponse(BaseModel):
    mapping_id: uuid.UUID
    summary: SaveMappingSummary
