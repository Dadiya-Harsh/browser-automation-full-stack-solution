export type ApiErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "file_too_large"
  | "unsupported_file_type"
  | "validation_error"
  | "rate_limited"
  | "ai_provider_error"
  | "internal_error";

export type ApiErrorEnvelope = {
  error: {
    code: ApiErrorCode | string;
    message: string;
    details?: Record<string, unknown> | null;
  };
};

export type PageResponse<T> = {
  items: T[];
  page: number;
  page_size: number;
  total: number;
};

export type UserRole = "admin" | "user";

export type UserRead = {
  id: string;
  email: string;
  role: UserRole;
  created_at: string;
};

export type LoginRequest = {
  email: string;
  password: string;
};

export type LoginResponse = {
  user: UserRead;
};

export type ChangePasswordRequest = {
  current_password: string;
  new_password: string;
};

export type ProviderState = "configured" | "not_configured";

export type HealthRead = {
  status: "ok" | "degraded";
  version: string;
  db: "ok" | "error";
  worker: {
    alive: boolean;
    last_heartbeat_at: string | null;
  };
  ai_providers: {
    groq: ProviderState;
    gemini: ProviderState;
  };
};

export type RunStatus =
  | "queued"
  | "running"
  | "paused"
  | "success"
  | "failed"
  | "cancelled";

export type StepStatus =
  | "pending"
  | "running"
  | "passed"
  | "failed"
  | "healed"
  | "skipped";

export type StepAction =
  | "goto"
  | "click"
  | "fill"
  | "select"
  | "check"
  | "upload"
  | "download"
  | "wait_for"
  | "switch_frame"
  | "dismiss_modal"
  | "extract_table"
  | "paginate"
  | "assert_text";

export type ProfileType = "candidate" | "vendor" | "invoice" | "custom";
export type DocStatus = "uploaded" | "processing" | "done" | "failed";
export type RunTrigger = "manual" | "scheduled";
export type Confidence = "high" | "medium" | "low" | "none";
export type ExtractionConfidence = Confidence;
export type HealKind = "selector" | "modal";
export type HealSource = "ai" | "manual";

export type ExtractedField = {
  value: unknown;
  confidence: Confidence;
};

export type ExtractRequest = {
  profile_type_hint?: ProfileType | null;
};

export type ExtractAccepted = {
  id: string;
  status: DocStatus;
};

export type DocumentSummary = {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: DocStatus;
  profile_type_hint: ProfileType | null;
  error: string | null;
  created_at: string;
};

export type DocumentRead = DocumentSummary & {
  extracted_data: Record<string, ExtractedField> | null;
};

export type DocumentAccepted = {
  id: string;
  filename: string;
  status: DocStatus;
  created_at: string;
};

export type ProfileRead = {
  id: string;
  name: string;
  type: ProfileType;
  data: Record<string, unknown>;
  files: Record<string, string>;
  source_document_id: string | null;
  field_count: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ProfileCreate = {
  name: string;
  type: ProfileType;
  data: Record<string, unknown>;
  files: Record<string, string>;
  source_document_id?: string | null;
};

export type ProfileUpdate = {
  name?: string;
  type?: ProfileType;
  data?: Record<string, unknown>;
  files?: Record<string, string>;
};

export type CredentialRead = {
  id: string;
  name: string;
  site_url: string;
  username: string;
  has_password: boolean;
  has_saved_session: boolean;
  last_used_at: string | null;
  created_at: string;
};

export type CredentialCreate = {
  name: string;
  site_url: string;
  username: string;
  password: string;
};

export type CredentialUpdate = {
  name?: string;
  site_url?: string;
  username?: string;
  password?: string;
  clear_session?: boolean;
};

export type ModalHandler = {
  id: string;
  detect_selector: string;
  close_selector: string;
  heal_id: string;
  created_at: string;
};

export type LastRunSummary = {
  id: string;
  status: RunStatus;
  started_at: string | null;
};

export type WorkflowStepRead = {
  id: string;
  order: number;
  action: StepAction;
  selector: string | null;
  fallback_selectors: string[];
  value_template: string | null;
  intent: string;
  frame_selector: string | null;
  timeout_ms: number;
  requires_approval: boolean;
  options: Record<string, unknown>;
  last_healed_at: string | null;
  consecutive_failures: number;
};

export type WorkflowStepInput = {
  id?: string;
  order: number;
  action: StepAction;
  selector?: string | null;
  fallback_selectors?: string[];
  value_template?: string | null;
  intent: string;
  frame_selector?: string | null;
  timeout_ms?: number;
  requires_approval?: boolean;
  options?: Record<string, unknown>;
};

export type WorkflowRead = {
  id: string;
  name: string;
  description: string | null;
  start_url: string;
  credential_id: string | null;
  profile_id: string | null;
  schedule_cron: string | null;
  is_active: boolean;
  breaker_tripped: boolean;
  headed: boolean;
  modal_handlers: ModalHandler[];
  last_run: LastRunSummary | null;
  step_count: number;
  created_at: string;
  updated_at: string;
};

export type WorkflowDetail = WorkflowRead & {
  steps: WorkflowStepRead[];
};

export type WorkflowCreate = {
  name: string;
  description?: string | null;
  start_url: string;
  credential_id?: string | null;
  profile_id?: string | null;
  schedule_cron?: string | null;
  headed?: boolean;
  steps?: WorkflowStepInput[];
};

export type WorkflowUpdate = {
  name?: string;
  description?: string | null;
  start_url?: string;
  credential_id?: string | null;
  profile_id?: string | null;
  schedule_cron?: string | null;
  is_active?: boolean;
  headed?: boolean;
};

export type WorkflowRunRequest = {
  profile_id?: string | null;
  headed?: boolean | null;
};

export type WorkflowRunResponse = {
  run_id: string;
  status: RunStatus;
};

export type WorkflowStepsSaveRequest = {
  steps: WorkflowStepInput[];
};

export type WorkflowStepsSaveResponse = {
  steps: WorkflowStepRead[];
};

export type RunStepAttempt = {
  kind: string;
  selector?: string | null;
  heal_id?: string | null;
  result: string;
};

export type RunStepRead = {
  id: string;
  step_id: string | null;
  order: number;
  action: StepAction;
  intent: string | null;
  status: StepStatus;
  used_selector: string | null;
  value_preview: string | null;
  started_at: string | null;
  duration_ms: number | null;
  attempts: RunStepAttempt[];
  error: string | null;
  has_screenshot: boolean;
  has_dom: boolean;
  heal_id: string | null;
};

export type RunRead = {
  id: string;
  workflow_id: string | null;
  workflow_name: string;
  status: RunStatus;
  trigger: RunTrigger;
  profile_id: string | null;
  current_step: number | null;
  steps_total: number;
  steps_done: number;
  healed_count: number;
  ai_calls: number;
  pause_reason: string | null;
  takeover_active: boolean;
  error: string | null;
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  has_trace: boolean;
  download_count: number;
};

export type RunDetail = RunRead & {
  steps: RunStepRead[];
};

export type RunStepDetail = RunStepRead & {
  error_detail: string | null;
  page_url: string | null;
  heal: HealRead | null;
};

export type PrunedDom = {
  token_estimate: number;
  element_count: number;
  lines: string[];
};

export type HealDetail = HealRead & {
  pruned_dom: PrunedDom | null;
};

export type RunResumeRequest = {
  mark_step_done: boolean;
  new_selector: string | null;
};

export type LiveTicket = {
  ws_url: string;
  view_only: boolean;
  expires_at: string;
};

export type RunDownload = {
  id: string;
  filename: string;
  size_bytes: number;
  step_order: number | null;
  created_at: string;
};

export type HealRead = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  step_id: string | null;
  step_order: number | null;
  step_intent: string | null;
  run_id: string | null;
  kind: HealKind;
  source: HealSource;
  old_selector: string | null;
  new_selector: string | null;
  chosen_element: string | null;
  reason: string | null;
  confidence: number | null;
  provider: string | null;
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  verified: boolean;
  rejected_reason: string | null;
  rolled_back: boolean;
  created_at: string;
};

export type ExtensionStatusRead = {
  connected: boolean;
  active_tokens: number;
  last_seen_at: string | null;
};

export type ConnectApproveRequest = {
  device_name: string;
};

export type ConnectApproveResponse = {
  code: string;
  expires_at: string;
  redirect_url: string;
};

export type TokenSource = "connect" | "manual";

export type TokenRead = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  created_via: TokenSource;
  last_used_at: string | null;
  created_at: string;
};

export type TokenListResponse = {
  items: TokenRead[];
};

export type TokenCreateRequest = {
  name: string;
};

export type TokenCreated = {
  id: string;
  name: string;
  token: string;
  prefix: string;
  scopes: string[];
  created_at: string;
};

export type MappingSourceType = "profile" | "document";

export type MappingLogSummary = {
  id: string;
  page_url: string;
  page_title: string | null;
  source: { type: MappingSourceType; id: string; name: string };
  token_name: string | null;
  summary: { total: number; filled: number; failed: number; skipped: number; edited: number };
  confirmed: boolean;
  created_at: string;
};

export type MappingResultStatus = "filled" | "failed" | "skipped";

export type MappingFieldDetail = {
  field_id: string;
  label: string | null;
  name: string | null;
  type: string;
  proposed_value: unknown;
  display_value: string | null;
  source_key: string | null;
  confidence: string;
  method: "rule" | "ai" | "cache";
  note: string | null;
  final_value: unknown;
  edited: boolean;
  result: MappingResultStatus | null;
  error: string | null;
};

export type MappingLogDetail = MappingLogSummary & {
  fields: MappingFieldDetail[];
};

export type SettingsLimits = {
  max_ai_attempts_per_step: number;
  max_ai_attempts_per_run: number;
  breaker_failures_in_a_row: number;
  max_steps_per_run: number;
  max_run_minutes: number;
  takeover_timeout_minutes: number;
  heal_min_confidence: number;
  pruned_dom_token_budget: number;
};

export type SettingsLimitKey = keyof SettingsLimits;

export type AiProviderStatus = {
  name: string;
  role: "primary" | "fallback";
  configured: boolean;
  model: string | null;
  last_error: string | null;
};

export type SettingsRead = {
  limits: SettingsLimits;
  ai_providers: AiProviderStatus[];
  browser: { driver: string };
};

/** A null value clears the saved override so the environment default applies again. */
export type SettingsPatch = {
  limits: Partial<Record<SettingsLimitKey, number | null>>;
};
