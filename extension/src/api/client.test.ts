import { describe, expect, it, vi } from "vitest";

import { ApiError, camelizeKeys, createApiClient } from "./client";

const ME = {
  user: { id: "u1", email: "a@b.c" },
  token: { id: "t1", name: "Laptop", scopes: ["profiles:read"] },
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

async function failure(fetchFn: typeof fetch): Promise<ApiError> {
  try {
    await createApiClient(fetchFn).getMe("https://b", "secret");
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected failure");
}

describe("api client", () => {
  it("refuses to send the token to a remote http backend", async () => {
    const fetchFn = vi.fn(async () => json(200, ME));
    const client = createApiClient(fetchFn as unknown as typeof fetch);
    await expect(client.getMe("http://dash.example.com", "secret")).rejects.toMatchObject({
      kind: "insecure_url",
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("sends the Bearer token and returns camelCase data", async () => {
    const fetchFn = vi.fn(async () => json(200, ME));
    const me = await createApiClient(fetchFn as unknown as typeof fetch).getMe("https://b", "secret");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://b/api/extension/me");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
    expect(me.user.email).toBe("a@b.c");
  });

  it("maps 401 to unauthorized", async () => {
    const error = await failure((async () => json(401, {})) as typeof fetch);
    expect(error).toMatchObject({ kind: "unauthorized", status: 401 });
  });

  it("maps a thrown fetch to network without leaking the token", async () => {
    const error = await failure((async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch);
    expect(error.kind).toBe("network");
    expect(error.message).not.toContain("secret");
  });

  it("maps other statuses to http using the backend message", async () => {
    const error = await failure((async () => json(500, { error: { message: "boom" } })) as typeof fetch);
    expect(error).toMatchObject({ kind: "http", status: 500, message: "boom" });
  });

  it("maps a wrong-shaped body to invalid_response", async () => {
    const error = await failure((async () => json(200, { nope: true })) as typeof fetch);
    expect(error.kind).toBe("invalid_response");
  });

  it("maps a non-JSON success body to invalid_response", async () => {
    const error = await failure((async () => new Response("<html>", { status: 200 })) as typeof fetch);
    expect(error.kind).toBe("invalid_response");
  });
});

describe("camelizeKeys", () => {
  it("converts nested snake_case keys", () => {
    expect(camelizeKeys({ last_seen_at: 1, items: [{ field_count: 2 }] })).toEqual({
      lastSeenAt: 1,
      items: [{ fieldCount: 2 }],
    });
  });
});
