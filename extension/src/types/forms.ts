export type ConfidenceLevel = "high" | "medium" | "low" | "none";
export type MapMethod = "rule" | "ai" | "cache";
export type FillResultStatus = "filled" | "failed" | "skipped";
export type MappingSourceType = "profile" | "document";

export type FieldOption = {
  value: string;
  text: string;
};

export type ScannedFieldType =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "password"
  | "date"
  | "select-one"
  | "select-multiple"
  | "textarea"
  | "checkbox"
  | "radio"
  | "file"
  | "custom-dropdown"
  | "contenteditable";

export type ScannedField = {
  fieldId: string;
  tag: string;
  type: ScannedFieldType | string;
  name: string | null;
  id: string | null;
  label: string | null;
  placeholder: string | null;
  ariaLabel: string | null;
  required: boolean;
  section: string | null;
  options: FieldOption[] | null;
  currentValue: string;
  accept?: string | null;
  dateFormatHint?: string | null;
};

export type ScannedPage = {
  url: string;
  title: string;
  formHeading: string | null;
};

export type ScanResult = {
  page: ScannedPage;
  fields: ScannedField[];
};

export type ExtensionProfileItem = {
  id: string;
  name: string;
  type: string;
  fieldCount: number;
  lastUsedAt: string | null;
};

export type ExtensionDocumentItem = {
  id: string;
  filename: string;
  mimeType: string;
  profileTypeHint: string | null;
  fieldCount: number;
  createdAt: string;
};

export type FileRefValue = {
  documentId: string;
  filename: string;
};

export type MappedFieldValue = string | boolean | FileRefValue | null;

export type MappedField = {
  fieldId: string;
  value: MappedFieldValue;
  displayValue: string | null;
  sourceKey: string | null;
  confidence: ConfidenceLevel;
  method: MapMethod;
  note: string | null;
};

export type MappingSource = {
  type: MappingSourceType;
  id: string;
  name: string;
};

export type MapResponse = {
  mappingId: string;
  source: MappingSource;
  summary: {
    total: number;
    matched: number;
    lowConfidence: number;
    noMatch: number;
  };
  fields: MappedField[];
  ai: {
    used: boolean;
    provider: string | null;
    model: string | null;
    cached: boolean;
  };
  partial?: boolean;
};

export type FilePayload = {
  documentId: string;
  filename: string;
  mimeType: string;
  base64Data: string;
};

export type FillTarget = {
  fieldId: string;
  type: string;
  value: MappedFieldValue;
  dateFormatHint?: string | null;
  file?: FilePayload | null;
};

export type FillItemResult = {
  fieldId: string;
  finalValue: string | boolean | FileRefValue | null;
  edited: boolean;
  result: FillResultStatus;
  error: string | null;
};

export type SaveMappingsResponse = {
  mappingId: string;
  summary: {
    filled: number;
    failed: number;
    skipped: number;
    edited: number;
  };
};

export type OverlayReviewItem = {
  fieldId: string;
  index: number;
  included: boolean;
};

export type OverlayResultItem = {
  fieldId: string;
  result: FillResultStatus;
  error: string | null;
};

export type ContentMessage =
  | { type: "CONTENT_SCAN" }
  | { type: "CONTENT_FILL"; targets: FillTarget[] }
  | { type: "CONTENT_SHOW_REVIEW_OVERLAYS"; items: OverlayReviewItem[]; hoveredFieldId?: string | null }
  | { type: "CONTENT_SHOW_RESULT_OVERLAYS"; items: OverlayResultItem[] }
  | { type: "CONTENT_CLEAR_OVERLAYS" };

export type ContentResponse =
  | { ok: true; scan: ScanResult }
  | { ok: true; results: FillItemResult[] }
  | { ok: true }
  | { ok: false; error: string };
