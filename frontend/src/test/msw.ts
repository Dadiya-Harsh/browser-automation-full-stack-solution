import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import type {
  CredentialRead,
  DocumentSummary,
  HealRead,
  HealthRead,
  PageResponse,
  ProfileRead,
  RunRead,
  UserRead,
  WorkflowDetail,
  WorkflowRead,
} from "../api/types";

export const TEST_USER: UserRead = {
  id: "11111111-1111-1111-1111-111111111111",
  email: "demo@autofill.local",
  role: "admin",
  created_at: "2026-12-01T10:00:00Z",
};

export const TEST_HEALTH: HealthRead = {
  status: "ok",
  version: "0.1.0",
  db: "ok",
  worker: { alive: true, last_heartbeat_at: "2026-12-12T12:00:00Z" },
  ai_providers: { groq: "configured", gemini: "configured" },
};

export function emptyPage<T>(items: T[] = []): PageResponse<T> {
  return { items, page: 1, page_size: 20, total: items.length };
}

export const DEFAULT_WORKFLOW_DETAIL: WorkflowDetail = {
  id: "w0000000-0000-0000-0000-000000000099",
  name: "SauceDemo checkout",
  description: null,
  start_url: "https://saucedemo.com",
  credential_id: null,
  profile_id: null,
  schedule_cron: null,
  is_active: true,
  breaker_tripped: false,
  headed: false,
  modal_handlers: [],
  last_run: null,
  step_count: 0,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
  steps: [],
};

export const defaultHandlers = [
  http.get("/api/auth/me", () => HttpResponse.json(TEST_USER)),
  http.get("/api/health", () => HttpResponse.json(TEST_HEALTH)),
  http.get("/api/extension/status", () =>
    HttpResponse.json({ connected: false, active_tokens: 0, last_seen_at: null }),
  ),
  http.get("/api/runs", () => HttpResponse.json(emptyPage<RunRead>())),
  http.get("/api/workflows", () => HttpResponse.json(emptyPage<WorkflowRead>())),
  http.get("/api/workflows/:id", ({ params }) =>
    HttpResponse.json({ ...DEFAULT_WORKFLOW_DETAIL, id: String(params.id) }),
  ),
  http.get("/api/documents", () => HttpResponse.json(emptyPage<DocumentSummary>())),
  http.get("/api/profiles", () => HttpResponse.json(emptyPage<ProfileRead>())),
  http.get("/api/credentials", () => HttpResponse.json(emptyPage<CredentialRead>())),
  http.get("/api/heals", () => HttpResponse.json(emptyPage<HealRead>())),
  http.post("/api/auth/login", () => HttpResponse.json({ user: TEST_USER })),
  http.post("/api/auth/logout", () => new HttpResponse(null, { status: 204 })),
];

export const server = setupServer(...defaultHandlers);
