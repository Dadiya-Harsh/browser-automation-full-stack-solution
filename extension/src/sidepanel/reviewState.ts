import type { ConnectionState, FillFieldTargetInput, FillSummary } from "../messages";
import type {
  ConfidenceLevel,
  ExtensionDocumentItem,
  ExtensionProfileItem,
  FileRefValue,
  FillItemResult,
  MapResponse,
  MappedField,
  MappedFieldValue,
  MappingSourceType,
  OverlayReviewItem,
  ScanResult,
  ScannedField,
} from "../types/forms";

export type ActiveTabSnapshot = {
  url: string | null;
  title: string;
  allowed: boolean;
  reason?: string;
};

export type SelectedSourceInfo = {
  type: MappingSourceType;
  id: string;
  name: string;
  meta: string;
  initials: string;
};

export type ReviewRow = {
  index: number;
  field: ScannedField;
  mapped: MappedField | null;
  originalValue: MappedFieldValue;
  value: MappedFieldValue;
  included: boolean;
  confidence: ConfidenceLevel;
  note: string | null;
};

export type ResultRow = {
  index: number;
  field: ScannedField;
  originalValue: MappedFieldValue;
  result: FillItemResult;
  retryValue: MappedFieldValue;
};

export type EdgeKind =
  | "disconnected"
  | "reconnect"
  | "unreachable"
  | "restricted"
  | "no_form"
  | "no_profiles"
  | "error";

export type SidepanelState =
  | {
      screen: "loading";
      backendUrl: string | null;
      connection: ConnectionState;
    }
  | {
      screen: "edge";
      backendUrl: string | null;
      connection: ConnectionState;
      edgeKind: EdgeKind;
      message: string;
      tab: ActiveTabSnapshot | null;
    }
  | {
      screen: "ready";
      backendUrl: string;
      connection: Extract<ConnectionState, { status: "connected" }>;
      tab: ActiveTabSnapshot;
      activeSourceTab: MappingSourceType;
      searchQuery: string;
      profiles: ExtensionProfileItem[];
      documents: ExtensionDocumentItem[];
      selectedSource: { type: MappingSourceType; id: string } | null;
    }
  | {
      screen: "scanning";
      backendUrl: string;
      connection: Extract<ConnectionState, { status: "connected" }>;
      tab: ActiveTabSnapshot;
      source: SelectedSourceInfo;
      phase: "scanning" | "mapping";
      fieldCount: number | null;
    }
  | {
      screen: "review";
      backendUrl: string;
      connection: Extract<ConnectionState, { status: "connected" }>;
      tabId: number;
      scannedUrl: string;
      tab: ActiveTabSnapshot;
      source: SelectedSourceInfo;
      scan: ScanResult;
      map: MapResponse;
      documents: ExtensionDocumentItem[];
      rows: ReviewRow[];
      filling: boolean;
      errorBanner: string | null;
    }
  | {
      screen: "results";
      backendUrl: string;
      connection: Extract<ConnectionState, { status: "connected" }>;
      tabId: number;
      scannedUrl: string;
      tab: ActiveTabSnapshot;
      source: SelectedSourceInfo;
      scan: ScanResult;
      map: MapResponse;
      documents: ExtensionDocumentItem[];
      rows: ResultRow[];
      savedToLog: boolean;
      logError?: string;
      errorBanner: string | null;
      summary: FillSummary;
      retrying: boolean;
    };

export function isFileRefValue(value: MappedFieldValue): value is FileRefValue {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<FileRefValue>).documentId === "string" &&
    typeof (value as Partial<FileRefValue>).filename === "string"
  );
}

export function createReviewRows(scan: ScanResult, map: MapResponse): ReviewRow[] {
  const mappedById = new Map<string, MappedField>(map.fields.map((field) => [field.fieldId, field]));
  return scan.fields.map((field, idx) => {
    const mapped = mappedById.get(field.fieldId) ?? null;
    const confidence: ConfidenceLevel = mapped?.confidence ?? "none";
    const originalValue: MappedFieldValue = mapped?.value ?? null;
    const included = originalValue !== null && confidence !== "none";
    return {
      index: idx + 1,
      field,
      mapped,
      originalValue,
      value: originalValue,
      included,
      confidence,
      note: mapped?.note ?? null,
    };
  });
}

export function isRowFillable(row: ReviewRow): boolean {
  if (!row.included || row.value === null) {
    return false;
  }
  if (typeof row.value === "string" && row.value === "" && row.originalValue === null) {
    return false;
  }
  return true;
}

export function summarizeReviewRows(rows: ReviewRow[]): {
  total: number;
  matched: number;
  lowConfidence: number;
  noMatch: number;
  includedCount: number;
} {
  let matched = 0;
  let lowConfidence = 0;
  let noMatch = 0;
  let includedCount = 0;
  for (const row of rows) {
    if (row.confidence === "low") {
      lowConfidence += 1;
    } else if (row.confidence === "none") {
      noMatch += 1;
    } else {
      matched += 1;
    }
    if (isRowFillable(row)) {
      includedCount += 1;
    }
  }
  return { total: rows.length, matched, lowConfidence, noMatch, includedCount };
}

export function updateReviewRowValue(
  rows: ReviewRow[],
  fieldId: string,
  nextValue: MappedFieldValue,
): ReviewRow[] {
  return rows.map((row) => {
    if (row.field.fieldId !== fieldId) {
      return row;
    }
    if (nextValue === null) {
      return { ...row, value: null, included: false };
    }
    if (typeof nextValue === "string") {
      if (nextValue === "" && row.originalValue === null) {
        return { ...row, value: null, included: false };
      }
      return { ...row, value: nextValue, included: true };
    }
    return { ...row, value: nextValue, included: true };
  });
}

export function toggleReviewRowIncluded(
  rows: ReviewRow[],
  fieldId: string,
  included: boolean,
): ReviewRow[] {
  return rows.map((row) => {
    if (row.field.fieldId !== fieldId) {
      return row;
    }
    if (included && row.value === null) {
      if (row.field.type === "checkbox") {
        return { ...row, included: true, value: true };
      }
      return row;
    }
    return { ...row, included };
  });
}

export function toOverlayReviewItems(rows: ReviewRow[]): OverlayReviewItem[] {
  return rows.map((row) => ({
    fieldId: row.field.fieldId,
    index: row.index,
    included: isRowFillable(row),
  }));
}

export function buildFillTargets(rows: ReviewRow[]): FillFieldTargetInput[] {
  return rows.map((row) => ({
    fieldId: row.field.fieldId,
    type: row.field.type,
    value: isRowFillable(row) ? row.value : null,
    originalValue: row.originalValue,
    dateFormatHint: row.field.dateFormatHint ?? null,
  }));
}

export function createResultRows(
  scan: ScanResult,
  results: FillItemResult[],
  map?: MapResponse,
): ResultRow[] {
  const byId = new Map(results.map((item) => [item.fieldId, item]));
  const mappedById = new Map((map?.fields ?? []).map((item) => [item.fieldId, item.value]));
  return scan.fields.map((field, idx) => {
    const result = byId.get(field.fieldId) ?? {
      fieldId: field.fieldId,
      finalValue: null,
      edited: false,
      result: "skipped" as const,
      error: null,
    };
    return {
      index: idx + 1,
      field,
      originalValue: mappedById.get(field.fieldId) ?? null,
      result,
      retryValue: result.finalValue,
    };
  });
}

export function updateResultRetryValue(
  rows: ResultRow[],
  fieldId: string,
  nextValue: MappedFieldValue,
): ResultRow[] {
  return rows.map((row) =>
    row.field.fieldId === fieldId ? { ...row, retryValue: nextValue } : row,
  );
}

export function buildRetryPayload(rows: ResultRow[]): {
  targets: FillFieldTargetInput[];
  fieldsMeta: ScannedField[];
  priorResults: FillItemResult[];
} {
  const failed = rows.filter((row) => row.result.result === "failed");
  return {
    targets: failed.map((row) => ({
      fieldId: row.field.fieldId,
      type: row.field.type,
      value: row.retryValue,
      originalValue: row.originalValue,
      dateFormatHint: row.field.dateFormatHint ?? null,
    })),
    fieldsMeta: rows.map((row) => row.field),
    priorResults: rows.map((row) => row.result),
  };
}

export function mergeRetryResults(
  existingRows: ResultRow[],
  retried: FillItemResult[],
): { rows: ResultRow[]; summary: FillSummary } {
  const byId = new Map(retried.map((item) => [item.fieldId, item]));
  const rows = existingRows.map((row) => {
    const updated = byId.get(row.field.fieldId);
    if (updated === undefined) {
      return row;
    }
    return {
      ...row,
      result: updated,
      retryValue: updated.finalValue,
    };
  });
  return { rows, summary: summarizeFillRows(rows) };
}

export function summarizeFillRows(rows: ResultRow[]): FillSummary {
  let filled = 0;
  let failed = 0;
  let skipped = 0;
  let edited = 0;
  for (const row of rows) {
    if (row.result.result === "filled") {
      filled += 1;
    } else if (row.result.result === "failed") {
      failed += 1;
    } else {
      skipped += 1;
    }
    if (row.result.edited) {
      edited += 1;
    }
  }
  return { filled, failed, skipped, edited };
}

export function filterProfiles(
  profiles: ExtensionProfileItem[],
  query: string,
): ExtensionProfileItem[] {
  const q = query.trim().toLowerCase();
  if (q === "") {
    return profiles;
  }
  return profiles.filter(
    (profile) =>
      profile.name.toLowerCase().includes(q) || profile.type.toLowerCase().includes(q),
  );
}

export function filterDocuments(
  documents: ExtensionDocumentItem[],
  query: string,
): ExtensionDocumentItem[] {
  const q = query.trim().toLowerCase();
  if (q === "") {
    return documents;
  }
  return documents.filter(
    (doc) =>
      doc.filename.toLowerCase().includes(q) ||
      (doc.profileTypeHint?.toLowerCase().includes(q) ?? false),
  );
}

export function initialsForName(name: string): string {
  const parts = name
    .trim()
    .split(/[\s\-_]+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return "AF";
  }
  if (parts.length === 1) {
    return (parts[0] ?? "AF").slice(0, 2).toUpperCase();
  }
  return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
}

export function resolveSelectedSource(
  profiles: ExtensionProfileItem[],
  documents: ExtensionDocumentItem[],
  preferredTab: MappingSourceType,
  currentSelection: { type: MappingSourceType; id: string } | null,
): { activeTab: MappingSourceType; selected: SelectedSourceInfo | null } {
  if (preferredTab === "profile") {
    const match =
      currentSelection?.type === "profile"
        ? profiles.find((item) => item.id === currentSelection.id)
        : undefined;
    const chosen = match ?? profiles[0];
    if (!chosen) {
      return { activeTab: "profile", selected: null };
    }
    return {
      activeTab: "profile",
      selected: {
        type: "profile",
        id: chosen.id,
        name: chosen.name,
        meta: `${capitalize(chosen.type)} · ${chosen.fieldCount} fields`,
        initials: initialsForName(chosen.name),
      },
    };
  }

  const match =
    currentSelection?.type === "document"
      ? documents.find((item) => item.id === currentSelection.id)
      : undefined;
  const chosen = match ?? documents[0];
  if (!chosen) {
    return { activeTab: "document", selected: null };
  }
  return {
    activeTab: "document",
    selected: {
      type: "document",
      id: chosen.id,
      name: chosen.filename,
      meta: `${chosen.profileTypeHint ? `${capitalize(chosen.profileTypeHint)} · ` : ""}${chosen.fieldCount} fields`,
      initials: "DOC",
    },
  };
}

function capitalize(value: string): string {
  if (value.length === 0) {
    return value;
  }
  return `${value[0]!.toUpperCase()}${value.slice(1)}`;
}
