import type { MappedFieldValue, MappingSourceType } from "../types/forms";
import {
  filterDocuments,
  filterProfiles,
  isFileRefValue,
  isRowFillable,
  resolveSelectedSource,
  summarizeReviewRows,
  type ActiveTabSnapshot,
  type ResultRow,
  type ReviewRow,
  type SelectedSourceInfo,
  type SidepanelState,
} from "./reviewState";
import {
  confidenceBadge,
  dotClass,
  fieldDisplayLabel,
  formatResultValue,
  formatTabLocation,
  getEdgeView,
  getPanelView,
  hostOf,
  NOT_CONNECTED_LABEL,
  type PanelActionId,
  type PanelView,
  typeChipLabel,
} from "./view";

export type SidepanelCallbacks = {
  onAction: (id: PanelActionId) => void;
  onSelectSourceTab: (tab: MappingSourceType) => void;
  onSearchQuery: (query: string) => void;
  onSelectSource: (type: MappingSourceType, id: string) => void;
  onScan: () => void;
  onCancelScan: () => void;
  onRowValueChange: (fieldId: string, value: MappedFieldValue) => void;
  onRowToggle: (fieldId: string, included: boolean) => void;
  onRowHover: (fieldId: string | null) => void;
  onFill: () => void;
  onCancelReview: () => void;
  onRetryValueChange: (fieldId: string, value: MappedFieldValue) => void;
  onRetryFailed: () => void;
  onRescan: () => void;
  onDone: () => void;
};

const SVG_NS = "http://www.w3.org/2000/svg";

export function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`Missing element #${id}`);
  }
  return element;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function svgIcon(pathD: string, size = 14, className?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  if (className) {
    svg.setAttribute("class", className);
  }
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathD);
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function edgeIconSvg(icon: PanelView["icon"]): SVGSVGElement {
  switch (icon) {
    case "lock":
      return svgIcon("M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6.5h-9z", 18);
    case "offline":
      return svgIcon("M2.5 2.5l11 11M4.5 11.5h7a2.5 2.5 0 0 0 .5-4.95A4 4 0 0 0 4.8 5.2", 18);
    case "key":
      return svgIcon("M9.5 6.5a3 3 0 1 0-2.1 2.86L13 14.5l1.5-1.5-1.2-1.2 1-1-1.8-1.8z", 18);
    case "no-form":
      return svgIcon("M3 3h10v10H3zM5.5 6.5h5M5.5 9.5h3", 18);
    case "empty":
      return svgIcon("M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm-4.5 5.5a4.5 4.5 0 0 1 9 0", 18);
    default:
      return svgIcon("M6.5 9.5l3-3M5 7l-1.5 1.5a2.1 2.1 0 0 0 3 3L8 10m3-1l1.5-1.5a2.1 2.1 0 0 0-3-3L8 6", 18);
  }
}

function lockNote(text = "Submit is never clicked for you."): HTMLElement {
  const note = el("p", "safety-note");
  note.append(
    svgIcon("M4.5 7V5.5a3.5 3.5 0 0 1 7 0V7M3.5 7h9v6h-9z", 12),
    el("span", undefined, text),
  );
  return note;
}

function renderPageCard(tab: ActiveTabSnapshot | null, muted = false): HTMLElement {
  const loc = formatTabLocation(tab);
  const card = el("div", "page-card");
  if (loc.badge !== "") {
    card.append(el("span", muted ? "site-badge site-badge-muted" : "site-badge", loc.badge));
  } else {
    card.append(el("span", "dot"));
  }
  const textWrap = el("div", "page-location");
  textWrap.append(el("span", "page-host", loc.host));
  if (loc.path !== "") {
    textWrap.append(el("span", "page-path mono", loc.path));
  }
  card.append(textWrap);
  return card;
}

function renderContextBar(source: SelectedSourceInfo, tab: ActiveTabSnapshot): HTMLElement {
  const bar = el("div", "context-bar");
  const loc = formatTabLocation(tab);
  bar.append(
    el("span", "context-avatar", source.initials),
    el("span", "context-name", source.name),
    el("span", "context-sep", "·"),
  );
  if (loc.badge !== "") {
    bar.append(el("span", "site-badge", loc.badge));
  }
  bar.append(el("span", "context-host", loc.host));
  return bar;
}

function renderWelcomeView(view: PanelView, onAction: (id: PanelActionId) => void): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const body = el("div", "welcome");
  const icon = el("span", "app-icon app-icon-xl");
  icon.setAttribute("aria-hidden", "true");
  icon.append(appIconSvg());
  body.append(icon, el("h2", undefined, view.title), el("p", undefined, view.body));
  for (const item of view.actions) {
    const button = el("button", "btn btn-primary btn-block", item.label);
    button.type = "button";
    button.addEventListener("click", () => onAction(item.id));
    body.append(button);
  }
  const steps = el("ol", "welcome-steps");
  (view.steps ?? []).forEach((text, index) => {
    const step = el("li");
    step.append(el("span", "step-num", String(index + 1)), el("span", undefined, text));
    steps.append(step);
  });
  body.append(steps);
  fragment.append(body, lockNote());
  return fragment;
}

function appIconSvg(): SVGSVGElement {
  return svgIcon("M3.5 5h9M3.5 8h9M3.5 11h5.5", 16);
}

function renderEdgeView(
  view: PanelView,
  tab: ActiveTabSnapshot | null,
  showTabPill: boolean,
  onAction: (id: PanelActionId) => void,
): DocumentFragment {
  if (view.layout === "welcome") {
    return renderWelcomeView(view, onAction);
  }
  const fragment = document.createDocumentFragment();
  if (showTabPill && tab !== null) {
    fragment.append(renderPageCard(tab, !tab.allowed));
  }
  const center = el("div", "state-center");
  center.setAttribute("aria-live", "polite");
  if (view.icon === "spinner") {
    center.append(el("span", "spinner"));
  } else {
    const iconBox = el("div", "edge-icon");
    iconBox.append(edgeIconSvg(view.icon));
    center.append(iconBox);
  }
  center.append(el("h2", undefined, view.title), el("p", undefined, view.body));

  if (view.actions.length > 0) {
    const actions = el("div", "actions");
    for (const item of view.actions) {
      const button = el("button", item.primary ? "btn btn-primary" : "btn", item.label);
      button.type = "button";
      if (item.id === "open-dashboard") {
        button.append(svgIcon("M9 3h4v4M13 3L7.5 8.5M11 9v3.5H3.5V5H7", 12));
      }
      button.addEventListener("click", () => onAction(item.id));
      actions.append(button);
    }
    center.append(actions);
  }
  fragment.append(center);
  return fragment;
}

function buildSourceListNodes(
  state: Extract<SidepanelState, { screen: "ready" }>,
  callbacks: SidepanelCallbacks,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  if (state.activeSourceTab === "profile") {
    const filtered = filterProfiles(state.profiles, state.searchQuery);
    if (filtered.length === 0) {
      fragment.append(
        el(
          "div",
          "source-empty",
          state.profiles.length === 0 ? "No profiles yet." : "No matching profiles.",
        ),
      );
      return fragment;
    }
    for (const profile of filtered) {
      const selected =
        state.selectedSource?.type === "profile" && state.selectedSource.id === profile.id;
      const card = el("button", selected ? "source-card source-card-selected" : "source-card");
      card.type = "button";
      card.setAttribute("aria-pressed", String(selected));
      const info = el("div", "source-info");
      info.append(
        el("div", "source-name", profile.name),
        el("div", "source-meta", `${profile.type} · ${profile.fieldCount} fields`),
      );
      card.append(
        el("span", "source-avatar", profile.name.slice(0, 2).toUpperCase()),
        info,
      );
      card.addEventListener("click", () => callbacks.onSelectSource("profile", profile.id));
      fragment.append(card);
    }
    return fragment;
  }

  const filteredDocs = filterDocuments(state.documents, state.searchQuery);
  if (filteredDocs.length === 0) {
    fragment.append(
      el(
        "div",
        "source-empty",
        state.documents.length === 0 ? "No completed documents yet." : "No matching documents.",
      ),
    );
    return fragment;
  }
  for (const doc of filteredDocs) {
    const selected =
      state.selectedSource?.type === "document" && state.selectedSource.id === doc.id;
    const card = el("button", selected ? "source-card source-card-selected" : "source-card");
    card.type = "button";
    card.setAttribute("aria-pressed", String(selected));
    const info = el("div", "source-info");
    const meta = doc.profileTypeHint
      ? `${doc.profileTypeHint} · ${doc.fieldCount} fields`
      : `${doc.fieldCount} fields`;
    info.append(el("div", "source-name", doc.filename), el("div", "source-meta", meta));
    card.append(el("span", "source-avatar", "DOC"), info);
    card.addEventListener("click", () => callbacks.onSelectSource("document", doc.id));
    fragment.append(card);
  }
  return fragment;
}

export function updateReadyTabCard(tab: ActiveTabSnapshot): void {
  const slot = document.getElementById("ready-page-card");
  if (slot !== null) {
    slot.replaceChildren(renderPageCard(tab));
  }
}
export function updateSourceList(
  state: Extract<SidepanelState, { screen: "ready" }>,
  callbacks: SidepanelCallbacks,
): void {
  const list = document.getElementById("source-list");
  if (list !== null) {
    list.replaceChildren(buildSourceListNodes(state, callbacks));
  }
}

function renderReadyScreen(
  state: Extract<SidepanelState, { screen: "ready" }>,
  callbacks: SidepanelCallbacks,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const body = el("div", "ready-body");

  const sourceSection = el("section");
  const head = el("div", "section-head");
  head.append(el("span", "section-label", "Source"));
  const segmented = el("div", "segmented");
  segmented.setAttribute("role", "tablist");

  const profBtn = el(
    "button",
    state.activeSourceTab === "profile" ? "seg-btn seg-btn-active" : "seg-btn",
    `Profiles (${state.profiles.length})`,
  );
  profBtn.type = "button";
  profBtn.setAttribute("role", "tab");
  profBtn.setAttribute("aria-selected", String(state.activeSourceTab === "profile"));
  profBtn.addEventListener("click", () => callbacks.onSelectSourceTab("profile"));

  const docBtn = el(
    "button",
    state.activeSourceTab === "document" ? "seg-btn seg-btn-active" : "seg-btn",
    `Documents (${state.documents.length})`,
  );
  docBtn.type = "button";
  docBtn.setAttribute("role", "tab");
  docBtn.setAttribute("aria-selected", String(state.activeSourceTab === "document"));
  docBtn.addEventListener("click", () => callbacks.onSelectSourceTab("document"));

  segmented.append(profBtn, docBtn);
  head.append(segmented);

  const search = el("input", "search-input");
  search.type = "search";
  search.placeholder =
    state.activeSourceTab === "profile" ? "Search profiles…" : "Search documents…";
  search.value = state.searchQuery;
  search.setAttribute("aria-label", "Search sources");
  search.addEventListener("input", () => callbacks.onSearchQuery(search.value));

  const list = el("div", "source-list");
  list.id = "source-list";
  list.append(buildSourceListNodes(state, callbacks));

  sourceSection.append(head, search, list);

  const pageSection = el("section");
  const pageHead = el("div", "section-head");
  pageHead.append(el("span", "section-label", "Current page"));
  const pageSlot = el("div");
  pageSlot.id = "ready-page-card";
  pageSlot.append(renderPageCard(state.tab));
  pageSection.append(pageHead, pageSlot);

  const resolved = resolveSelectedSource(
    state.profiles,
    state.documents,
    state.activeSourceTab,
    state.selectedSource,
  );
  const scanBtn = el("button", "btn btn-primary btn-block");
  scanBtn.type = "button";
  scanBtn.id = "scan-button";
  scanBtn.disabled = resolved.selected === null;
  scanBtn.append(
    svgIcon("M2.5 5.5V3h2.5M11 3h2.5v2.5M13.5 10.5V13H11M5 13H2.5v-2.5", 15),
    el("span", undefined, "Scan this page"),
  );
  scanBtn.addEventListener("click", () => callbacks.onScan());

  const caption = el(
    "p",
    "helper-caption",
    "Reads the fields on this page. Nothing is typed until you click Fill.",
  );

  body.append(sourceSection, pageSection, scanBtn, caption);

  const footer = el("footer", "panel-footer");
  footer.append(lockNote());

  fragment.append(body, footer);
  return fragment;
}

function renderScanningScreen(
  state: Extract<SidepanelState, { screen: "scanning" }>,
  callbacks: SidepanelCallbacks,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  fragment.append(renderContextBar(state.source, state.tab));

  const statusBox = el("div", "scan-status");
  statusBox.setAttribute("aria-live", "polite");
  if (state.fieldCount !== null) {
    const foundLine = el("div", "scan-status-line");
    foundLine.append(
      svgIcon("M3 8.5l3 3 7-7", 14, "status-ok-icon"),
      el("span", undefined, `Found ${state.fieldCount} fields`),
    );
    statusBox.append(foundLine);
  }
  const matchLine = el("div", "scan-status-line");
  matchLine.append(
    el("span", "spinner"),
    el(
      "span",
      undefined,
      state.source.type === "profile"
        ? "Matching fields to profile…"
        : "Matching fields to document…",
    ),
  );
  const track = el("div", "progress-track");
  track.append(el("div", "progress-bar"));
  statusBox.append(matchLine, track);

  const skeletons = el("div", "skeleton-list");
  for (let i = 0; i < 6; i += 1) {
    const row = el("div", "skeleton-row");
    const head = el("div", "skeleton-head");
    const left = el("div", "skeleton-left");
    const idxBox = el("div", "skel-box");
    idxBox.style.width = "16px";
    const lblBox = el("div", "skel-box");
    lblBox.style.width = i % 2 === 0 ? "88px" : "64px";
    const chipBox = el("div", "skel-box");
    chipBox.style.width = "36px";
    left.append(idxBox, lblBox, chipBox);
    const rightBox = el("div", "skel-box");
    rightBox.style.width = "48px";
    head.append(left, rightBox);
    row.append(head, el("div", "skel-input"));
    skeletons.append(row);
  }

  const footer = el("footer", "panel-footer");
  const row = el("div", "footer-row");
  const fillDisabled = el("button", "btn btn-primary", "Fill fields");
  fillDisabled.type = "button";
  fillDisabled.disabled = true;
  const cancelBtn = el("button", "btn btn-secondary-auto", "Cancel");
  cancelBtn.type = "button";
  cancelBtn.addEventListener("click", () => callbacks.onCancelScan());
  row.append(fillDisabled, cancelBtn);
  footer.append(row, lockNote());

  fragment.append(statusBox, skeletons, footer);
  return fragment;
}

function buildReviewControl(
  row: ReviewRow,
  state: Extract<SidepanelState, { screen: "review" }>,
  callbacks: SidepanelCallbacks,
): HTMLElement {
  const { field } = row;
  const noMatchClass = row.confidence === "none" && row.value === null ? " row-input-nomatch" : "";

  if (
    (field.type === "select-one" ||
      field.type === "select-multiple" ||
      field.type === "custom-dropdown" ||
      field.type === "radio") &&
    field.options &&
    field.options.length > 0
  ) {
    const select = el("select", `row-select${noMatchClass}`);
    select.setAttribute("aria-label", fieldDisplayLabel(field));
    select.disabled = state.filling;
    const current = typeof row.value === "string" ? row.value : "";
    const hasBlank = field.options.some((opt) => opt.value === "");
    if (!hasBlank) {
      const blank = el("option", undefined, "Select…");
      blank.value = "";
      select.append(blank);
    }
    for (const option of field.options) {
      const opt = el("option", undefined, option.text || option.value);
      opt.value = option.value;
      select.append(opt);
    }
    select.value = current;
    select.addEventListener("change", () => {
      callbacks.onRowValueChange(field.fieldId, select.value === "" ? null : select.value);
    });
    return select;
  }

  if (field.type === "checkbox") {
    const label = el("label", "checkbox-control");
    const box = el("input", "row-checkbox-input");
    box.type = "checkbox";
    box.checked = row.value === true;
    box.disabled = state.filling;
    const text = el("span", "row-checkbox-text", box.checked ? "Yes, tick this box" : "Leave unticked");
    box.addEventListener("change", () => {
      text.textContent = box.checked ? "Yes, tick this box" : "Leave unticked";
      callbacks.onRowValueChange(field.fieldId, box.checked);
    });
    label.append(box, text);
    return label;
  }

  if (field.type === "textarea" || field.type === "contenteditable") {
    const area = el("textarea", `row-textarea${noMatchClass}`);
    area.rows = 2;
    area.disabled = state.filling;
    area.setAttribute("aria-label", fieldDisplayLabel(field));
    area.value = typeof row.value === "string" ? row.value : "";
    if (row.confidence === "none") {
      area.placeholder = `No match in ${state.source.type}. Type a value or leave it blank.`;
    }
    area.addEventListener("input", () => callbacks.onRowValueChange(field.fieldId, area.value));
    return area;
  }

  if (field.type === "file") {
    const wrap = el("div");
    const chip = el("div", "file-chip");
    const fileLabel = isFileRefValue(row.value) ? row.value.filename : "No file selected";
    chip.append(el("span", "file-chip-name", fileLabel));
    if (state.documents.length > 0) {
      const changeBtn = el("button", "btn btn-sm file-change-btn", "Change");
      changeBtn.type = "button";
      changeBtn.disabled = state.filling;
      const picker = el("select", "row-select file-select");
      picker.hidden = true;
      picker.disabled = state.filling;
      picker.setAttribute("aria-label", `Choose document for ${fieldDisplayLabel(field)}`);
      const noneOpt = el("option", undefined, "No file (skip)");
      noneOpt.value = "";
      picker.append(noneOpt);
      for (const doc of state.documents) {
        const opt = el("option", undefined, doc.filename);
        opt.value = doc.id;
        picker.append(opt);
      }
      picker.value = isFileRefValue(row.value) ? row.value.documentId : "";
      changeBtn.addEventListener("click", () => {
        picker.hidden = !picker.hidden;
      });
      picker.addEventListener("change", () => {
        if (picker.value === "") {
          callbacks.onRowValueChange(field.fieldId, null);
          chip.querySelector(".file-chip-name")!.textContent = "No file selected";
        } else {
          const picked = state.documents.find((d) => d.id === picker.value);
          if (picked) {
            callbacks.onRowValueChange(field.fieldId, {
              documentId: picked.id,
              filename: picked.filename,
            });
            chip.querySelector(".file-chip-name")!.textContent = picked.filename;
          }
        }
        picker.hidden = true;
      });
      chip.append(changeBtn);
      wrap.append(chip, picker);
    } else {
      wrap.append(chip);
    }
    return wrap;
  }

  const input = el("input", `row-input${noMatchClass}`);
  if (field.type === "password") {
    input.type = "password";
  } else if (field.type === "email" || field.type === "tel" || field.type === "url" || field.type === "number") {
    input.type = field.type;
  } else if (field.type === "date" && (!field.dateFormatHint || field.dateFormatHint === "YYYY-MM-DD")) {
    input.type = "date";
  } else {
    input.type = "text";
  }
  input.disabled = state.filling;
  input.setAttribute("aria-label", fieldDisplayLabel(field));
  input.value = typeof row.value === "string" ? row.value : "";
  if (row.confidence === "none") {
    input.placeholder = `No match in ${state.source.type}. Type a value or leave it blank.`;
  }
  input.addEventListener("input", () => callbacks.onRowValueChange(field.fieldId, input.value));
  return input;
}

function buildReviewSummaryNodes(rows: ReviewRow[]): DocumentFragment {
  const counts = summarizeReviewRows(rows);
  const frag = document.createDocumentFragment();
  frag.append(el("span", undefined, `${counts.total} fields · `));

  const ok = el("span", "sum-ok");
  ok.append(el("span", "sum-dot"), el("span", undefined, `${counts.matched} matched`));
  frag.append(ok);

  if (counts.lowConfidence > 0) {
    frag.append(el("span", undefined, " · "));
    const warn = el("span", "sum-warn");
    warn.append(el("span", "sum-dot"), el("span", undefined, `${counts.lowConfidence} low confidence`));
    frag.append(warn);
  }
  if (counts.noMatch > 0) {
    frag.append(el("span", undefined, " · "));
    const mut = el("span", "sum-mut");
    mut.append(el("span", "sum-dot"), el("span", undefined, `${counts.noMatch} no match`));
    frag.append(mut);
  }
  return frag;
}

export function updateReviewLiveState(state: Extract<SidepanelState, { screen: "review" }>): void {
  const countsEl = document.getElementById("review-counts");
  if (countsEl !== null) {
    countsEl.replaceChildren(buildReviewSummaryNodes(state.rows));
  }
  const counts = summarizeReviewRows(state.rows);
  const fillBtn = document.getElementById("fill-button") as HTMLButtonElement | null;
  if (fillBtn !== null) {
    fillBtn.textContent = state.filling
      ? "Filling…"
      : `Fill ${counts.includedCount} field${counts.includedCount === 1 ? "" : "s"}`;
    fillBtn.disabled = counts.includedCount === 0 || state.filling;
  }
  const cancelBtn = document.getElementById("cancel-review-button") as HTMLButtonElement | null;
  if (cancelBtn !== null) {
    cancelBtn.disabled = state.filling;
  }
  for (const row of state.rows) {
    const rowEl = document.querySelector(`[data-field-id="${CSS.escape(row.field.fieldId)}"]`);
    if (rowEl !== null) {
      rowEl.classList.toggle("review-row-excluded", !isRowFillable(row));
      const toggle = rowEl.querySelector<HTMLInputElement>(".row-toggle-input");
      if (toggle !== null) {
        toggle.checked = row.included;
        toggle.disabled = state.filling || (row.value === null && row.field.type !== "checkbox");
      }
      const checkbox = rowEl.querySelector<HTMLInputElement>(".row-checkbox-input");
      if (checkbox !== null) {
        checkbox.checked = row.value === true;
        checkbox.disabled = state.filling;
      }
      const checkboxText = rowEl.querySelector<HTMLElement>(".row-checkbox-text");
      if (checkboxText !== null) {
        checkboxText.textContent = row.value === true ? "Yes, tick this box" : "Leave unticked";
      }
      for (const control of rowEl.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
      >(".row-input, .row-select, .row-textarea, .file-change-btn")) {
        control.disabled = state.filling;
        if (!control.classList.contains("file-change-btn")) {
          control.classList.toggle("row-input-nomatch", row.confidence === "none" && row.value === null);
        }
      }
    }
  }
}

function renderReviewScreen(
  state: Extract<SidepanelState, { screen: "review" }>,
  callbacks: SidepanelCallbacks,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  fragment.append(renderContextBar(state.source, state.tab));

  const summary = el("div", "review-summary");
  const countsEl = el("div", "summary-counts");
  countsEl.id = "review-counts";
  countsEl.setAttribute("aria-live", "polite");
  countsEl.append(buildReviewSummaryNodes(state.rows));
  summary.append(
    countsEl,
    el("p", "summary-hint", "Hover a row to find the field on the page. Edit any value before filling."),
  );
  if (state.map.partial) {
    summary.append(
      el("div", "banner-warn", "AI mapping unavailable — showing rule-based matches only."),
    );
  }

  const list = el("div", "scroll-list");
  list.id = "review-list";
  list.addEventListener("mouseleave", () => callbacks.onRowHover(null));

  for (const row of state.rows) {
    const classes = ["review-row"];
    if (row.confidence === "low") {
      classes.push("review-row-low");
    }
    if (!isRowFillable(row)) {
      classes.push("review-row-excluded");
    }
    const rowEl = el("div", classes.join(" "));
    rowEl.dataset.fieldId = row.field.fieldId;
    rowEl.addEventListener("mouseenter", () => callbacks.onRowHover(row.field.fieldId));

    const head = el("div", "row-head");
    const badge = confidenceBadge(row.confidence);
    const toggleWrap = el("label", "switch");
    const toggle = el("input", "row-toggle-input");
    toggle.type = "checkbox";
    toggle.checked = row.included;
    toggle.disabled = state.filling || (row.value === null && row.field.type !== "checkbox");
    toggle.setAttribute("aria-label", `Include ${fieldDisplayLabel(row.field)}`);
    toggle.addEventListener("change", () => callbacks.onRowToggle(row.field.fieldId, toggle.checked));
    toggleWrap.append(toggle, el("span", "switch-track"));

    head.append(
      el("span", "row-index", String(row.index)),
      el("span", "row-label", fieldDisplayLabel(row.field)),
      el("span", "type-chip", typeChipLabel(row.field.type)),
      el("span", "row-head-spacer"),
      el("span", badge.className, badge.label),
      toggleWrap,
    );

    rowEl.append(head, buildReviewControl(row, state, callbacks));

    if (row.field.dateFormatHint) {
      rowEl.append(el("p", "row-note", `Page format ${row.field.dateFormatHint}`));
    }
    if (row.note) {
      rowEl.append(
        el("p", row.confidence === "low" ? "row-note row-note-warn" : "row-note", row.note),
      );
    }
    list.append(rowEl);
  }

  const counts = summarizeReviewRows(state.rows);
  const footer = el("footer", "panel-footer");
  if (state.errorBanner) {
    footer.append(el("div", "banner-err", state.errorBanner));
  }
  const footerRow = el("div", "footer-row");
  const fillBtn = el(
    "button",
    "btn btn-primary",
    state.filling
      ? "Filling…"
      : `Fill ${counts.includedCount} field${counts.includedCount === 1 ? "" : "s"}`,
  );
  fillBtn.type = "button";
  fillBtn.id = "fill-button";
  fillBtn.disabled = counts.includedCount === 0 || state.filling;
  fillBtn.addEventListener("click", () => callbacks.onFill());

  const cancelBtn = el("button", "btn btn-secondary-auto", "Cancel");
  cancelBtn.type = "button";
  cancelBtn.id = "cancel-review-button";
  cancelBtn.disabled = state.filling;
  cancelBtn.addEventListener("click", () => callbacks.onCancelReview());

  footerRow.append(fillBtn, cancelBtn);
  footer.append(footerRow, lockNote());

  fragment.append(summary, list, footer);
  return fragment;
}

function renderResultStatusIcon(result: ResultRow["result"]["result"]): SVGSVGElement {
  if (result === "filled") {
    return svgIcon("M3 8.5l3 3 7-7", 14, "status-ok-icon");
  }
  if (result === "failed") {
    return svgIcon("M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.5M8 10.8h.01", 14, "status-err-icon");
  }
  return svgIcon("M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM5.5 8h5", 14, "status-skip-icon");
}

function renderResultsScreen(
  state: Extract<SidepanelState, { screen: "results" }>,
  callbacks: SidepanelCallbacks,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  fragment.append(renderContextBar(state.source, state.tab));

  const summary = el("div", "results-summary");
  summary.setAttribute("aria-live", "polite");
  const counts = el("div", "results-counts");
  counts.append(
    el("span", "count-ok", `${state.summary.filled} filled`),
    el("span", undefined, "·"),
    el("span", "count-err", `${state.summary.failed} failed`),
    el("span", undefined, "·"),
    el("span", "count-skip", `${state.summary.skipped} skipped`),
  );

  const total = Math.max(1, state.summary.filled + state.summary.failed + state.summary.skipped);
  const bar = el("div", "results-bar");
  if (state.summary.filled > 0) {
    const seg = el("div", "bar-ok");
    seg.style.width = `${(state.summary.filled / total) * 100}%`;
    bar.append(seg);
  }
  if (state.summary.failed > 0) {
    const seg = el("div", "bar-err");
    seg.style.width = `${(state.summary.failed / total) * 100}%`;
    bar.append(seg);
  }
  if (state.summary.skipped > 0) {
    const seg = el("div", "bar-skip");
    seg.style.width = `${(state.summary.skipped / total) * 100}%`;
    bar.append(seg);
  }

  const logStatus = el("div", state.savedToLog ? "log-status" : "log-status log-status-warn");
  logStatus.append(
    svgIcon(state.savedToLog ? "M3 8.5l3 3 7-7" : "M8 4v4.5M8 11h.01", 12),
    el(
      "span",
      undefined,
      state.savedToLog ? "Saved to mapping log" : state.logError ?? "Could not save mapping log",
    ),
  );
  summary.append(counts, bar, logStatus);

  const list = el("div", "scroll-list");
  for (const row of state.rows) {
    const isFailed = row.result.result === "failed";
    const rowEl = el("div", isFailed ? "result-row result-row-failed" : "result-row");
    const top = el("div", "result-row-top");
    const display = formatResultValue(row.field, row.result);
    top.append(
      renderResultStatusIcon(row.result.result),
      el("span", "row-index", String(row.index)),
      el("span", "row-label", fieldDisplayLabel(row.field)),
      el("span", display.muted ? "result-value result-value-muted" : "result-value", display.text),
    );
    rowEl.append(top);

    if (isFailed) {
      rowEl.append(
        el("p", "result-err-text", row.result.error ?? "Could not fill this field."),
      );
      if (row.field.options && row.field.options.length > 0) {
        const retryRow = el("div", "result-retry-row");
        retryRow.append(el("span", "result-retry-label", "Pick from page:"));
        const select = el("select", "row-select");
        select.disabled = state.retrying;
        select.setAttribute("aria-label", `Retry value for ${fieldDisplayLabel(row.field)}`);
        const hasBlank = row.field.options.some((opt) => opt.value === "");
        if (!hasBlank) {
          const blank = el("option", undefined, "Select…");
          blank.value = "";
          select.append(blank);
        }
        for (const opt of row.field.options) {
          const optionEl = el("option", undefined, opt.text || opt.value);
          optionEl.value = opt.value;
          select.append(optionEl);
        }
        select.value = typeof row.retryValue === "string" ? row.retryValue : "";
        select.addEventListener("change", () =>
          callbacks.onRetryValueChange(row.field.fieldId, select.value === "" ? null : select.value),
        );
        retryRow.append(select);
        rowEl.append(retryRow);
      } else if (row.field.type !== "file" && row.field.type !== "checkbox") {
        const retryRow = el("div", "result-retry-row");
        const input = el("input", "row-input");
        input.type = row.field.type === "password" ? "password" : "text";
        input.disabled = state.retrying;
        input.setAttribute("aria-label", `Retry value for ${fieldDisplayLabel(row.field)}`);
        input.value = typeof row.retryValue === "string" ? row.retryValue : "";
        input.placeholder = "Edit value to retry";
        input.addEventListener("input", () =>
          callbacks.onRetryValueChange(row.field.fieldId, input.value),
        );
        retryRow.append(input);
        rowEl.append(retryRow);
      }
    }
    list.append(rowEl);
  }

  const footer = el("footer", "panel-footer");
  if (state.errorBanner) {
    footer.append(el("div", "banner-err", state.errorBanner));
  }
  footer.append(el("p", "footer-hint", "Multi-step form? Click Next on the page, then Rescan."));
  const secondaryRow = el("div", "footer-row");
  const retryBtn = el("button", "btn", state.retrying ? "Retrying…" : "Retry failed");
  retryBtn.type = "button";
  retryBtn.id = "retry-failed-button";
  retryBtn.disabled = state.summary.failed === 0 || state.retrying;
  retryBtn.addEventListener("click", () => callbacks.onRetryFailed());

  const rescanBtn = el("button", "btn", "Rescan");
  rescanBtn.type = "button";
  rescanBtn.id = "rescan-button";
  rescanBtn.disabled = state.retrying;
  rescanBtn.addEventListener("click", () => callbacks.onRescan());
  secondaryRow.append(retryBtn, rescanBtn);

  const doneBtn = el("button", "btn btn-primary btn-block", "Done");
  doneBtn.type = "button";
  doneBtn.id = "done-button";
  doneBtn.addEventListener("click", () => callbacks.onDone());

  footer.append(
    secondaryRow,
    doneBtn,
    el("p", "safety-note", "Submit is never clicked for you. Check the page, then submit it yourself."),
  );

  fragment.append(summary, list, footer);
  return fragment;
}

export function renderSidepanel(state: SidepanelState, callbacks: SidepanelCallbacks): void {
  const host = hostOf(state.backendUrl);
  requireElement("host-label").textContent = host ?? NOT_CONNECTED_LABEL;
  requireElement("host-dot").className = dotClass(state.connection);

  const root = requireElement("state");
  switch (state.screen) {
    case "loading": {
      const view = getPanelView({ status: "connecting" }, host);
      root.className = `panel-main state state-${view.tone}`;
      root.replaceChildren(renderEdgeView(view, null, false, callbacks.onAction));
      return;
    }
    case "edge": {
      const view = getEdgeView(state.edgeKind, host, state.message);
      root.className = `panel-main state state-${view.tone}`;
      const showTabPill = state.edgeKind === "no_form" || state.edgeKind === "restricted";
      root.replaceChildren(renderEdgeView(view, state.tab, showTabPill, callbacks.onAction));
      return;
    }
    case "ready": {
      root.className = "panel-main screen-ready";
      root.replaceChildren(renderReadyScreen(state, callbacks));
      return;
    }
    case "scanning": {
      root.className = "panel-main screen-scanning";
      root.replaceChildren(renderScanningScreen(state, callbacks));
      return;
    }
    case "review": {
      root.className = "panel-main screen-review";
      root.replaceChildren(renderReviewScreen(state, callbacks));
      return;
    }
    case "results": {
      root.className = "panel-main screen-results";
      root.replaceChildren(renderResultsScreen(state, callbacks));
      return;
    }
  }
}
