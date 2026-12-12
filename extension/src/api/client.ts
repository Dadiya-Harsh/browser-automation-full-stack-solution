import { API_PATHS, BEARER_SCHEME, REQUEST_TIMEOUT_MS } from "../settings";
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

type FetchFn = typeof fetch;

const snakeToCamel = (key: string): string => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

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

async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    const message = (body as { error?: { message?: unknown } }).error?.message;
    if (typeof message === "string") {
      return message;
    }
  } catch {
    // Body was not JSON; the status line below is enough.
  }
  return `Backend answered ${response.status}.`;
}

export function createApiClient(fetchFn: FetchFn = (...args) => fetch(...args)) {
  async function get(baseUrl: string, path: string, token: string): Promise<unknown> {
    const target = new URL(path, baseUrl);
    // Checked here as well as at input time: stored URLs predate this rule.
    if (!isSecureBackendUrl(target)) {
      throw new ApiError("insecure_url", INSECURE_URL_MESSAGE);
    }
    let response: Response;
    try {
      response = await fetchFn(target.toString(), {
        headers: { Authorization: `${BEARER_SCHEME} ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
    try {
      return camelizeKeys(await response.json());
    } catch {
      throw new ApiError("invalid_response", "The backend sent an unreadable response.");
    }
  }

  return {
    async getMe(baseUrl: string, token: string): Promise<Me> {
      const body = await get(baseUrl, API_PATHS.me, token);
      if (!isMe(body)) {
        throw new ApiError("invalid_response", "The backend sent an unexpected response.");
      }
      return body;
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
