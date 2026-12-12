import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../../App";
import type { CredentialRead } from "../../api/types";
import { Toaster } from "../../components/Toaster";
import { ToastProvider } from "../../context/ToastContext";
import { emptyPage, server } from "../../test/msw";
import { CredentialsPage } from "./CredentialsPage";

const FROZEN_NOW = new Date("2026-12-12T12:00:00Z");

function renderCredentialsPage(initialEntry = "/credentials") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/credentials" element={<CredentialsPage />} />
          </Routes>
          <Toaster />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function makeCredential(overrides: Partial<CredentialRead> = {}): CredentialRead {
  return {
    id: "c-1",
    name: "Mock portal admin",
    site_url: "https://vendors.mock-portal.test",
    username: "vendor-ops@example.com",
    has_password: true,
    has_saved_session: true,
    last_used_at: "2026-12-12T10:00:00Z",
    created_at: "2026-12-09T10:00:00Z",
    ...overrides,
  };
}

describe("CredentialsPage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("wires /credentials through the app router", async () => {
    window.history.replaceState(null, "", "/credentials");
    render(<App />);
    expect(
      await screen.findByText("Portal logins used by workflows. The extension never sees these."),
    ).toBeInTheDocument();
  });

  it("shows error state with retry and recovers to empty state", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let shouldFail = true;

    server.use(
      http.get("/api/credentials", () => {
        if (shouldFail) {
          return HttpResponse.json(
            { error: { code: "internal_error", message: "Service down" } },
            { status: 500 },
          );
        }
        return HttpResponse.json(emptyPage<CredentialRead>());
      }),
    );

    renderCredentialsPage("/credentials");

    expect(await screen.findByText("Couldn't load credentials")).toBeInTheDocument();
    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No credentials saved yet")).toBeInTheDocument();
  });

  it("opens add modal via ?action=new, validates URL/password, and creates a credential", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let createdBody: Record<string, unknown> | null = null;
    let credentials: CredentialRead[] = [];

    server.use(
      http.get("/api/credentials", () => HttpResponse.json(emptyPage(credentials))),
      http.post("/api/credentials", async ({ request }) => {
        createdBody = (await request.json()) as Record<string, unknown>;
        const created = makeCredential({
          id: "c-new",
          name: String(createdBody.name),
          site_url: String(createdBody.site_url),
          username: String(createdBody.username),
          has_saved_session: false,
          last_used_at: null,
        });
        credentials = [created];
        return HttpResponse.json(created, { status: 201 });
      }),
    );

    renderCredentialsPage("/credentials?action=new");

    const modal = await screen.findByRole("dialog", { name: "Add credential" });
    await user.type(within(modal).getByLabelText("Name"), "Mock vendor portal");
    await user.type(within(modal).getByLabelText("Site URL"), "not-a-url");
    await user.type(within(modal).getByLabelText("Username"), "vendor-ops@example.com");
    await user.click(within(modal).getByRole("button", { name: "Save credential" }));

    expect(
      await within(modal).findByText("Enter a valid http:// or https:// URL"),
    ).toBeInTheDocument();
    expect(within(modal).getByText("Enter a password")).toBeInTheDocument();

    const urlInput = within(modal).getByLabelText("Site URL");
    await user.clear(urlInput);
    await user.type(urlInput, "https://vendors.mock-portal.test");

    const passwordInput = within(modal).getByLabelText("Password");
    expect(passwordInput).toHaveAttribute("type", "password");
    await user.type(passwordInput, "correct-horse-42");

    await user.click(within(modal).getByRole("button", { name: "Show password" }));
    expect(passwordInput).toHaveAttribute("type", "text");

    await user.click(within(modal).getByRole("button", { name: "Save credential" }));

    await waitFor(() => {
      expect(createdBody).toEqual({
        name: "Mock vendor portal",
        site_url: "https://vendors.mock-portal.test",
        username: "vendor-ops@example.com",
        password: "correct-horse-42",
      });
    });
    expect(await screen.findByText("Credential added")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add credential" })).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Mock vendor portal")).toBeInTheDocument();
  });

  it("edits credential with write-only password and clear_session", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let patchBody: Record<string, unknown> | null = null;
    let credentials: CredentialRead[] = [makeCredential()];

    server.use(
      http.get("/api/credentials", () => HttpResponse.json(emptyPage(credentials))),
      http.patch("/api/credentials/:id", async ({ params, request }) => {
        patchBody = (await request.json()) as Record<string, unknown>;
        const updated = makeCredential({
          id: String(params.id),
          name: String(patchBody.name ?? "Mock portal admin"),
          has_saved_session: !patchBody.clear_session,
        });
        credentials = [updated];
        return HttpResponse.json(updated);
      }),
    );

    renderCredentialsPage("/credentials");

    expect(await screen.findByText("Mock portal admin")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Mock portal admin" }));

    const editModal = await screen.findByRole("dialog", { name: "Edit credential" });
    const passwordInput = within(editModal).getByLabelText("Password");
    expect(passwordInput).toHaveValue("");

    const nameInput = within(editModal).getByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Mock portal v2");
    await user.click(within(editModal).getByLabelText("Clear saved browser session"));
    await user.click(within(editModal).getByRole("button", { name: "Save credential" }));

    await waitFor(() => {
      expect(patchBody).toEqual({
        name: "Mock portal v2",
        site_url: "https://vendors.mock-portal.test",
        username: "vendor-ops@example.com",
        clear_session: true,
      });
    });
    expect(patchBody).not.toHaveProperty("password");
    expect(await screen.findByText("Credential updated")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit credential" })).not.toBeInTheDocument();
    });
  });

  it("handles 409 conflict and force delete on credentials", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let forceDeleted = false;
    let credentials: CredentialRead[] = [makeCredential()];

    server.use(
      http.get("/api/credentials", () => HttpResponse.json(emptyPage(credentials))),
      http.delete("/api/credentials/:id", ({ params, request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("force") !== "true") {
          return HttpResponse.json(
            {
              error: {
                code: "conflict",
                message: "Credential is used by a workflow; pass force=true to delete it anyway",
              },
            },
            { status: 409 },
          );
        }
        forceDeleted = true;
        credentials = credentials.filter((c) => c.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderCredentialsPage("/credentials");

    await user.click(await screen.findByRole("button", { name: "Delete Mock portal admin" }));
    const deleteModal = await screen.findByRole("dialog", { name: "Delete credential?" });
    await user.click(within(deleteModal).getByRole("button", { name: "Delete" }));

    expect(
      await within(deleteModal).findByText(
        "Credential is used by a workflow; pass force=true to delete it anyway",
      ),
    ).toBeInTheDocument();

    await user.click(within(deleteModal).getByRole("button", { name: "Delete anyway" }));
    await waitFor(() => {
      expect(forceDeleted).toBe(true);
    });
    expect(await screen.findByText("Credential deleted")).toBeInTheDocument();
  });

  it("paginates credentials and clamps back to page 1 on delete", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let page2Items: CredentialRead[] = [
      makeCredential({ id: "c-21", name: "Page 2 Credential" }),
    ];

    server.use(
      http.get("/api/credentials", ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get("page") ?? "1");
        if (page === 2) {
          return HttpResponse.json({
            items: page2Items,
            page: 2,
            page_size: 20,
            total: 20 + page2Items.length,
          });
        }
        return HttpResponse.json({
          items: [makeCredential({ id: "c-1", name: "Page 1 Credential" })],
          page: 1,
          page_size: 20,
          total: 20 + page2Items.length,
        });
      }),
      http.delete("/api/credentials/:id", ({ params }) => {
        page2Items = page2Items.filter((c) => c.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderCredentialsPage("/credentials");

    expect(await screen.findByText("Page 1 Credential")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Page 2 Credential")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete Page 2 Credential" }));
    const deleteModal = await screen.findByRole("dialog", { name: "Delete credential?" });
    await user.click(within(deleteModal).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Page 1 Credential")).toBeInTheDocument();
  });
});
