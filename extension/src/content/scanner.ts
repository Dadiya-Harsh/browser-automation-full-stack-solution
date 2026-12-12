import type { FieldOption, ScanResult, ScannedField } from "../types/forms";

export const AF_ID_ATTR = "data-af-id";
export const MAX_FIELDS = 150;
export const MAX_TEXT_LENGTH = 200;
// The backend rejects the whole map request when a field has more options than this.
export const MAX_OPTIONS = 200;

const CONTROL_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[role="combobox"]',
  '[role="listbox"]',
  '[aria-haspopup="listbox"]',
  '[aria-haspopup="menu"]',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[contenteditable="plaintext-only"]',
].join(", ");

const SKIP_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image"]);

const DATE_PATTERN = /\b(YYYY[-/.]MM[-/.]DD|DD[-/.]MM[-/.]YYYY|MM[-/.]DD[-/.]YYYY)\b/i;

function truncate(value: string): string {
  return value.length > MAX_TEXT_LENGTH ? value.slice(0, MAX_TEXT_LENGTH) : value;
}

// Query strings and fragments often carry session tokens or ids; the backend only needs the page.
function stripQueryAndHash(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return rawUrl.split(/[?#]/)[0] ?? "";
  }
}

function truncateOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? truncate(trimmed) : null;
}

function detectLayoutAvailable(doc: Document, candidates: Element[]): boolean {
  const rootRect = doc.documentElement?.getBoundingClientRect();
  if (rootRect && (rootRect.width > 0 || rootRect.height > 0)) {
    return true;
  }
  const bodyRect = doc.body?.getBoundingClientRect();
  if (bodyRect && (bodyRect.width > 0 || bodyRect.height > 0)) {
    return true;
  }
  return candidates.some((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  });
}

function isElementVisible(el: Element, doc: Document, win: Window, hasLayout: boolean): boolean {
  let current: Element | null = el;
  while (current && current !== doc.documentElement) {
    if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true") {
      return false;
    }
    const style = win.getComputedStyle(current);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    ) {
      return false;
    }
    current = current.parentElement;
  }

  if (hasLayout) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return false;
    }
  }

  return true;
}

function isFieldEnabled(el: Element): boolean {
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
    return false;
  }
  if (el.hasAttribute("readonly") || el.getAttribute("aria-readonly") === "true") {
    return false;
  }
  const disabledFieldset = el.closest("fieldset[disabled]");
  if (disabledFieldset) {
    const firstLegend = disabledFieldset.querySelector("legend");
    if (!firstLegend || !firstLegend.contains(el)) {
      return false;
    }
  }
  if ("disabled" in el && Boolean((el as HTMLInputElement).disabled)) {
    return false;
  }
  if ("readOnly" in el && Boolean((el as HTMLInputElement).readOnly)) {
    return false;
  }
  return true;
}

function isTextControl(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

function isContentEditableElement(el: Element): boolean {
  const ce = el.getAttribute("contenteditable");
  return ce === "true" || ce === "" || ce === "plaintext-only";
}

function readLabelTextWithoutControls(labelEl: HTMLLabelElement): string {
  const clone = labelEl.cloneNode(true) as HTMLLabelElement;
  for (const nested of clone.querySelectorAll(
    'input, select, textarea, button, [role="listbox"], [role="combobox"], [contenteditable]',
  )) {
    nested.remove();
  }
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function extractLabel(el: Element, doc: Document): string | null {
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const parts = labelledBy
      .trim()
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent?.trim() ?? "")
      .filter((part) => part.length > 0);
    if (parts.length > 0) {
      return truncateOrNull(parts.join(" "));
    }
  }

  const elId = el.getAttribute("id");
  if (elId) {
    for (const label of doc.querySelectorAll("label[for]")) {
      if (label.getAttribute("for") === elId) {
        const text = readLabelTextWithoutControls(label as HTMLLabelElement);
        if (text.length > 0) {
          return truncateOrNull(text);
        }
      }
    }
  }

  const wrappingLabel = el.closest("label");
  if (wrappingLabel) {
    const text = readLabelTextWithoutControls(wrappingLabel as HTMLLabelElement);
    if (text.length > 0) {
      return truncateOrNull(text);
    }
  }

  return null;
}

function getControlledIds(el: Element): string[] {
  return [el.getAttribute("aria-controls"), el.getAttribute("aria-owns")]
    .filter((id): id is string => Boolean(id && id.trim()))
    .flatMap((ids) => ids.trim().split(/\s+/));
}

function isMenuTriggerFormControl(el: Element, doc: Document): boolean {
  if (el.closest("form, fieldset") !== null) {
    return true;
  }
  if (extractLabel(el, doc) !== null) {
    return true;
  }
  for (const id of getControlledIds(el)) {
    const container = doc.getElementById(id);
    if (container && container.querySelector('[role="menuitemradio"]')) {
      return true;
    }
  }
  return el.querySelector('[role="menuitemradio"]') !== null;
}

function extractSection(el: Element, doc: Document, win: Window): string | null {
  const fieldset = el.closest("fieldset");
  if (fieldset) {
    const legend = fieldset.querySelector("legend");
    const legendText = truncateOrNull(legend?.textContent);
    if (legendText) {
      return legendText;
    }
  }

  const followingFlag =
    doc.defaultView?.Node?.DOCUMENT_POSITION_FOLLOWING ?? Node.DOCUMENT_POSITION_FOLLOWING;
  let latestHeading: string | null = null;
  for (const heading of doc.querySelectorAll("h1, h2, h3, h4")) {
    if (!isElementVisible(heading, doc, win, false)) {
      continue;
    }
    const relation = heading.compareDocumentPosition(el);
    if ((relation & followingFlag) !== 0) {
      const text = truncateOrNull(heading.textContent);
      if (text) {
        latestHeading = text;
      }
    }
  }
  return latestHeading;
}

function extractFormHeading(doc: Document, win: Window): string | null {
  const formHeading = doc.querySelector("form h1, form h2, form h3, form h4");
  if (formHeading && isElementVisible(formHeading, doc, win, false)) {
    const text = truncateOrNull(formHeading.textContent);
    if (text) {
      return text;
    }
  }

  for (const heading of doc.querySelectorAll("h1, h2, h3, h4")) {
    if (isElementVisible(heading, doc, win, false)) {
      const text = truncateOrNull(heading.textContent);
      if (text) {
        return text;
      }
    }
  }
  return null;
}

function classifyFieldType(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === "select") {
    return (el as HTMLSelectElement).multiple ? "select-multiple" : "select-one";
  }
  if (tag === "textarea") {
    return "textarea";
  }
  const role = el.getAttribute("role");
  const ariaHasPopup = el.getAttribute("aria-haspopup");
  if (
    role === "combobox" ||
    role === "listbox" ||
    ariaHasPopup === "listbox" ||
    ariaHasPopup === "menu"
  ) {
    return "custom-dropdown";
  }
  if (isContentEditableElement(el)) {
    return "contenteditable";
  }
  if (tag === "input") {
    const rawType = (el.getAttribute("type") ?? "text").toLowerCase().trim();
    return rawType || "text";
  }
  return "text";
}

function extractSelectOptions(selectEl: HTMLSelectElement): FieldOption[] {
  return Array.from(selectEl.options)
    .slice(0, MAX_OPTIONS)
    .map((opt) => ({
      value: truncate(opt.value),
      text: truncate((opt.textContent ?? opt.label ?? "").trim()),
    }));
}

function extractCustomDropdownOptions(
  el: Element,
  doc: Document,
  win: Window,
): FieldOption[] | null {
  const optionSelector = '[role="option"], [role="menuitem"], [role="menuitemradio"]';
  const optionNodes: Element[] = [];
  for (const id of getControlledIds(el)) {
    const container = doc.getElementById(id);
    if (container && isElementVisible(container, doc, win, false)) {
      optionNodes.push(...container.querySelectorAll(optionSelector));
    }
  }

  if (optionNodes.length === 0) {
    optionNodes.push(...el.querySelectorAll(optionSelector));
  }

  const visibleOptions = optionNodes
    .filter((opt) => isElementVisible(opt, doc, win, false))
    .map((opt) => {
      const text = truncate((opt.textContent ?? "").trim());
      const value = truncate((opt.getAttribute("data-value") ?? text).trim());
      return { value, text };
    })
    .filter((opt) => opt.text.length > 0 || opt.value.length > 0);

  return visibleOptions.length > 0 ? visibleOptions.slice(0, MAX_OPTIONS) : null;
}

function extractDateFormatHint(type: string, placeholder: string | null): string | null {
  if (type === "date") {
    return "YYYY-MM-DD";
  }
  if (!placeholder) {
    return null;
  }
  const match = placeholder.match(DATE_PATTERN);
  return match && match[1] ? truncate(match[1].toUpperCase()) : null;
}

function extractCurrentValue(el: Element, type: string): string {
  if (type === "password") {
    return "";
  }
  if (type === "file") {
    return "";
  }
  if (type === "checkbox") {
    return (el as HTMLInputElement).checked ? "true" : "";
  }
  if (type === "select-multiple") {
    const selectEl = el as HTMLSelectElement;
    return truncate(
      Array.from(selectEl.selectedOptions)
        .map((opt) => opt.value)
        .join(", "),
    );
  }
  if (type === "contenteditable") {
    return truncate((el.textContent ?? "").trim());
  }
  if (isTextControl(el)) {
    return truncate((el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value ?? "");
  }
  return truncate((el.textContent ?? "").trim());
}

function extractRadioGroupLabel(radios: HTMLInputElement[], doc: Document): string | null {
  const first = radios[0];
  if (!first) {
    return null;
  }
  const radioGroup = first.closest('[role="radiogroup"]');
  if (radioGroup) {
    const groupLabel = extractLabel(radioGroup, doc);
    if (groupLabel) {
      return groupLabel;
    }
    const ariaLabel = truncateOrNull(radioGroup.getAttribute("aria-label"));
    if (ariaLabel) {
      return ariaLabel;
    }
  }

  const fieldset = first.closest("fieldset");
  if (fieldset) {
    const legend = truncateOrNull(fieldset.querySelector("legend")?.textContent);
    if (legend) {
      return legend;
    }
  }

  if (radios.length === 1) {
    return extractLabel(first, doc);
  }
  return null;
}

function collectControlledListboxIds(candidates: Element[]): Set<string> {
  const ids = new Set<string>();
  for (const el of candidates) {
    const role = el.getAttribute("role");
    const hasPopup = el.getAttribute("aria-haspopup");
    if (role === "combobox" || hasPopup === "listbox" || hasPopup === "menu") {
      for (const id of getControlledIds(el)) {
        ids.add(id);
      }
    }
  }
  return ids;
}

function isRequired(el: Element): boolean {
  return (
    el.hasAttribute("required") ||
    el.getAttribute("aria-required") === "true" ||
    ("required" in el && Boolean((el as HTMLInputElement).required))
  );
}

/**
 * Scan visible, enabled form controls on the page, tag each with a temporary
 * `data-af-id`, and return metadata matching `POST /extension/map`.
 */
export function scanPage(doc: Document = document, win: Window = window): ScanResult {
  for (const stale of doc.querySelectorAll(`[${AF_ID_ATTR}]`)) {
    stale.removeAttribute(AF_ID_ATTR);
  }

  const rawCandidates = Array.from(doc.querySelectorAll(CONTROL_SELECTOR));
  const hasLayout = detectLayoutAvailable(doc, rawCandidates);
  const controlledListboxes = collectControlledListboxIds(rawCandidates);

  const visibleControls = rawCandidates.filter((el) => {
    if (el.tagName.toLowerCase() === "input") {
      const inputType = (el.getAttribute("type") ?? "text").toLowerCase().trim();
      if (SKIP_INPUT_TYPES.has(inputType)) {
        return false;
      }
    }
    if (el.getAttribute("role") === "listbox" && el.id && controlledListboxes.has(el.id)) {
      return false;
    }
    if (
      el.getAttribute("aria-haspopup") === "menu" &&
      el.getAttribute("role") !== "combobox" &&
      el.getAttribute("role") !== "listbox" &&
      !isMenuTriggerFormControl(el, doc)
    ) {
      return false;
    }
    return isFieldEnabled(el) && isElementVisible(el, doc, win, hasLayout);
  });

  const fields: ScannedField[] = [];
  const handledRadios = new Set<HTMLInputElement>();
  let nextIndex = 1;

  for (const el of visibleControls) {
    if (fields.length >= MAX_FIELDS) {
      break;
    }

    const type = classifyFieldType(el);

    if (type === "radio" && el.tagName.toLowerCase() === "input") {
      const radioEl = el as HTMLInputElement;
      if (handledRadios.has(radioEl)) {
        continue;
      }

      const name = radioEl.getAttribute("name");
      const groupRadios = name
        ? (visibleControls.filter(
            (candidate) =>
              candidate.tagName.toLowerCase() === "input" &&
              (candidate.getAttribute("type") ?? "").toLowerCase().trim() === "radio" &&
              candidate.getAttribute("name") === name &&
              candidate.closest("form") === radioEl.closest("form"),
          ) as HTMLInputElement[])
        : [radioEl];

      const fieldId = `af-${nextIndex++}`;
      for (const member of groupRadios) {
        handledRadios.add(member);
        member.setAttribute(AF_ID_ATTR, fieldId);
      }

      const checkedRadio = groupRadios.find((member) => member.checked);
      const options: FieldOption[] = groupRadios.slice(0, MAX_OPTIONS).map((member) => {
        const optionText = extractLabel(member, doc) ?? member.value;
        return {
          value: truncate(member.value),
          text: truncate(optionText),
        };
      });

      fields.push({
        fieldId,
        tag: "input",
        type: "radio",
        name: truncateOrNull(name),
        id: truncateOrNull(radioEl.getAttribute("id")),
        label: extractRadioGroupLabel(groupRadios, doc),
        placeholder: null,
        ariaLabel: truncateOrNull(radioEl.getAttribute("aria-label")),
        required: groupRadios.some((member) => isRequired(member)),
        section: extractSection(radioEl, doc, win),
        options,
        currentValue: checkedRadio ? truncate(checkedRadio.value) : "",
      });
      continue;
    }

    const fieldId = `af-${nextIndex++}`;
    el.setAttribute(AF_ID_ATTR, fieldId);

    const placeholder = truncateOrNull(el.getAttribute("placeholder"));
    const dateFormatHint = extractDateFormatHint(type, placeholder);
    const accept = type === "file" ? truncateOrNull(el.getAttribute("accept")) : undefined;

    let options: FieldOption[] | null = null;
    if (type === "select-one" || type === "select-multiple") {
      options = extractSelectOptions(el as HTMLSelectElement);
    } else if (type === "custom-dropdown") {
      options = extractCustomDropdownOptions(el, doc, win);
    }

    const scanned: ScannedField = {
      fieldId,
      tag: el.tagName.toLowerCase(),
      type,
      name: truncateOrNull(el.getAttribute("name")),
      id: truncateOrNull(el.getAttribute("id")),
      label: extractLabel(el, doc),
      placeholder,
      ariaLabel: truncateOrNull(el.getAttribute("aria-label")),
      required: isRequired(el),
      section: extractSection(el, doc, win),
      options,
      currentValue: extractCurrentValue(el, type),
    };

    if (accept !== undefined) {
      scanned.accept = accept;
    }
    if (dateFormatHint !== null) {
      scanned.dateFormatHint = dateFormatHint;
    }

    fields.push(scanned);
  }

  return {
    page: {
      url: truncate(stripQueryAndHash(win.location?.href || doc.URL || "")),
      title: truncate(doc.title ?? ""),
      formHeading: extractFormHeading(doc, win),
    },
    fields,
  };
}
