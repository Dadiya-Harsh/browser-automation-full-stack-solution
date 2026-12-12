"""Shapes the LLM must return when it turns document text into profile fields.

Every field is `{value, confidence}`. Unknown keys are dropped, so a document that tries to
smuggle extra fields into the answer gets nothing through.
"""

from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, RootModel, field_validator

from app.models.enums import ProfileType
from app.schemas.profiles import MAX_LIST_ITEMS, MAX_STRING_LENGTH

MAX_CUSTOM_FIELDS = 50
MAX_FIELD_KEY_LENGTH = 100

FieldValue = str | int | float | bool | list[str] | None


class Confidence(StrEnum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    NONE = "none"


class ExtractedField(BaseModel):
    value: FieldValue = None
    confidence: Confidence = Confidence.NONE

    @field_validator("value")
    @classmethod
    def _limit_size(cls, value: FieldValue) -> FieldValue:
        if isinstance(value, str) and len(value) > MAX_STRING_LENGTH:
            raise ValueError("value is too long")
        too_large = isinstance(value, list) and (
            len(value) > MAX_LIST_ITEMS or any(len(v) > MAX_STRING_LENGTH for v in value)
        )
        if too_large:
            raise ValueError("list value is too large")
        return value


def _empty_field() -> ExtractedField:
    return ExtractedField()


class _TypedExtraction(BaseModel):
    model_config = ConfigDict(extra="ignore")

    def to_data(self) -> dict[str, Any]:
        return {
            name: getattr(self, name).model_dump(mode="json") for name in type(self).model_fields
        }


class CandidateExtraction(_TypedExtraction):
    full_name: ExtractedField = Field(default_factory=_empty_field)
    email: ExtractedField = Field(default_factory=_empty_field)
    phone: ExtractedField = Field(default_factory=_empty_field)
    date_of_birth: ExtractedField = Field(default_factory=_empty_field)
    country: ExtractedField = Field(default_factory=_empty_field)
    years_of_experience: ExtractedField = Field(default_factory=_empty_field)
    skills: ExtractedField = Field(default_factory=_empty_field)
    current_company: ExtractedField = Field(default_factory=_empty_field)
    notice_period: ExtractedField = Field(default_factory=_empty_field)
    willing_to_relocate: ExtractedField = Field(default_factory=_empty_field)


class VendorExtraction(_TypedExtraction):
    company_name: ExtractedField = Field(default_factory=_empty_field)
    contact_name: ExtractedField = Field(default_factory=_empty_field)
    email: ExtractedField = Field(default_factory=_empty_field)
    phone: ExtractedField = Field(default_factory=_empty_field)
    tax_id: ExtractedField = Field(default_factory=_empty_field)
    address: ExtractedField = Field(default_factory=_empty_field)
    city: ExtractedField = Field(default_factory=_empty_field)
    country: ExtractedField = Field(default_factory=_empty_field)
    postal_code: ExtractedField = Field(default_factory=_empty_field)
    website: ExtractedField = Field(default_factory=_empty_field)
    bank_name: ExtractedField = Field(default_factory=_empty_field)
    bank_account_number: ExtractedField = Field(default_factory=_empty_field)


class InvoiceExtraction(_TypedExtraction):
    invoice_number: ExtractedField = Field(default_factory=_empty_field)
    invoice_date: ExtractedField = Field(default_factory=_empty_field)
    due_date: ExtractedField = Field(default_factory=_empty_field)
    vendor_name: ExtractedField = Field(default_factory=_empty_field)
    po_number: ExtractedField = Field(default_factory=_empty_field)
    currency: ExtractedField = Field(default_factory=_empty_field)
    subtotal: ExtractedField = Field(default_factory=_empty_field)
    tax: ExtractedField = Field(default_factory=_empty_field)
    total: ExtractedField = Field(default_factory=_empty_field)


class CustomExtraction(RootModel[dict[str, ExtractedField]]):
    """Free-form fields, used when no profile type is known."""

    @field_validator("root")
    @classmethod
    def _limit_keys(cls, fields: dict[str, ExtractedField]) -> dict[str, ExtractedField]:
        if len(fields) > MAX_CUSTOM_FIELDS:
            raise ValueError("too many fields")
        if any(not key or len(key) > MAX_FIELD_KEY_LENGTH for key in fields):
            raise ValueError("invalid field name")
        return fields

    def to_data(self) -> dict[str, Any]:
        return {key: field.model_dump(mode="json") for key, field in self.root.items()}


ExtractionResult = CandidateExtraction | VendorExtraction | InvoiceExtraction | CustomExtraction

SCHEMA_FOR_TYPE: dict[ProfileType, type[ExtractionResult]] = {
    ProfileType.CANDIDATE: CandidateExtraction,
    ProfileType.VENDOR: VendorExtraction,
    ProfileType.INVOICE: InvoiceExtraction,
    ProfileType.CUSTOM: CustomExtraction,
}
