import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../../App";
import type { DocumentRead, DocumentSummary, ProfileRead } from "../../api/types";
import { Toaster } from "../../components/Toaster";
import { ToastProvider } from "../../context/ToastContext";
import { emptyPage, server } from "../../test/msw";
import { DataPage } from "./DataPage";

const FROZEN_NOW = new Date("2026-12-12T12:00:00Z");

function renderDataPage(initialEntry = "/data") {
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
            <Route path="/data" element={<DataPage />} />
          </Routes>
          <Toaster />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function makeProfile(overrides: Partial<ProfileRead> = {}): ProfileRead {
  return {
    id: "p-1",
    name: "Rahul Shah - candidate",
    type: "candidate",
    data: {
      full_name: "Rahul Shah",
      email: "rahul.shah@example.com",
      skills: ["Python", "SQL"],
    },
    files: { resume: "d-1" },
    source_document_id: "d-1",
    field_count: 3,
    last_used_at: "2026-12-12T10:00:00Z",
    created_at: "2026-12-10T16:05:00Z",
    updated_at: "2026-12-10T16:05:00Z",
    ...overrides,
  };
}

function makeDocumentSummary(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: "d-1",
    filename: "rahul_shah_resume.pdf",
    mime_type: "application/pdf",
    size_bytes: 184233,
    status: "done",
    profile_type_hint: "candidate",
    error: null,
    created_at: "2026-12-10T16:00:00Z",
    ...overrides,
  };
}

function makeDocumentRead(overrides: Partial<DocumentRead> = {}): DocumentRead {
  return {
    ...makeDocumentSummary(),
    extracted_data: {
      full_name: { value: "Rahul Shah", confidence: "high" },
      phone: { value: "+91 90000 00000", confidence: "low" },
      skills: { value: ["Python", "SQL"], confidence: "high" },
    },
    ...overrides,
  };
}

describe("DataPage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("wires /data through the app router", async () => {
    window.history.replaceState(null, "", "/data");
    render(<App />);
    expect(await screen.findByRole("tab", { name: /Profiles/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Documents/i })).toBeInTheDocument();
  });

  it("shows profiles error state with retry and recovers to empty state", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let shouldFail = true;

    server.use(
      http.get("/api/profiles", () => {
        if (shouldFail) {
          return HttpResponse.json(
            { error: { code: "internal_error", message: "Database unavailable" } },
            { status: 500 },
          );
        }
        return HttpResponse.json(emptyPage<ProfileRead>());
      }),
    );

    renderDataPage("/data");

    expect(await screen.findByText("Couldn't load profiles")).toBeInTheDocument();
    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
  });

  it("filters profiles by type and search query", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const profiles = [
      makeProfile({ id: "p-1", name: "Rahul Shah - candidate", type: "candidate" }),
      makeProfile({
        id: "p-2",
        name: "Acme Supplies - vendor",
        type: "vendor",
        data: { company_name: "Acme Supplies" },
        field_count: 1,
      }),
    ];

    server.use(
      http.get("/api/profiles", ({ request }) => {
        const url = new URL(request.url);
        const type = url.searchParams.get("type");
        const q = url.searchParams.get("q")?.toLowerCase();
        const filtered = profiles.filter((p) => {
          if (type && p.type !== type) {
            return false;
          }
          if (q && !p.name.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });
        return HttpResponse.json(emptyPage(filtered));
      }),
    );

    renderDataPage("/data");

    expect(await screen.findByText("Rahul Shah - candidate")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Vendor" }));
    await waitFor(() => {
      expect(screen.queryByText("Rahul Shah - candidate")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Acme Supplies - vendor")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByLabelText("Search profiles"), "Rahul");
    await waitFor(() => {
      expect(screen.queryByText("Acme Supplies - vendor")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Rahul Shah - candidate")).toBeInTheDocument();
  });

  it("creates a profile using the New profile drawer", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let profiles: ProfileRead[] = [];

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage(profiles))),
      http.post("/api/profiles", async ({ request }) => {
        const body = (await request.json()) as {
          name: string;
          type: ProfileRead["type"];
          data: Record<string, unknown>;
        };
        const created = makeProfile({
          id: "p-created",
          name: body.name,
          type: body.type,
          data: body.data,
          field_count: Object.keys(body.data).length,
          files: {},
          source_document_id: null,
        });
        profiles = [created];
        return HttpResponse.json(created, { status: 201 });
      }),
    );

    renderDataPage("/data");

    await user.click(await screen.findByRole("button", { name: "New profile" }));
    const dialog = await screen.findByRole("dialog", { name: "New profile" });
    await user.type(within(dialog).getByLabelText("Profile name"), "Invoice 42");
    await user.selectOptions(within(dialog).getByLabelText("Type"), "invoice");
    await user.type(within(dialog).getByLabelText("Field key 1"), "invoice_number");
    await user.type(within(dialog).getByLabelText("Field value for invoice_number"), "INV-0042");
    await user.click(within(dialog).getByRole("button", { name: "Create profile" }));

    expect(await screen.findByText("Profile created")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "New profile" })).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Invoice 42")).toBeInTheDocument();
  });

  it("preserves nested objects, booleans, and numbers when editing a profile", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let patchData: Record<string, unknown> | null = null;
    const initialProfile = makeProfile({
      id: "p-nested",
      name: "Complex profile",
      data: {
        full_name: "Rahul Shah",
        years: 5,
        willing_to_relocate: true,
        address: { street: "Flat 4", city: "Ahmedabad" },
      },
      field_count: 4,
    });

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([initialProfile]))),
      http.patch("/api/profiles/p-nested", async ({ request }) => {
        const body = (await request.json()) as { data: Record<string, unknown> };
        patchData = body.data;
        return HttpResponse.json({ ...initialProfile, data: body.data });
      }),
    );

    renderDataPage("/data");

    await user.click(await screen.findByRole("button", { name: "Complex profile" }));
    const drawer = await screen.findByRole("dialog", { name: "Complex profile" });
    const fullNameInput = within(drawer).getByLabelText("Field value for full_name");
    await user.clear(fullNameInput);
    await user.type(fullNameInput, "Rahul V. Shah");
    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(patchData).toEqual({
        full_name: "Rahul V. Shah",
        years: 5,
        willing_to_relocate: true,
        address: { street: "Flat 4", city: "Ahmedabad" },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Complex profile" })).not.toBeInTheDocument();
    });
  });

  it("keeps ProfileDrawer open when Escape dismisses ConfirmDeleteModal and handles 409 force delete", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let profiles: ProfileRead[] = [makeProfile()];
    let forceDeleted = false;

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage(profiles))),
      http.delete("/api/profiles/:id", ({ params, request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("force") !== "true") {
          return HttpResponse.json(
            {
              error: {
                code: "conflict",
                message: "Profile is used by a workflow. Pass force=true to delete it anyway.",
              },
            },
            { status: 409 },
          );
        }
        forceDeleted = true;
        profiles = profiles.filter((p) => p.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderDataPage("/data");

    await user.click(await screen.findByRole("button", { name: "Rahul Shah - candidate" }));
    const drawer = await screen.findByRole("dialog", { name: "Rahul Shah - candidate" });
    await user.click(within(drawer).getByRole("button", { name: "Delete profile" }));

    expect(await screen.findByRole("dialog", { name: "Delete profile?" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Delete profile?" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("dialog", { name: "Rahul Shah - candidate" })).toBeInTheDocument();

    await user.click(within(drawer).getByRole("button", { name: "Delete profile" }));
    const confirmModal = await screen.findByRole("dialog", { name: "Delete profile?" });
    await user.click(within(confirmModal).getByRole("button", { name: "Delete" }));
    expect(
      await within(confirmModal).findByText(
        "Profile is used by a workflow. Pass force=true to delete it anyway.",
      ),
    ).toBeInTheDocument();

    await user.click(within(confirmModal).getByRole("button", { name: "Delete anyway" }));
    await waitFor(() => {
      expect(forceDeleted).toBe(true);
    });
    expect(await screen.findByText("Profile deleted")).toBeInTheDocument();
  });

  it("paginates profiles and clamps back to page 1 when deleting the last item on page 2", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let page2Items: ProfileRead[] = [
      makeProfile({ id: "p-21", name: "Page 2 Profile" }),
    ];

    server.use(
      http.get("/api/profiles", ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get("page") ?? "1");
        const pageSize = Number(url.searchParams.get("page_size") ?? "20");
        if (pageSize === 1) {
          return HttpResponse.json({
            items: [makeProfile()],
            page: 1,
            page_size: 1,
            total: 20 + page2Items.length,
          });
        }
        if (page === 2) {
          return HttpResponse.json({
            items: page2Items,
            page: 2,
            page_size: 20,
            total: 20 + page2Items.length,
          });
        }
        return HttpResponse.json({
          items: [makeProfile({ id: "p-1", name: "Page 1 Profile" })],
          page: 1,
          page_size: 20,
          total: 20 + page2Items.length,
        });
      }),
      http.delete("/api/profiles/:id", ({ params }) => {
        page2Items = page2Items.filter((p) => p.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderDataPage("/data");

    expect(await screen.findByText("Page 1 Profile")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Page 2 Profile")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Page 2 Profile" }));
    const drawer = await screen.findByRole("dialog", { name: "Page 2 Profile" });
    await user.click(within(drawer).getByRole("button", { name: "Delete profile" }));
    const confirmModal = await screen.findByRole("dialog", { name: "Delete profile?" });
    await user.click(within(confirmModal).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Page 1 Profile")).toBeInTheDocument();
  });

  it("shows documents error state with retry and recovers to empty state", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let shouldFail = true;

    server.use(
      http.get("/api/documents", () => {
        if (shouldFail) {
          return HttpResponse.json(
            { error: { code: "internal_error", message: "Storage offline" } },
            { status: 500 },
          );
        }
        return HttpResponse.json(emptyPage<DocumentSummary>());
      }),
    );

    renderDataPage("/data?tab=documents");

    expect(await screen.findByText("Couldn't load documents")).toBeInTheDocument();
    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No documents uploaded yet")).toBeInTheDocument();
  });

  it("validates unsupported files and oversized files on upload", async () => {
    const user = userEvent.setup({
      applyAccept: false,
      advanceTimers: vi.advanceTimersByTime,
    });

    renderDataPage("/data?tab=documents&action=upload");

    const browseBtn = await screen.findByRole("button", { name: "browse" });
    expect(browseBtn).toHaveFocus();

    const fileInput = screen.getByLabelText("Upload document file") as HTMLInputElement;
    const badFile = new File(["binary"], "malware.exe", { type: "application/octet-stream" });
    await user.upload(fileInput, badFile);
    expect(
      (await screen.findAllByText(/malware\.exe" is not supported/i)).length,
    ).toBeGreaterThanOrEqual(1);

    const hugeFile = new File(["x"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(hugeFile, "size", { value: 21 * 1024 * 1024 });
    await user.upload(fileInput, hugeFile);
    expect(
      (await screen.findAllByText(/exceeds the 20 MB size limit/i)).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("uploads FormData with hint, retries failed extraction, and handles 409 document delete", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let retriedId: string | null = null;
    let docs: DocumentSummary[] = [
      makeDocumentSummary({
        id: "d-failed",
        filename: "blurry_scan.pdf",
        status: "failed",
        error: "No readable text.",
      }),
    ];

    server.use(
      http.get("/api/documents", () => HttpResponse.json(emptyPage(docs))),
      http.post("/api/documents", ({ request }) => {
        const contentType = request.headers.get("content-type") ?? "";
        if (!contentType.includes("multipart/form-data")) {
          return HttpResponse.json(
            { error: { code: "bad_request", message: "Expected multipart" } },
            { status: 400 },
          );
        }
        const newDoc = makeDocumentSummary({
          id: "d-new",
          filename: "vendor_form.pdf",
          status: "processing",
          profile_type_hint: "vendor",
        });
        docs = [newDoc, ...docs];
        return HttpResponse.json(
          {
            id: newDoc.id,
            filename: newDoc.filename,
            status: "processing",
            created_at: newDoc.created_at,
          },
          { status: 202 },
        );
      }),
      http.post("/api/documents/:id/extract", ({ params }) => {
        retriedId = String(params.id);
        docs = docs.map((d) =>
          d.id === params.id ? { ...d, status: "processing", error: null } : d,
        );
        return HttpResponse.json({ id: params.id, status: "processing" }, { status: 202 });
      }),
      http.delete("/api/documents/:id", ({ params, request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("force") !== "true") {
          return HttpResponse.json(
            {
              error: {
                code: "conflict",
                message: "A profile still uses this document. Pass force=true to delete it anyway.",
              },
            },
            { status: 409 },
          );
        }
        docs = docs.filter((d) => d.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderDataPage("/data?tab=documents");

    expect(await screen.findByText("blurry_scan.pdf")).toBeInTheDocument();

    const appendSpy = vi.spyOn(FormData.prototype, "append");
    await user.selectOptions(screen.getByLabelText("Profile type hint (optional)"), "vendor");
    const fileInput = screen.getByLabelText("Upload document file") as HTMLInputElement;
    const validFile = new File(["%PDF-1.4"], "vendor_form.pdf", { type: "application/pdf" });
    await user.upload(fileInput, validFile);

    await waitFor(() => {
      expect(appendSpy).toHaveBeenCalledWith("file", validFile);
    });
    expect(appendSpy).toHaveBeenCalledWith("profile_type_hint", "vendor");
    appendSpy.mockRestore();
    expect(await screen.findByText("vendor_form.pdf")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(retriedId).toBe("d-failed");
    });

    await user.click(screen.getByRole("button", { name: "Delete blurry_scan.pdf" }));
    const deleteModal = await screen.findByRole("dialog", { name: "Delete document?" });
    await user.click(within(deleteModal).getByRole("button", { name: "Delete" }));
    expect(
      await within(deleteModal).findByText(
        "A profile still uses this document. Pass force=true to delete it anyway.",
      ),
    ).toBeInTheDocument();

    await user.click(within(deleteModal).getByRole("button", { name: "Delete anyway" }));
    await waitFor(() => {
      expect(screen.queryByText("blurry_scan.pdf")).not.toBeInTheDocument();
    });
  });

  it("paginates documents and clamps back to page 1 on delete", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let page2Docs: DocumentSummary[] = [
      makeDocumentSummary({ id: "d-21", filename: "page2_doc.pdf" }),
    ];

    server.use(
      http.get("/api/documents", ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get("page") ?? "1");
        const pageSize = Number(url.searchParams.get("page_size") ?? "20");
        if (pageSize === 1) {
          return HttpResponse.json({
            items: [makeDocumentSummary()],
            page: 1,
            page_size: 1,
            total: 20 + page2Docs.length,
          });
        }
        if (page === 2) {
          return HttpResponse.json({
            items: page2Docs,
            page: 2,
            page_size: 20,
            total: 20 + page2Docs.length,
          });
        }
        return HttpResponse.json({
          items: [makeDocumentSummary({ id: "d-1", filename: "page1_doc.pdf" })],
          page: 1,
          page_size: 20,
          total: 20 + page2Docs.length,
        });
      }),
      http.delete("/api/documents/:id", ({ params }) => {
        page2Docs = page2Docs.filter((d) => d.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderDataPage("/data?tab=documents");

    expect(await screen.findByText("page1_doc.pdf")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("page2_doc.pdf")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete page2_doc.pdf" }));
    const deleteModal = await screen.findByRole("dialog", { name: "Delete document?" });
    await user.click(within(deleteModal).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("page1_doc.pdf")).toBeInTheDocument();
  });

  it("shows review error state with retry, polls processing document, and saves as profile", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let pollCount = 0;
    let savedPayload: Record<string, unknown> | null = null;

    server.use(
      http.get("/api/documents/d-poll", () => {
        pollCount += 1;
        if (pollCount === 1) {
          return HttpResponse.json(
            { error: { code: "internal_error", message: "Temporary read error" } },
            { status: 500 },
          );
        }
        if (pollCount === 2) {
          return HttpResponse.json(
            makeDocumentRead({
              id: "d-poll",
              status: "processing",
              extracted_data: null,
            }),
          );
        }
        return HttpResponse.json(makeDocumentRead({ id: "d-poll", status: "done" }));
      }),
      http.post("/api/profiles", async ({ request }) => {
        savedPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(makeProfile({ id: "p-saved" }), { status: 201 });
      }),
    );

    renderDataPage("/data?tab=documents&review=d-poll");

    expect(await screen.findByText("Couldn't load document")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Extracting fields...")).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(2100);

    expect(
      await screen.findByText("1 field needs a check. They're highlighted below."),
    ).toBeInTheDocument();
    expect(screen.getByText("Low confidence. Check against the document.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open original/i })).toHaveAttribute(
      "href",
      "/api/documents/d-poll/file",
    );

    const skillInput = screen.getByLabelText("Add item to Skills");
    await user.type(skillInput, "FastAPI");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("FastAPI")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save as profile" }));

    await waitFor(() => {
      expect(savedPayload).not.toBeNull();
    });
    expect(savedPayload).toMatchObject({
      name: "Rahul Shah - candidate",
      type: "candidate",
      source_document_id: "d-poll",
      files: { resume: "d-poll" },
      data: {
        full_name: "Rahul Shah",
        phone: "+91 90000 00000",
        skills: ["Python", "SQL", "FastAPI"],
      },
    });
  });
});
