import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { App } from "../../App";
import type {
  CredentialRead,
  ProfileRead,
  WorkflowCreate,
  WorkflowDetail,
  WorkflowStepInput,
} from "../../api/types";
import { emptyPage, server } from "../../test/msw";

const CREDENTIAL: CredentialRead = {
  id: "c-1",
  name: "Mock portal admin",
  site_url: "https://mock-portal.test",
  username: "admin",
  has_password: true,
  has_saved_session: true,
  last_used_at: null,
  created_at: "2026-12-09T10:00:00Z",
};

const PROFILE: ProfileRead = {
  id: "p-1",
  name: "Rahul Shah - candidate",
  type: "candidate",
  data: { full_name: "Rahul Shah", email: "rahul@example.com" },
  files: { resume: "d-1" },
  source_document_id: null,
  field_count: 2,
  last_used_at: null,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
};

function makeWorkflowDetail(overrides: Partial<WorkflowDetail> = {}): WorkflowDetail {
  return {
    id: "w-100",
    name: "Add candidate - mock portal",
    description: "Logs in and submits candidate form",
    start_url: "https://mock-portal.test/login",
    credential_id: CREDENTIAL.id,
    profile_id: PROFILE.id,
    schedule_cron: "0 2 * * *",
    is_active: true,
    breaker_tripped: false,
    headed: false,
    modal_handlers: [
      {
        id: "mh-1",
        detect_selector: "div[role=dialog].promo",
        close_selector: "button[data-action=later]",
        heal_id: "h-2",
        created_at: "2026-12-10T17:05:00Z",
      },
    ],
    last_run: null,
    step_count: 2,
    created_at: "2026-12-09T10:00:00Z",
    updated_at: "2026-12-10T12:00:00Z",
    steps: [
      {
        id: "s-uuid-1",
        order: 1,
        action: "goto",
        selector: null,
        fallback_selectors: [],
        value_template: null,
        intent: "Open Add Candidate page",
        frame_selector: null,
        timeout_ms: 8000,
        requires_approval: false,
        options: { url: "{{workflow.start_url}}/candidates/new" },
        last_healed_at: null,
        consecutive_failures: 0,
      },
      {
        id: "s-uuid-2",
        order: 2,
        action: "fill",
        selector: "form#candidate input[type='email']",
        fallback_selectors: ["input[name='email']"],
        value_template: "{{profile.email}}",
        intent: "Email field on Add Candidate form",
        frame_selector: null,
        timeout_ms: 5000,
        requires_approval: false,
        options: {},
        last_healed_at: "2026-12-10T09:00:00Z",
        consecutive_failures: 0,
      },
    ],
    ...overrides,
  };
}

function renderAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

describe("WorkflowEditorPage", () => {
  it("validates settings and creates a new workflow with steps", async () => {
    const user = userEvent.setup();
    let createdPayload: WorkflowCreate | null = null;

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([PROFILE]))),
      http.get("/api/credentials", () => HttpResponse.json(emptyPage([CREDENTIAL]))),
      http.post("/api/workflows", async ({ request }) => {
        createdPayload = (await request.json()) as WorkflowCreate;
        const created: WorkflowDetail = {
          ...makeWorkflowDetail({
            id: "w-created-1",
            name: createdPayload.name,
            start_url: createdPayload.start_url,
            credential_id: createdPayload.credential_id ?? null,
            profile_id: createdPayload.profile_id ?? null,
            schedule_cron: createdPayload.schedule_cron ?? null,
            headed: createdPayload.headed ?? false,
            modal_handlers: [],
            steps: [],
          }),
        };
        return HttpResponse.json(created, { status: 201 });
      }),
      http.get("/api/workflows/w-created-1", () =>
        HttpResponse.json(makeWorkflowDetail({ id: "w-created-1", modal_handlers: [] })),
      ),
    );

    renderAt("/workflows/new");

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();

    // Trigger validation errors on empty submit
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a workflow name")).toBeInTheDocument();
    expect(screen.getByText("Enter a start URL")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Vendor portal sync");
    await user.type(screen.getByLabelText("Start URL"), "not-a-url");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Enter a valid http:// or https:// URL"),
    ).toBeInTheDocument();

    // Fix Start URL, select credential & profile, switch to Cron
    await user.clear(screen.getByLabelText("Start URL"));
    await user.type(screen.getByLabelText("Start URL"), "https://vendor.example.com/login");
    await user.selectOptions(screen.getByLabelText("Linked credential"), CREDENTIAL.id);
    await user.selectOptions(screen.getByLabelText("Linked profile"), PROFILE.id);
    await user.click(screen.getByRole("button", { name: "Cron" }));
    await user.type(screen.getByLabelText("Cron expression"), "0 2 * * *");

    // Add a fill step via + Add step
    await user.click(screen.getByRole("button", { name: "Add step" }));
    const picker = await screen.findByRole("dialog", { name: "Add step at end" });
    await user.click(within(picker).getByRole("button", { name: "fill" }));

    const drawer = await screen.findByRole("dialog", { name: /Edit step/i });
    // Validate selector required on fill
    await user.type(within(drawer).getByLabelText("Intent"), "Fill email");
    await user.click(within(drawer).getByRole("button", { name: "Apply" }));
    expect(
      await within(drawer).findByText("Selector is required for this action"),
    ).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText("Selector"), "#email");
    await user.click(within(drawer).getByRole("button", { name: "Add fallback" }));
    await user.click(within(drawer).getByLabelText("Fallback selector 1"));
    await user.paste("input[name=email]");
    await user.click(within(drawer).getByLabelText("Value template"));
    await user.paste("{{profile.email}}");
    await user.click(within(drawer).getByRole("button", { name: "Apply" }));

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createdPayload).not.toBeNull();
      expect(createdPayload?.name).toBe("Vendor portal sync");
      expect(createdPayload?.schedule_cron).toBe("0 2 * * *");
      expect(createdPayload?.steps).toHaveLength(1);
      expect(createdPayload?.steps?.[0]?.id).toBeUndefined();
      expect(createdPayload?.steps?.[0]?.selector).toBe("#email");
      expect(createdPayload?.steps?.[0]?.fallback_selectors).toEqual(["input[name=email]"]);
      expect(window.location.pathname).toBe("/workflows/w-created-1");
    });
  });

  it("shows error state on load failure and retries", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    server.use(
      http.get("/api/workflows/w-err", () => {
        if (shouldFail) {
          return HttpResponse.json(
            { error: { code: "not_found", message: "Workflow not found" } },
            { status: 404 },
          );
        }
        return HttpResponse.json(makeWorkflowDetail({ id: "w-err" }));
      }),
    );

    renderAt("/workflows/w-err");

    expect(
      await screen.findByText("Couldn't load workflow", {}, { timeout: 3000 }),
    ).toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByDisplayValue("Add candidate - mock portal")).toBeInTheDocument();
  });

  it("renders existing steps, learned modal handlers, resets breaker, reorders/inserts/edits/deletes steps, and saves", async () => {
    const user = userEvent.setup();
    let workflow = makeWorkflowDetail({ breaker_tripped: true, is_active: false });
    let savedStepsPayload: WorkflowStepInput[] | null = null;
    let breakerResetCalled = false;

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([PROFILE]))),
      http.get("/api/credentials", () => HttpResponse.json(emptyPage([CREDENTIAL]))),
      http.get("/api/workflows/w-100", () => HttpResponse.json(workflow)),
      http.post("/api/workflows/w-100/reset-breaker", () => {
        breakerResetCalled = true;
        workflow = { ...workflow, breaker_tripped: false, is_active: true };
        return HttpResponse.json(workflow);
      }),
      http.patch("/api/workflows/w-100", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        workflow = { ...workflow, ...(body as Partial<WorkflowDetail>) };
        return HttpResponse.json(workflow);
      }),
      http.put("/api/workflows/w-100/steps", async ({ request }) => {
        const body = (await request.json()) as { steps: WorkflowStepInput[] };
        savedStepsPayload = body.steps;
        const nextSteps = body.steps.map((step, index) => ({
          id: step.id ?? `s-new-${index + 1}`,
          order: step.order,
          action: step.action,
          selector: step.selector ?? null,
          fallback_selectors: step.fallback_selectors ?? [],
          value_template: step.value_template ?? null,
          intent: step.intent,
          frame_selector: step.frame_selector ?? null,
          timeout_ms: step.timeout_ms ?? 8000,
          requires_approval: step.requires_approval ?? false,
          options: step.options ?? {},
          last_healed_at: null,
          consecutive_failures: 0,
        }));
        workflow = { ...workflow, steps: nextSteps };
        return HttpResponse.json({ steps: nextSteps });
      }),
    );

    renderAt("/workflows/w-100");

    // Verify existing workflow, healed badge, and read-only modal handler
    expect(await screen.findByDisplayValue("Add candidate - mock portal")).toBeInTheDocument();
    expect(screen.getByText(/Disabled by circuit breaker/i)).toBeInTheDocument();
    expect(screen.getByText("Learned modal handlers")).toBeInTheDocument();
    expect(screen.getByText("div[role=dialog].promo")).toBeInTheDocument();
    expect(screen.getByText(/Healed/)).toBeInTheDocument();
    // A goto step shows its URL under a "URL" label, not "Selector".
    expect(screen.getByText("URL")).toBeInTheDocument();
    expect(screen.getByText("{{workflow.start_url}}/candidates/new")).toBeInTheDocument();

    // Reset breaker
    await user.click(screen.getByRole("button", { name: "Reset breaker" }));
    await waitFor(() => {
      expect(breakerResetCalled).toBe(true);
      expect(screen.queryByText(/Disabled by circuit breaker/i)).not.toBeInTheDocument();
    });

    // Insert a new assert_text step after 01
    await user.click(screen.getByRole("button", { name: "Insert step after 01" }));
    const insertPicker = await screen.findByRole("dialog", { name: "Insert step after 01" });
    await user.click(within(insertPicker).getByRole("button", { name: "assert text" }));

    const drawer = await screen.findByRole("dialog", { name: /Edit step/i });
    await user.type(within(drawer).getByLabelText("Intent"), "Verify candidate header");
    await user.type(within(drawer).getByLabelText("Selector"), "h1");
    await user.type(within(drawer).getByLabelText("Expected text"), "New candidate");
    await user.click(within(drawer).getByRole("button", { name: "Apply" }));

    // Reorder step 02 down (swaps newly inserted step 02 with step 03)
    await user.click(screen.getByRole("button", { name: "Move step 02 down" }));

    // Delete step 01 via drawer
    await user.click(screen.getByRole("button", { name: /Open Add Candidate page/i }));
    const editDrawer = await screen.findByRole("dialog", { name: /Edit step/i });
    await user.click(within(editDrawer).getByRole("button", { name: "Delete step" }));

    // Save changes
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(savedStepsPayload).not.toBeNull();
      expect(savedStepsPayload).toHaveLength(2);
      // Existing step kept its UUID id, new step omitted id
      expect(savedStepsPayload?.[0]?.id).toBe("s-uuid-2");
      expect(savedStepsPayload?.[0]?.order).toBe(1);
      expect(savedStepsPayload?.[1]?.id).toBeUndefined();
      expect(savedStepsPayload?.[1]?.order).toBe(2);
      expect(savedStepsPayload?.[1]?.options).toEqual({ expected: "New candidate" });
    });
  });

  it("clears stale options when changing step action from goto to click", async () => {
    const user = userEvent.setup();
    const workflow = makeWorkflowDetail({
      breaker_tripped: false,
      steps: [
        {
          id: "s-goto-1",
          order: 1,
          action: "goto",
          selector: null,
          fallback_selectors: [],
          value_template: null,
          intent: "Open target page",
          frame_selector: null,
          timeout_ms: 8000,
          requires_approval: false,
          options: { url: "https://mock-portal.test/form" },
          last_healed_at: null,
          consecutive_failures: 0,
        },
      ],
    });
    let savedStepsPayload: WorkflowStepInput[] | null = null;

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([PROFILE]))),
      http.get("/api/credentials", () => HttpResponse.json(emptyPage([CREDENTIAL]))),
      http.get("/api/workflows/w-100", () => HttpResponse.json(workflow)),
      http.patch("/api/workflows/w-100", () => HttpResponse.json(workflow)),
      http.put("/api/workflows/w-100/steps", async ({ request }) => {
        const body = (await request.json()) as { steps: WorkflowStepInput[] };
        savedStepsPayload = body.steps;
        return HttpResponse.json({ steps: workflow.steps });
      }),
    );

    renderAt("/workflows/w-100");

    await user.click(await screen.findByRole("button", { name: /Open target page/i }));
    const drawer = await screen.findByRole("dialog", { name: /Edit step/i });

    await user.selectOptions(within(drawer).getByLabelText("Action"), "click");
    await user.type(within(drawer).getByLabelText("Selector"), "#continue-btn");
    await user.click(within(drawer).getByRole("button", { name: "Apply" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(savedStepsPayload).toHaveLength(1);
      expect(savedStepsPayload?.[0]?.action).toBe("click");
      expect(savedStepsPayload?.[0]?.options).toEqual({});
    });
  });

  it("validates per-action step fields in the drawer", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([PROFILE]))),
      http.get("/api/credentials", () => HttpResponse.json(emptyPage([CREDENTIAL]))),
    );

    renderAt("/workflows/new");

    await user.click(await screen.findByRole("button", { name: "Add step" }));
    const picker = await screen.findByRole("dialog", { name: "Add step at end" });
    await user.click(within(picker).getByRole("button", { name: "fill" }));

    const drawer = await screen.findByRole("dialog", { name: /Edit step/i });
    await user.type(within(drawer).getByLabelText("Intent"), "Enter email");
    await user.type(within(drawer).getByLabelText("Selector"), "#email");
    await user.click(within(drawer).getByRole("button", { name: "Apply" }));

    expect(
      await within(drawer).findByText("Value template is required for fill"),
    ).toBeInTheDocument();

    await user.selectOptions(within(drawer).getByLabelText("Action"), "download");
    await user.type(within(drawer).getByLabelText("Save as filename"), "../etc/passwd");
    await user.click(within(drawer).getByRole("button", { name: "Apply" }));

    expect(
      await within(drawer).findByText("Filename cannot contain /, \\, or .."),
    ).toBeInTheDocument();
  });

  it("waits for async options and preserves linked credential and profile", async () => {
    let resolveProfiles!: () => void;
    let resolveCredentials!: () => void;
    const profilesGate = new Promise<void>((resolve) => {
      resolveProfiles = resolve;
    });
    const credentialsGate = new Promise<void>((resolve) => {
      resolveCredentials = resolve;
    });

    server.use(
      http.get("/api/workflows/w-100", () => HttpResponse.json(makeWorkflowDetail())),
      http.get("/api/profiles", async () => {
        await profilesGate;
        return HttpResponse.json(emptyPage([PROFILE]));
      }),
      http.get("/api/credentials", async () => {
        await credentialsGate;
        return HttpResponse.json(emptyPage([CREDENTIAL]));
      }),
    );

    renderAt("/workflows/w-100");

    expect(screen.queryByLabelText("Linked credential")).not.toBeInTheDocument();

    resolveProfiles();
    resolveCredentials();

    const credSelect = (await screen.findByLabelText("Linked credential")) as HTMLSelectElement;
    const profileSelect = screen.getByLabelText("Linked profile") as HTMLSelectElement;
    expect(credSelect.value).toBe(CREDENTIAL.id);
    expect(profileSelect.value).toBe(PROFILE.id);
  });

  it("shows error toast and preserves form edits on save-time 409 conflict", async () => {
    const user = userEvent.setup();
    const workflow = makeWorkflowDetail({ breaker_tripped: false });

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([PROFILE]))),
      http.get("/api/credentials", () => HttpResponse.json(emptyPage([CREDENTIAL]))),
      http.get("/api/workflows/w-100", () => HttpResponse.json(workflow)),
      http.patch("/api/workflows/w-100", () => HttpResponse.json(workflow)),
      http.put("/api/workflows/w-100/steps", () =>
        HttpResponse.json(
          { error: { code: "conflict", message: "Cannot edit steps while run is active" } },
          { status: 409 },
        ),
      ),
    );

    renderAt("/workflows/w-100");

    const nameInput = await screen.findByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Renamed workflow");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Couldn't save workflow")).toBeInTheDocument();
    expect(screen.getByText("Cannot edit steps while run is active")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Renamed workflow");
  });
});
