import {
  AI_REQUEST_TIMEOUT_MS,
  API_PATHS,
  BEARER_SCHEME,
  FILE_ENCODING_CHUNK_SIZE,
  REQUEST_TIMEOUT_MS,
} from "../settings";
import type {
  ExtensionDocumentItem,
  ExtensionProfileItem,
  FilePayload,
  FillItemResult,
  MapResponse,
  SaveMappingsResponse,
  ScannedField,
  ScannedPage,
} from "../types/forms";
import { INSECURE_URL_MESSAGE, isSecureBackendUrl } from "../url";

export type ApiErrorKind =
  | "unauthorized"
  | "network"
  | "http"
  | "invalid_response"
  | "insecure_url";

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Me = {
  user: { id: string; email: string };
  token: { id: string; name: string; scopes: string[] };
};

export type ConnectExchange = {
  token: string;
  tokenId: string;
  user: { id: string; email: string };
};

export type ListSourceParams = {
  q?: string;
  type?: string;
};

export type MapFormRequest = {
  profileId?: string | null;
  documentId?: string | null;
  page: ScannedPage;
  fields: ScannedField[];
};

type FetchFn = typeof fetch;

const HTTP_STATUS_FALLBACKS: Record<number, string> = {
  403: "Your token does not have permission for this action.",
  404: "The requested item was not found.",
  409: "The selected document is not ready yet.",
  422: "The submitted form data could not be validated.",
  502: "The AI provider could not complete mapping. Try again.",
};

const snakeToCamel = (key: string): string =>
  key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

const camelToSnake = (key: string): string =>
  key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

// snake_case lives only on the wire; everything inside the extension is camelCase.
export function camelizeKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(camelizeKeys);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [snakeToCamel(key), camelizeKeys(inner)]),
    );
  }
  return value;
}

export function snakeizeKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(snakeizeKeys);
  }
  if (typeof value === "object" && value !== null) {
    const entries: Array<[string, unknown]> = [];
    for (const [key, inner] of Object.entries(value)) {
      if (inner !== undefined) {
        entries.push([camelToSnake(key), snakeizeKeys(inner)]);
      }
    }
    return Object.fromEntries(entries);
  }
  return value;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += FILE_ENCODING_CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + FILE_ENCODING_CHUNK_SIZE);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(""));
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function isMe(value: unknown): value is Me {
  const me = value as Partial<Me> | null;
  return (
    typeof me?.user?.id === "string" &&
    typeof me.user.email === "string" &&
    typeof me.token?.id === "string" &&
    typeof me.token.name === "string" &&
    Array.isArray(me.token.scopes)
  );
}

function isConnectExchange(value: unknown): value is ConnectExchange {
  const body = value as Partial<ConnectExchange> | null;
  return (
    typeof body?.token === "string" &&
    body.token !== "" &&
    typeof body.tokenId === "string" &&
    typeof body.user?.id === "string" &&
    typeof body.user.email === "string"
  );
}

function isProfileItem(value: unknown): value is ExtensionProfileItem {
  if (!isObject(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    typeof value.fieldCount === "number"
  );
}

function isDocumentItem(value: unknown): value is ExtensionDocumentItem {
  if (!isObject(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.filename === "string" &&
    typeof value.mimeType === "string" &&
    typeof value.fieldCount === "number"
  );
}

function isMappedField(value: unknown): boolean {
  if (!isObject(value)) {
    return false;
  }
  const confidence = value.confidence;
  const method = value.method;
  return (
    typeof value.fieldId === "string" &&
    (confidence === "high" || confidence === "medium" || confidence === "low" || confidence === "none") &&
    (method === "rule" || method === "ai" || method === "cache")
  );
}

function isMapResponse(value: unknown): value is MapResponse {
  if (!isObject(value)) {
    return false;
  }
  const source = value.source;
  const summary = value.summary;
  const ai = value.ai;
  return (
    typeof value.mappingId === "string" &&
    isObject(source) &&
    (source.type === "profile" || source.type === "document") &&
    typeof source.id === "string" &&
    typeof source.name === "string" &&
    isObject(summary) &&
    typeof summary.total === "number" &&
    typeof summary.matched === "number" &&
    typeof summary.lowConfidence === "number" &&
    typeof summary.noMatch === "number" &&
    Array.isArray(value.fields) &&
    value.fields.every(isMappedField) &&
    isObject(ai) &&
    typeof ai.used === "boolean"
  );
}

function isSaveMappingsResponse(value: unknown): value is SaveMappingsResponse {
  if (!isObject(value) || typeof value.mappingId !== "string" || !isObject(value.summary)) {
    return false;
  }
  const { filled, failed, skipped, edited } = value.summary;
  return (
    typeof filled === "number" &&
    typeof failed === "number" &&
    typeof skipped === "number" &&
    typeof edited === "number"
  );
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    const message = (body as { error?: { message?: unknown } }).error?.message;
    if (typeof message === "string" && message.trim() !== "") {
      return message;
    }
  } catch {
    // Body was not JSON; fall back to status text below.
  }
  return HTTP_STATUS_FALLBACKS[response.status] ?? `Backend answered ${response.status}.`;
}

function buildUrl(baseUrl: string, path: string, params?: ListSourceParams): URL {
  const target = new URL(path, baseUrl);
  if (params?.q !== undefined && params.q !== "") {
    target.searchParams.set("q", params.q);
  }
  if (params?.type !== undefined && params.type !== "") {
    target.searchParams.set("type", params.type);
  }
  // Checked here as well as at input time: stored URLs predate this rule.
  if (!isSecureBackendUrl(target)) {
    throw new ApiError("insecure_url", INSECURE_URL_MESSAGE);
  }
  return target;
}

function filenameFromResponse(response: Response, documentId: string): string {
  const xFilename = response.headers.get("X-Filename")?.trim();
  if (xFilename) {
    return xFilename;
  }
  const disposition = response.headers.get("Content-Disposition");
  const match = disposition?.match(/filename="?([^";]+)"?/i);
  if (match?.[1]) {
    return match[1];
  }
  return `document-${documentId}`;
}

export function createApiClient(fetchFn: FetchFn = (...args) => fetch(...args)) {
  async function send(
    target: URL,
    token: string | null,
    init: { method: "GET" | "POST"; body?: string; accept: string; timeoutMs?: number },
  ): Promise<Response> {
    const headers: Record<string, string> = { Accept: init.accept };
    // The connect exchange has no token yet: the one-time code is the proof.
    if (token !== null) {
      headers.Authorization = `${BEARER_SCHEME} ${token}`;
    }
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    let response: Response;
    try {
      response = await fetchFn(target.toString(), {
        method: init.method,
        headers,
        body: init.body,
        signal: AbortSignal.timeout(init.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : "error";
      throw new ApiError("network", `Could not reach the backend (${reason}).`);
    }
    if (response.status === 401) {
      throw new ApiError("unauthorized", "The token was rejected.", 401);
    }
    if (!response.ok) {
      throw new ApiError("http", await errorMessage(response), response.status);
    }
    return response;
  }

  async function requestJson(
    baseUrl: string,
    path: string,
    token: string | null,
    options: {
      method: "GET" | "POST";
      params?: ListSourceParams;
      body?: unknown;
      timeoutMs?: number;
    } = { method: "GET" },
  ): Promise<unknown> {
    const target = buildUrl(baseUrl, path, options.params);
    const response = await send(target, token, {
      method: options.method,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      accept: "application/json",
      timeoutMs: options.timeoutMs,
    });
    try {
      return camelizeKeys(await response.json());
    } catch {
      throw new ApiError("invalid_response", "The backend sent an unreadable response.");
    }
  }

  return {
    async getMe(baseUrl: string, token: string): Promise<Me> {
      const body = await requestJson(baseUrl, API_PATHS.me, token);
      if (!isMe(body)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected response.");
      }
      return body;
    },

    async exchangeConnectCode(baseUrl: string, code: string): Promise<ConnectExchange> {
      const body = await requestJson(baseUrl, API_PATHS.connectExchange, null, {
        method: "POST",
        body: { code },
      });
      if (!isConnectExchange(body)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected response.");
      }
      return body;
    },

    async getProfiles(
      baseUrl: string,
      token: string,
      params?: ListSourceParams,
    ): Promise<ExtensionProfileItem[]> {
      const body = await requestJson(baseUrl, API_PATHS.profiles, token, { method: "GET", params });
      if (!isObject(body) || !Array.isArray(body.items) || !body.items.every(isProfileItem)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected profiles response.");
      }
      return body.items;
    },

    async getDocuments(
      baseUrl: string,
      token: string,
      params?: ListSourceParams,
    ): Promise<ExtensionDocumentItem[]> {
      const body = await requestJson(baseUrl, API_PATHS.documents, token, { method: "GET", params });
      if (!isObject(body) || !Array.isArray(body.items) || !body.items.every(isDocumentItem)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected documents response.");
      }
      return body.items;
    },

    async mapForm(baseUrl: string, token: string, payload: MapFormRequest): Promise<MapResponse> {
      const wireBody = {
        profile_id: payload.profileId ?? null,
        document_id: payload.documentId ?? null,
        page: snakeizeKeys(payload.page),
        fields: snakeizeKeys(payload.fields),
      };
      const body = await requestJson(baseUrl, API_PATHS.map, token, {
        method: "POST",
        body: wireBody,
        timeoutMs: AI_REQUEST_TIMEOUT_MS,
      });
      if (!isMapResponse(body)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected mapping response.");
      }
      return body;
    },

    async saveMappings(
      baseUrl: string,
      token: string,
      mappingId: string,
      results: FillItemResult[],
    ): Promise<SaveMappingsResponse> {
      const wireBody = {
        mapping_id: mappingId,
        results: snakeizeKeys(results),
      };
      const body = await requestJson(baseUrl, API_PATHS.mappings, token, {
        method: "POST",
        body: wireBody,
      });
      if (!isSaveMappingsResponse(body)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected mapping log response.");
      }
      return body;
    },

    async fetchDocumentFile(baseUrl: string, token: string, documentId: string): Promise<FilePayload> {
      const target = buildUrl(baseUrl, API_PATHS.documentFile(documentId));
      const response = await send(target, token, {
        method: "GET",
        accept: "*/*",
        timeoutMs: AI_REQUEST_TIMEOUT_MS,
      });
      const rawType = response.headers.get("Content-Type")?.split(";")[0]?.trim();
      const mimeType = rawType || "application/octet-stream";
      const filename = filenameFromResponse(response, documentId);
      const buffer = await response.arrayBuffer();
      return {
        documentId,
        filename,
        mimeType,
        base64Data: arrayBufferToBase64(buffer),
      };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
