import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MappingLogDetail, MappingLogSummary, TokenRead } from "../../api/types";
import { Toaster } from "../../components/Toaster";
import { ToastProvider } from "../../context/ToastContext";
import { emptyPage, server } from "../../test/msw";
import { ExtensionPage } from "./ExtensionPage";

const FROZEN_NOW = new Date("2026-12-12T12:00:00Z");
const SECRET = "af_SECRET_one_time_value";

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>
          <ExtensionPage />
          <Toaster />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

function makeToken(overrides: Partial<TokenRead> = {}): TokenRead {
  return {
    id: "t-1",
    name: "Alex laptop",
    prefix: "af_7Kq2",
    scopes: ["profiles:read"],
    created_via: "connect",
    last_used_at: "2026-12-12T11:58:00Z",
    created_at: "2026-12-02T10:00:00Z",
    ...overrides,
  };
}

function makeLog(overrides: Partial<MappingLogSummary> = {}): MappingLogSummary {
  return {
    id: "m-1",
    page_url: "http://mock-portal/candidates/new",
    page_title: "Add Candidate",
    source: { type: "profile", id: "p-1", name: "Rahul Shah - candidate" },
    token_name: "Alex laptop",
    summary: { total: 10, filled: 9, failed: 0, skipped: 1, edited: 1 },
    confirmed: true,
    created_at: "2026-12-12T11:12:00Z",
    ...overrides,
  };
}

const DETAIL: MappingLogDetail = {
  ...makeLog(),
  fields: [
    {
      field_id: "f1",
      label: "Full name",
      name: "full_name",
      type: "text",
      proposed_value: "Rahul Shah",
      display_value: "Rahul Shah",
      source_key: "full_name",
      confidence: "high",
      method: "rule",
      note: null,
      final_value: "Rahul Shah",
      edited: false,
      result: "filled",
      error: null,
    },
    {
      field_id: "f2",
      label: "Mobile",
      name: "phone",
      type: "tel",
      proposed_value: "111",
      display_value: "111",
      source_key: "phone",
      confidence: "high",
      method: "rule",
      note: null,
      final_value: "222",
      edited: true,
      result: "filled",
      error: null,
    },
    {
      field_id: "f3",
      label: "Expected salary",
      name: "salary",
      type: "text",
      proposed_value: null,
      display_value: null,
      source_key: null,
      confidence: "none",
      method: "rule",
      note: null,
      final_value: null,
      edited: false,
      result: "skipped",
      error: null,
    },
    {
      field_id: "f4",
      label: "City",
      name: "city",
      type: "text",
      proposed_value: "Pune",
      display_value: "Pune",
      source_key: "city",
      confidence: "high",
      method: "rule",
      note: null,
      final_value: "Pune",
      edited: false,
      result: "failed",
      error: "not found",
    },
  ],
};

function useDataHandlers(tokens: TokenRead[] = [makeToken()], logs: MappingLogSummary[] = [makeLog()]) {
  server.use(
    http.get("/api/tokens", () => HttpResponse.json({ items: tokens })),
    http.get("/api/mappings", () => HttpResponse.json(emptyPage(logs))),
    http.get("/api/extension/status", () =>
      HttpResponse.json({ connected: true, active_tokens: tokens.length, last_seen_at: "2026-12-12T11:58:00Z" }),
    ),
  );
}

describe("ExtensionPage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the connection card, tokens and mapping logs", async () => {
    useDataHandlers();
    renderPage();
    expect(await screen.findByRole("heading", { name: "Extension connected" })).toBeInTheDocument();
    expect(await screen.findByText(/Alex laptop · last seen 2 min ago/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Revoke Alex laptop" })).toBeInTheDocument();
    expect(await screen.findByText("9 / 10")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Preview connect page" })).toHaveAttribute(
      "href",
      "/connect-extension",
    );
  });

  it("shows empty states for tokens and logs", async () => {
    useDataHandlers([], []);
    renderPage();
    expect(await screen.findByText("No tokens yet")).toBeInTheDocument();
    expect(await screen.findByText("No mapping logs yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeDisabled();
  });

  it("shows error states with retry for tokens and logs", async () => {
    const failure = () =>
      HttpResponse.json({ error: { code: "internal_error", message: "Service down" } }, { status: 500 });
    server.use(
      http.get("/api/tokens", failure),
      http.get("/api/mappings", failure),
      http.get("/api/extension/status", failure),
    );
    renderPage();
    expect(await screen.findByText("Couldn't load tokens")).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load mapping logs")).toBeInTheDocument();
    expect(await screen.findByText(/Couldn't load the connection status/)).toBeInTheDocument();
  });

  it("shows loading skeletons before data arrives", () => {
    server.use(
      http.get("/api/tokens", () => new Promise(() => undefined)),
      http.get("/api/mappings", () => new Promise(() => undefined)),
      http.get("/api/extension/status", () => new Promise(() => undefined)),
    );
    const { container } = renderPage();
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });

  it("shows the token once and removes it from the DOM and query cache after closing", async () => {
    useDataHandlers();
    server.use(
      http.post("/api/tokens", () =>
        HttpResponse.json(
          { id: "t-2", name: "New one", token: SECRET, prefix: "af_SECR", scopes: [], created_at: "2026-12-12T12:00:00Z" },
          { status: 201 },
        ),
      ),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { queryClient } = renderPage();

    await user.click(await screen.findByRole("button", { name: "Create token" }));
    await user.type(screen.getByLabelText("Token name"), "New one");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Create token" }));

    expect(await screen.findByText(SECRET)).toBeInTheDocument();
    expect(screen.getByText(/won't be shown again/)).toBeInTheDocument();
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(SECRET);
    expect(queryClient.getMutationCache().getAll().map((m) => JSON.stringify(m.state.data))).not.toContain(
      expect.stringContaining(SECRET),
    );

    await user.click(screen.getByRole("button", { name: "I've copied it" }));
    await waitFor(() => expect(screen.queryByText(SECRET)).not.toBeInTheDocument());
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it("asks before revoking and then calls DELETE", async () => {
    useDataHandlers();
    const revoked = vi.fn();
    server.use(
      http.delete("/api/tokens/:id", ({ params }) => {
        revoked(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Revoke Alex laptop" }));
    expect(revoked).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revoked).toHaveBeenCalledWith("t-1"));
    expect(await screen.findByText("Token revoked")).toBeInTheDocument();
  });

  it("shows a message when revoking a token that is already gone", async () => {
    useDataHandlers();
    server.use(
      http.delete("/api/tokens/:id", () =>
        HttpResponse.json({ error: { code: "not_found", message: "Token not found" } }, { status: 404 }),
      ),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Revoke Alex laptop" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke" }));
    expect(await screen.findByText("That token was already revoked.")).toBeInTheDocument();
  });

  it("disconnect revokes the most recently used token after confirmation", async () => {
    const tokens = [
      makeToken({ id: "t-old", name: "Old PC", last_used_at: "2026-12-01T10:00:00Z" }),
      makeToken({ id: "t-new", name: "Alex laptop" }),
    ];
    useDataHandlers(tokens);
    const revoked = vi.fn();
    server.use(
      http.delete("/api/tokens/:id", ({ params }) => {
        revoked(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(revoked).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(revoked).toHaveBeenCalledWith("t-new"));
    expect(revoked).toHaveBeenCalledTimes(1);
  });

  it("shows a toast and no raw JSON when the extension package is missing", async () => {
    useDataHandlers();
    server.use(
      http.get("/api/extension/package", () =>
        HttpResponse.json({ error: { code: "not_found", message: "no build" } }, { status: 404 }),
      ),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Download extension/ }));
    expect(await screen.findByText("Couldn't download the extension")).toBeInTheDocument();
    expect(screen.getByText(/no extension package/i)).toBeInTheDocument();
  });

  it("downloads the package as a blob", async () => {
    useDataHandlers();
    server.use(
      http.get("/api/extension/package", () =>
        HttpResponse.arrayBuffer(new Uint8Array([80, 75]).buffer, {
          headers: { "Content-Type": "application/zip" },
        }),
      ),
    );
    const createUrl = vi.fn(() => "blob:test");
    const revokeUrl = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createUrl, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeUrl, configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Download extension/ }));
    await waitFor(() => expect(createUrl).toHaveBeenCalled());
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it("expands a mapping log to show per-field results", async () => {
    useDataHandlers();
    server.use(http.get("/api/mappings/:id", () => HttpResponse.json(DETAIL)));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Show field mapping for/ }));
    const panel = await screen.findByRole("region", { name: "Field mapping" });
    expect(await within(panel).findByText("Full name")).toBeInTheDocument();
    expect(within(panel).getByText("Filled")).toBeInTheDocument();
    expect(within(panel).getByText("User edited")).toBeInTheDocument();
    expect(within(panel).getByText("111 → 222")).toBeInTheDocument();
    expect(within(panel).getByText("Left empty")).toBeInTheDocument();
    expect(within(panel).getByText("Failed")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Close field mapping" }));
    expect(screen.queryByRole("region", { name: "Field mapping" })).not.toBeInTheDocument();
  });

  it("searches mapping logs by URL", async () => {
    useDataHandlers();
    const seen: Array<string | null> = [];
    server.use(
      http.get("/api/mappings", ({ request }) => {
        seen.push(new URL(request.url).searchParams.get("q"));
        return HttpResponse.json(emptyPage([makeLog()]));
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.type(await screen.findByLabelText("Search by page URL"), "candidates");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(seen).toContain("candidates"));
  });

  it("paginates mapping logs", async () => {
    useDataHandlers();
    const pages: Array<string | null> = [];
    server.use(
      http.get("/api/mappings", ({ request }) => {
        const page = new URL(request.url).searchParams.get("page");
        pages.push(page);
        return HttpResponse.json({ items: [makeLog()], page: Number(page), page_size: 10, total: 25 });
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Next" }));
    await waitFor(() => expect(pages).toContain("2"));
  });
});
