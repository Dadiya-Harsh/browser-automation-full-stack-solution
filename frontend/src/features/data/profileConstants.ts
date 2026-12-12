import type { Confidence, ExtractedField, ProfileType } from "../../api/types";

export const PAGE_SIZE = 20;
export const MAX_PROFILE_NAME_LENGTH = 255;

export const PROFILE_TYPE_OPTIONS: { value: ProfileType; label: string }[] = [
  { value: "candidate", label: "Candidate" },
  { value: "vendor", label: "Vendor" },
  { value: "invoice", label: "Invoice" },
  { value: "custom", label: "Custom" },
];

export const PROFILE_TYPE_LABELS: Record<ProfileType, string> = {
  candidate: "Candidate",
  vendor: "Vendor",
  invoice: "Invoice",
  custom: "Custom",
};

export const PROFILE_TYPE_BADGE_CLASSES: Record<ProfileType, string> = {
  candidate: "bg-accent-soft text-accent-text border-accent",
  vendor: "bg-success-soft text-success border-success-border",
  invoice: "bg-subtle text-fg-muted border-border",
  custom: "bg-healed-soft text-healed border-healed-border",
};

export type ValueTypeHint = "string" | "number" | "boolean" | "null" | "object";

export type EditableField = {
  id: string;
  key: string;
  kind: "text" | "array" | "object";
  textValue: string;
  arrayValue: string[];
  originalValueType?: ValueTypeHint;
  originalObjectValue?: Record<string, unknown>;
  confidence?: Confidence;
};

let nextFieldCounter = 0;

export function createFieldId(): string {
  nextFieldCounter += 1;
  return `field-${nextFieldCounter}`;
}

export function createEmptyEditableField(kind: "text" | "array" = "text"): EditableField {
  return {
    id: createFieldId(),
    key: "",
    kind,
    textValue: "",
    arrayValue: [],
    originalValueType: "string",
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toEditableField(
  key: string,
  rawValue: unknown,
  confidence?: Confidence,
): EditableField {
  if (Array.isArray(rawValue)) {
    return {
      id: createFieldId(),
      key,
      kind: "array",
      textValue: "",
      arrayValue: rawValue.map((item) => String(item)),
      confidence,
    };
  }
  if (isPlainObject(rawValue)) {
    return {
      id: createFieldId(),
      key,
      kind: "object",
      textValue: JSON.stringify(rawValue, null, 2),
      arrayValue: [],
      originalValueType: "object",
      originalObjectValue: rawValue,
      confidence,
    };
  }
  if (rawValue === null || rawValue === undefined) {
    return {
      id: createFieldId(),
      key,
      kind: "text",
      textValue: "",
      arrayValue: [],
      originalValueType: rawValue === null ? "null" : "string",
      confidence,
    };
  }
  if (typeof rawValue === "boolean") {
    return {
      id: createFieldId(),
      key,
      kind: "text",
      textValue: String(rawValue),
      arrayValue: [],
      originalValueType: "boolean",
      confidence,
    };
  }
  if (typeof rawValue === "number") {
    return {
      id: createFieldId(),
      key,
      kind: "text",
      textValue: String(rawValue),
      arrayValue: [],
      originalValueType: "number",
      confidence,
    };
  }
  return {
    id: createFieldId(),
    key,
    kind: "text",
    textValue: String(rawValue),
    arrayValue: [],
    originalValueType: "string",
    confidence,
  };
}

export function profileDataToEditableFields(data: Record<string, unknown>): EditableField[] {
  const entries = Object.entries(data);
  if (entries.length === 0) {
    return [createEmptyEditableField()];
  }
  return entries.map(([key, value]) => toEditableField(key, value));
}

export function extractedDataToEditableFields(
  extracted: Record<string, ExtractedField> | null | undefined,
): EditableField[] {
  if (!extracted) {
    return [];
  }
  const entries = Object.entries(extracted);
  const visible = entries.filter(
    ([, field]) => !(field.confidence === "none" && (field.value === null || field.value === undefined)),
  );
  const target = visible.length > 0 ? visible : entries;
  return target.map(([key, field]) => toEditableField(key, field.value, field.confidence));
}

function serializeScalarValue(field: EditableField): unknown {
  const trimmed = field.textValue.trim();
  if (field.originalValueType === "boolean") {
    if (trimmed.toLowerCase() === "true") {
      return true;
    }
    if (trimmed.toLowerCase() === "false") {
      return false;
    }
  }
  if (field.originalValueType === "number" && trimmed !== "") {
    const parsed = Number(trimmed);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  if (field.originalValueType === "null" && field.textValue === "") {
    return null;
  }
  return field.textValue;
}

export function editableFieldsToData(fields: EditableField[]): {
  data: Record<string, unknown>;
  error: string | null;
} {
  const result: Record<string, unknown> = {};
  const seenKeys = new Set<string>();

  for (const field of fields) {
    const trimmedKey = field.key.trim();
    const hasValue =
      field.kind === "array"
        ? field.arrayValue.length > 0
        : field.textValue.trim().length > 0;

    if (!trimmedKey && !hasValue) {
      continue;
    }
    if (!trimmedKey) {
      return { data: {}, error: "Every field with a value must have a key name." };
    }
    if (seenKeys.has(trimmedKey)) {
      return { data: {}, error: `Duplicate field key "${trimmedKey}". Keys must be unique.` };
    }
    seenKeys.add(trimmedKey);

    if (field.kind === "array") {
      result[trimmedKey] = field.arrayValue;
      continue;
    }

    if (field.kind === "object") {
      const initialSerialized = field.originalObjectValue
        ? JSON.stringify(field.originalObjectValue, null, 2)
        : null;
      if (field.originalObjectValue && field.textValue === initialSerialized) {
        result[trimmedKey] = field.originalObjectValue;
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(field.textValue);
        if (!isPlainObject(parsed)) {
          return {
            data: {},
            error: `Field "${trimmedKey}" must be a JSON object.`,
          };
        }
        result[trimmedKey] = parsed;
      } catch {
        return {
          data: {},
          error: `Field "${trimmedKey}" contains invalid JSON.`,
        };
      }
      continue;
    }

    result[trimmedKey] = serializeScalarValue(field);
  }

  return { data: result, error: null };
}

export function formatFieldLabel(key: string): string {
  const cleaned = key.replace(/_/g, " ").trim();
  if (!cleaned) {
    return "Field";
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function suggestProfileName(
  filename: string,
  profileType: ProfileType,
  extracted: Record<string, ExtractedField> | null,
): string {
  const candidateKeys = [
    "full_name",
    "company_name",
    "vendor_name",
    "invoice_number",
    "name",
  ];
  if (extracted) {
    for (const key of candidateKeys) {
      const val = extracted[key]?.value;
      if (typeof val === "string" && val.trim().length > 0) {
        const prefix = key === "invoice_number" ? `Invoice ${val.trim()}` : val.trim();
        return `${prefix} - ${profileType}`;
      }
    }
  }
  const baseName = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return `${baseName || "Profile"} - ${profileType}`;
}

export function defaultFileKeyForType(profileType: ProfileType): string {
  if (profileType === "candidate") {
    return "resume";
  }
  if (profileType === "invoice") {
    return "invoice";
  }
  return "document";
}
