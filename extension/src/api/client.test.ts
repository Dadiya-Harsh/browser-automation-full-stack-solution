import { describe, expect, it, vi } from "vitest";

import { AI_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "../settings";
import { ApiError, arrayBufferToBase64, camelizeKeys, createApiClient, snakeizeKeys } from "./client";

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

  it("fetches profiles with query params and camelizes items", async () => {
    const fetchFn = vi.fn(async () =>
      json(200, {
        items: [
          {
            id: "p1",
            name: "Rahul Shah",
            type: "candidate",
            field_count: 10,
            last_used_at: "2026-12-10T17:00:00Z",
          },
        ],
      }),
    );
    const profiles = await createApiClient(fetchFn as unknown as typeof fetch).getProfiles(
      "https://b",
      "secret",
      { q: "rahul", type: "candidate" },
    );
    const [url] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://b/api/extension/profiles?q=rahul&type=candidate");
    expect(profiles).toEqual([
      {
        id: "p1",
        name: "Rahul Shah",
        type: "candidate",
        fieldCount: 10,
        lastUsedAt: "2026-12-10T17:00:00Z",
      },
    ]);
  });

  it("fetches done documents and camelizes items", async () => {
    const fetchFn = vi.fn(async () =>
      json(200, {
        items: [
          {
            id: "d1",
            filename: "resume.pdf",
            mime_type: "application/pdf",
            profile_type_hint: "candidate",
            field_count: 12,
            created_at: "2026-12-10T16:00:00Z",
          },
        ],
      }),
    );
    const docs = await createApiClient(fetchFn as unknown as typeof fetch).getDocuments("https://b", "secret");
    expect(docs[0]).toMatchObject({
      id: "d1",
      filename: "resume.pdf",
      mimeType: "application/pdf",
      profileTypeHint: "candidate",
      fieldCount: 12,
    });
  });

  it("posts mapForm in snake_case and returns camelCase MapResponse including partial flag", async () => {
    const fetchFn = vi.fn(async () =>
      json(200, {
        mapping_id: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        summary: { total: 2, matched: 1, low_confidence: 1, no_match: 0 },
        fields: [
          {
            field_id: "af-1",
            value: "1998-04-12",
            display_value: "12 Apr 1998",
            source_key: "date_of_birth",
            confidence: "high",
            method: "rule",
            note: null,
          },
          {
            field_id: "af-2",
            value: { document_id: "d1", filename: "resume.pdf" },
            display_value: "resume.pdf",
            source_key: "files.resume",
            confidence: "low",
            method: "rule",
            note: "Assumed resume",
          },
        ],
        ai: { used: false, provider: null, model: null, cached: false },
        partial: true,
      }),
    );
    const result = await createApiClient(fetchFn as unknown as typeof fetch).mapForm(
      "https://b",
      "secret",
      {
        profileId: "p1",
        page: { url: "https://site/form", title: "Apply", formHeading: "Personal" },
        fields: [
          {
            fieldId: "af-1",
            tag: "input",
            type: "date",
            name: "dob",
            id: null,
            label: "DOB",
            placeholder: null,
            ariaLabel: "Birth date",
            required: false,
            section: null,
            options: null,
            currentValue: "",
            dateFormatHint: "DD/MM/YYYY",
          },
        ],
      },
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://b/api/extension/map");
    expect(init.method).toBe("POST");
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({
      profile_id: "p1",
      document_id: null,
      page: { url: "https://site/form", title: "Apply", form_heading: "Personal" },
      fields: [
        {
          field_id: "af-1",
          aria_label: "Birth date",
          current_value: "",
          date_format_hint: "DD/MM/YYYY",
        },
      ],
    });
    expect(result.mappingId).toBe("m1");
    expect(result.summary.lowConfidence).toBe(1);
    expect(result.partial).toBe(true);
    expect(result.fields[1]?.value).toEqual({ documentId: "d1", filename: "resume.pdf" });
  });

  it.each([
    [401, "unauthorized", "The token was rejected."],
    [403, "http", "err-403"],
    [409, "http", "err-409"],
    [422, "http", "err-422"],
    [502, "http", "err-502"],
  ] as const)("mapForm handles %i status cleanly", async (status, expectedKind, expectedMessage) => {
    const fetchFn = vi.fn(async () => json(status, { error: { message: `err-${status}` } }));
    const client = createApiClient(fetchFn as unknown as typeof fetch);
    await expect(
      client.mapForm("https://b", "secret", {
        documentId: "d1",
        page: { url: "https://site", title: "Form", formHeading: null },
        fields: [],
      }),
    ).rejects.toMatchObject({ kind: expectedKind, status, message: expectedMessage });
  });

  it("saveMappings sends snake_case results and returns camelCase summary", async () => {
    const fetchFn = vi.fn(async () =>
      json(201, {
        mapping_id: "m1",
        summary: { filled: 1, failed: 0, skipped: 1, edited: 1 },
      }),
    );
    const saved = await createApiClient(fetchFn as unknown as typeof fetch).saveMappings(
      "https://b",
      "secret",
      "m1",
      [
        { fieldId: "af-1", finalValue: "Rahul", edited: false, result: "filled", error: null },
        { fieldId: "af-2", finalValue: null, edited: true, result: "skipped", error: null },
      ],
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://b/api/extension/mappings");
    expect(JSON.parse(init.body as string)).toEqual({
      mapping_id: "m1",
      results: [
        { field_id: "af-1", final_value: "Rahul", edited: false, result: "filled", error: null },
        { field_id: "af-2", final_value: null, edited: true, result: "skipped", error: null },
      ],
    });
    expect(saved).toEqual({
      mappingId: "m1",
      summary: { filled: 1, failed: 0, skipped: 1, edited: 1 },
    });
  });

  it("fetchDocumentFile reads Content-Type and X-Filename and encodes large binary bodies safely", async () => {
    const bytes = new Uint8Array(20_000);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = i % 251;
    }
    const fetchFn = vi.fn(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": "application/pdf; charset=binary",
            "X-Filename": "rahul_resume.pdf",
          },
        }),
    );
    const file = await createApiClient(fetchFn as unknown as typeof fetch).fetchDocumentFile(
      "https://b",
      "secret",
      "doc-1",
    );
    expect(file.documentId).toBe("doc-1");
    expect(file.filename).toBe("rahul_resume.pdf");
    expect(file.mimeType).toBe("application/pdf");
    expect(file.base64Data).toBe(arrayBufferToBase64(bytes.buffer));
  });

  it("fetchDocumentFile falls back to Content-Disposition filename when X-Filename is absent", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": 'attachment; filename="fallback_cv.pdf"',
          },
        }),
    );
    const file = await createApiClient(fetchFn as unknown as typeof fetch).fetchDocumentFile(
      "https://b",
      "secret",
      "doc-2",
    );
    expect(file.filename).toBe("fallback_cv.pdf");
  });

  it("rejects invalid payloads for getProfiles, getDocuments, mapForm, and saveMappings", async () => {
    const client = createApiClient((async () => json(200, { items: [{ id: 123 }] })) as typeof fetch);
    await expect(client.getProfiles("https://b", "secret")).rejects.toMatchObject({ kind: "invalid_response" });
    await expect(client.getDocuments("https://b", "secret")).rejects.toMatchObject({ kind: "invalid_response" });
    await expect(client.saveMappings("https://b", "secret", "m1", [])).rejects.toMatchObject({
      kind: "invalid_response",
    });

    const badMapClient = createApiClient((async () =>
      json(200, {
        mapping_id: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        summary: { total: 1, matched: 1, low_confidence: 0, no_match: 0 },
        fields: [{ field_id: "af-1", confidence: "invalid", method: "rule" }],
        ai: { used: false },
      })) as typeof fetch);
    await expect(
      badMapClient.mapForm("https://b", "secret", {
        profileId: "p1",
        page: { url: "https://site", title: "Form", formHeading: null },
        fields: [],
      }),
    ).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("uses AI_REQUEST_TIMEOUT_MS for mapForm and fetchDocumentFile and REQUEST_TIMEOUT_MS for getProfiles", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes("/profiles")) {
        return json(200, { items: [] });
      }
      if (url.includes("/map")) {
        return json(200, {
          mapping_id: "m1",
          source: { type: "profile", id: "p1", name: "Rahul" },
          summary: { total: 0, matched: 0, low_confidence: 0, no_match: 0 },
          fields: [],
          ai: { used: false },
        });
      }
      return new Response(new Uint8Array([1]), { status: 200 });
    });
    const client = createApiClient(fetchFn as unknown as typeof fetch);
    await client.getProfiles("https://b", "secret");
    await client.mapForm("https://b", "secret", {
      profileId: "p1",
      page: { url: "https://site", title: "Form", formHeading: null },
      fields: [],
    });
    await client.fetchDocumentFile("https://b", "secret", "d1");
    expect(timeoutSpy).toHaveBeenNthCalledWith(1, REQUEST_TIMEOUT_MS);
    expect(timeoutSpy).toHaveBeenNthCalledWith(2, AI_REQUEST_TIMEOUT_MS);
    expect(timeoutSpy).toHaveBeenNthCalledWith(3, AI_REQUEST_TIMEOUT_MS);
    timeoutSpy.mockRestore();
  });
});

describe("key conversion helpers", () => {
  it("camelizeKeys converts nested snake_case keys", () => {
    expect(camelizeKeys({ last_seen_at: 1, items: [{ field_count: 2 }] })).toEqual({
      lastSeenAt: 1,
      items: [{ fieldCount: 2 }],
    });
  });

  it("snakeizeKeys converts nested camelCase keys and omits undefined", () => {
    expect(
      snakeizeKeys({
        fieldId: "af-1",
        ariaLabel: null,
        dateFormatHint: undefined,
        options: [{ optionValue: "IN" }],
      }),
    ).toEqual({
      field_id: "af-1",
      aria_label: null,
      options: [{ option_value: "IN" }],
    });
  });
});

describe("exchangeConnectCode", () => {
  const EXCHANGE = { token: "af_x", token_id: "t1", user: { id: "u1", email: "a@b.c" } };

  it("posts the code without any Authorization header and camelizes the answer", async () => {
    const fetchFn = vi.fn(async () => json(200, EXCHANGE));
    const result = await createApiClient(fetchFn as unknown as typeof fetch).exchangeConnectCode(
      "https://b",
      "cx_1",
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://b/api/extension/connect/exchange");
    expect(init.body).toBe(JSON.stringify({ code: "cx_1" }));
    expect(init.headers as Record<string, string>).not.toHaveProperty("Authorization");
    expect(result).toEqual({ token: "af_x", tokenId: "t1", user: { id: "u1", email: "a@b.c" } });
  });

  it("surfaces 400 and 429 with their status and refuses remote http", async () => {
    const bad = createApiClient((async () => json(400, { error: { code: "invalid_code" } })) as typeof fetch);
    await expect(bad.exchangeConnectCode("https://b", "cx_1")).rejects.toMatchObject({ status: 400 });
    const limited = createApiClient((async () => json(429, {})) as typeof fetch);
    await expect(limited.exchangeConnectCode("https://b", "cx_1")).rejects.toMatchObject({ status: 429 });
    await expect(bad.exchangeConnectCode("http://remote.example.com", "cx_1")).rejects.toMatchObject({
      kind: "insecure_url",
    });
  });

  it("rejects a malformed success body", async () => {
    const client = createApiClient((async () => json(200, { token: "" })) as typeof fetch);
    await expect(client.exchangeConnectCode("https://b", "cx_1")).rejects.toMatchObject({
      kind: "invalid_response",
    });
  });
});
