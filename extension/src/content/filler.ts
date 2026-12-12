import type { FileRefValue, FillItemResult, FillTarget, MappedFieldValue } from "../types/forms";

const AF_ID_ATTR = "data-af-id";
const CUSTOM_DROPDOWN_TIMEOUT_MS = 800;
const CUSTOM_DROPDOWN_POLL_MS = 50;
const OPTION_SELECTOR = '[role="option"], [role="menuitem"], [role="menuitemradio"]';

export type FillOptions = {
  customDropdownTimeoutMs?: number;
};

type ParsedDate = {
  yyyy: string;
  mm: string;
  dd: string;
};

function findFieldElements(doc: Document, fieldId: string): HTMLElement[] {
  const matches: HTMLElement[] = [];
  for (const el of doc.querySelectorAll(`[${AF_ID_ATTR}]`)) {
    if (el.getAttribute(AF_ID_ATTR) === fieldId) {
      matches.push(el as HTMLElement);
    }
  }
  return matches;
}

function isPasswordField(target: FillTarget, elements: HTMLElement[]): boolean {
  if (target.type.toLowerCase() === "password") {
    return true;
  }
  return elements.some(
    (el) =>
      el.tagName.toLowerCase() === "input" &&
      (el.getAttribute("type") ?? "").toLowerCase().trim() === "password",
  );
}

function isDisabledOrReadOnly(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
    return true;
  }
  if (el.hasAttribute("readonly") || el.getAttribute("aria-readonly") === "true") {
    return true;
  }
  const disabledFieldset = el.closest("fieldset[disabled]");
  if (disabledFieldset) {
    const firstLegend = disabledFieldset.querySelector("legend");
    if (!firstLegend || !firstLegend.contains(el)) {
      return true;
    }
  }
  if ("disabled" in el && Boolean((el as HTMLInputElement).disabled)) {
    return true;
  }
  if ("readOnly" in el && Boolean((el as HTMLInputElement).readOnly)) {
    return true;
  }
  return false;
}

function getNativeValueSetter(
  el: HTMLInputElement | HTMLTextAreaElement,
): ((value: string) => void) | null {
  const win = el.ownerDocument.defaultView;
  const tag = el.tagName.toLowerCase();
  const proto =
    tag === "textarea"
      ? (win?.HTMLTextAreaElement.prototype ?? HTMLTextAreaElement.prototype)
      : (win?.HTMLInputElement.prototype ?? HTMLInputElement.prototype);
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (!descriptor?.set) {
    return null;
  }
  const setter = descriptor.set;
  return (value: string) => setter.call(el, value);
}

function setNativeControlValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  el.focus();
  const setValue = getNativeValueSetter(el);
  if (setValue) {
    setValue(value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
}

function valueToString(value: MappedFieldValue): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "object") {
    return value.filename;
  }
  return String(value);
}

function toBoolean(value: MappedFieldValue): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) {
      return true;
    }
    if (["false", "0", "no", "off", ""].includes(normalized)) {
      return false;
    }
  }
  return null;
}

function parseDateParts(raw: string, hint?: string | null): ParsedDate | null {
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|T|\s)/);
  if (isoMatch && isoMatch[1] && isoMatch[2] && isoMatch[3]) {
    return {
      yyyy: isoMatch[1],
      mm: isoMatch[2].padStart(2, "0"),
      dd: isoMatch[3].padStart(2, "0"),
    };
  }

  const slashOrDash = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (slashOrDash && slashOrDash[1] && slashOrDash[2] && slashOrDash[3]) {
    const first = Number(slashOrDash[1]);
    const second = Number(slashOrDash[2]);
    const year = slashOrDash[3];
    const hintUpper = (hint ?? "").toUpperCase();
    const isMonthFirst = hintUpper.startsWith("MM") || (second > 12 && first <= 12);
    const mm = isMonthFirst ? slashOrDash[1] : slashOrDash[2];
    const dd = isMonthFirst ? slashOrDash[2] : slashOrDash[1];
    return {
      yyyy: year,
      mm: mm.padStart(2, "0"),
      dd: dd.padStart(2, "0"),
    };
  }

  return null;
}

function formatDateValue(raw: string, isNativeDateInput: boolean, hint?: string | null): string {
  const parts = parseDateParts(raw, hint);
  if (!parts) {
    return raw;
  }
  if (isNativeDateInput) {
    return `${parts.yyyy}-${parts.mm}-${parts.dd}`;
  }
  const normalizedHint = (hint ?? "").toUpperCase().trim();
  switch (normalizedHint) {
    case "DD/MM/YYYY":
      return `${parts.dd}/${parts.mm}/${parts.yyyy}`;
    case "MM/DD/YYYY":
      return `${parts.mm}/${parts.dd}/${parts.yyyy}`;
    case "DD-MM-YYYY":
      return `${parts.dd}-${parts.mm}-${parts.yyyy}`;
    case "MM-DD-YYYY":
      return `${parts.mm}-${parts.dd}-${parts.yyyy}`;
    case "DD.MM.YYYY":
      return `${parts.dd}.${parts.mm}.${parts.yyyy}`;
    case "YYYY/MM/DD":
      return `${parts.yyyy}/${parts.mm}/${parts.dd}`;
    case "YYYY-MM-DD":
      return `${parts.yyyy}-${parts.mm}-${parts.dd}`;
    default:
      return raw;
  }
}

function isOptionDisabled(opt: HTMLOptionElement): boolean {
  if (opt.disabled) {
    return true;
  }
  const parent = opt.parentElement;
  if (parent && parent.tagName.toLowerCase() === "optgroup") {
    return (parent as HTMLOptGroupElement).disabled;
  }
  return false;
}

function findMatchingOption(
  options: HTMLOptionsCollection,
  desiredRaw: string,
): HTMLOptionElement | null {
  const desired = desiredRaw.trim();
  const desiredLower = desired.toLowerCase();
  const enabledOptions = Array.from(options).filter((opt) => !isOptionDisabled(opt));

  for (const opt of enabledOptions) {
    if (opt.value === desired) {
      return opt;
    }
  }
  for (const opt of enabledOptions) {
    if (opt.value.trim().toLowerCase() === desiredLower) {
      return opt;
    }
  }
  for (const opt of enabledOptions) {
    if ((opt.textContent ?? "").trim().toLowerCase() === desiredLower) {
      return opt;
    }
  }
  for (const opt of enabledOptions) {
    if (opt.label.trim().toLowerCase() === desiredLower) {
      return opt;
    }
  }
  return null;
}

function setNativeSelectValue(selectEl: HTMLSelectElement, value: string): void {
  const win = selectEl.ownerDocument.defaultView;
  const proto = win?.HTMLSelectElement.prototype ?? HTMLSelectElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(selectEl, value);
  } else {
    selectEl.value = value;
  }
}

function fillSelectField(
  selectEl: HTMLSelectElement,
  target: FillTarget,
): FillItemResult {
  const raw = valueToString(target.value);
  if (selectEl.multiple) {
    const tokens = raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    if (tokens.length === 0) {
      return {
        fieldId: target.fieldId,
        finalValue: null,
        edited: false,
        result: "skipped",
        error: null,
      };
    }

    const matchedOptions: HTMLOptionElement[] = [];
    for (const token of tokens) {
      const opt = findMatchingOption(selectEl.options, token);
      if (!opt) {
        return {
          fieldId: target.fieldId,
          finalValue: target.value,
          edited: false,
          result: "failed",
          error: "Option not found",
        };
      }
      matchedOptions.push(opt);
    }

    const matchedSet = new Set(matchedOptions);
    for (const opt of Array.from(selectEl.options)) {
      opt.selected = matchedSet.has(opt);
    }
    selectEl.dispatchEvent(new Event("input", { bubbles: true }));
    selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    return {
      fieldId: target.fieldId,
      finalValue: matchedOptions.map((opt) => opt.value).join(", "),
      edited: false,
      result: "filled",
      error: null,
    };
  }

  const matched = findMatchingOption(selectEl.options, raw);
  if (!matched) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Option not found",
    };
  }

  matched.selected = true;
  setNativeSelectValue(selectEl, matched.value);
  selectEl.dispatchEvent(new Event("input", { bubbles: true }));
  selectEl.dispatchEvent(new Event("change", { bubbles: true }));

  return {
    fieldId: target.fieldId,
    finalValue: matched.value,
    edited: false,
    result: "filled",
    error: null,
  };
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function getRadioLabelText(radio: HTMLInputElement, doc: Document): string {
  const labelledBy = radio.getAttribute("aria-labelledby");
  if (labelledBy) {
    const parts = labelledBy
      .trim()
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? "")
      .map(collapseWhitespace)
      .filter((part) => part.length > 0);
    if (parts.length > 0) {
      return parts.join(" ");
    }
  }

  const id = radio.getAttribute("id");
  if (id) {
    for (const label of doc.querySelectorAll("label[for]")) {
      if (label.getAttribute("for") === id) {
        return collapseWhitespace(label.textContent ?? "");
      }
    }
  }
  const wrapping = radio.closest("label");
  if (wrapping) {
    const clone = wrapping.cloneNode(true) as HTMLElement;
    for (const input of clone.querySelectorAll("input")) {
      input.remove();
    }
    return collapseWhitespace(clone.textContent ?? "");
  }
  return "";
}

function fillRadioGroup(
  elements: HTMLElement[],
  doc: Document,
  target: FillTarget,
): FillItemResult {
  const first = elements[0] as HTMLInputElement;
  let radios = elements.filter(
    (el): el is HTMLInputElement =>
      el.tagName.toLowerCase() === "input" &&
      (el.getAttribute("type") ?? "").toLowerCase() === "radio",
  );

  if (radios.length <= 1 && first.name) {
    const form = first.closest("form");
    const InputCtor = doc.defaultView?.HTMLInputElement ?? HTMLInputElement;
    radios = Array.from(doc.querySelectorAll('input[type="radio"]')).filter(
      (candidate): candidate is HTMLInputElement =>
        candidate instanceof InputCtor &&
        candidate.name === first.name &&
        candidate.closest("form") === form,
    );
  }

  const desired = collapseWhitespace(valueToString(target.value));
  const desiredLower = desired.toLowerCase();

  const matched =
    radios.find((r) => r.value === desired) ??
    radios.find((r) => r.value.trim().toLowerCase() === desiredLower) ??
    radios.find((r) => getRadioLabelText(r, doc).toLowerCase() === desiredLower);

  if (!matched) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Option not found",
    };
  }

  if (isDisabledOrReadOnly(matched)) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Field is disabled or read-only",
    };
  }

  if (!matched.checked) {
    matched.click();
  }

  return {
    fieldId: target.fieldId,
    finalValue: matched.value,
    edited: false,
    result: "filled",
    error: null,
  };
}

function decodeBase64ToBytes(base64Data: string): Uint8Array<ArrayBuffer> {
  const commaIdx = base64Data.indexOf(",");
  const clean = commaIdx >= 0 ? base64Data.slice(commaIdx + 1) : base64Data;
  const binary = atob(clean);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function fillFileField(input: HTMLInputElement, target: FillTarget): FillItemResult {
  if (!target.file) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: target.value === null ? "skipped" : "failed",
      error: target.value === null ? null : "File data not provided",
    };
  }

  const bytes = decodeBase64ToBytes(target.file.base64Data);
  const file = new File([bytes], target.file.filename, {
    type: target.file.mimeType || "application/octet-stream",
  });
  const win = input.ownerDocument.defaultView;
  const DataTransferCtor = win?.DataTransfer ?? globalThis.DataTransfer;
  if (typeof DataTransferCtor !== "function") {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "DataTransfer is unavailable",
    };
  }
  const transfer = new DataTransferCtor();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));

  const refValue: FileRefValue = {
    documentId: target.file.documentId,
    filename: target.file.filename,
  };

  return {
    fieldId: target.fieldId,
    finalValue: refValue,
    edited: false,
    result: "filled",
    error: null,
  };
}

function isOptionVisible(el: Element, doc: Document): boolean {
  const win = doc.defaultView;
  let current: Element | null = el;
  while (current && current !== doc.documentElement) {
    if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (win) {
      const style = win.getComputedStyle(current);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse"
      ) {
        return false;
      }
    }
    current = current.parentElement;
  }
  return true;
}

function findCustomOptionElement(
  trigger: HTMLElement,
  doc: Document,
  desired: string,
  includeDocumentFallback: boolean,
): HTMLElement | null {
  const desiredLower = desired.trim().toLowerCase();
  const candidates: Element[] = [];

  const controlledIds = [trigger.getAttribute("aria-controls"), trigger.getAttribute("aria-owns")]
    .filter((id): id is string => Boolean(id && id.trim()))
    .flatMap((ids) => ids.trim().split(/\s+/));

  for (const id of controlledIds) {
    const container = doc.getElementById(id);
    if (container) {
      candidates.push(...container.querySelectorAll(OPTION_SELECTOR));
    }
  }

  candidates.push(...trigger.querySelectorAll(OPTION_SELECTOR));
  if (includeDocumentFallback) {
    candidates.push(...doc.querySelectorAll(OPTION_SELECTOR));
  }

  const seen = new Set<Element>();
  const visible = candidates.filter((el) => {
    if (seen.has(el)) {
      return false;
    }
    seen.add(el);
    return isOptionVisible(el, doc);
  });

  for (const opt of visible) {
    const dataValue = opt.getAttribute("data-value");
    if (dataValue !== null && dataValue.trim().toLowerCase() === desiredLower) {
      return opt as HTMLElement;
    }
  }
  for (const opt of visible) {
    if ((opt.textContent ?? "").trim().toLowerCase() === desiredLower) {
      return opt as HTMLElement;
    }
  }
  return null;
}

function clickWithoutSubmitting(el: HTMLElement): void {
  const form = el.closest("form");
  if (!form) {
    el.click();
    return;
  }
  const blockSubmit = (event: Event): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  form.addEventListener("submit", blockSubmit, true);
  try {
    el.click();
  } finally {
    form.removeEventListener("submit", blockSubmit, true);
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fillCustomDropdown(
  trigger: HTMLElement,
  doc: Document,
  target: FillTarget,
  timeoutMs: number,
): Promise<FillItemResult> {
  const desired = valueToString(target.value).trim();
  if (!desired) {
    return {
      fieldId: target.fieldId,
      finalValue: null,
      edited: false,
      result: "skipped",
      error: null,
    };
  }

  let option = findCustomOptionElement(trigger, doc, desired, false);
  if (!option) {
    if (trigger.getAttribute("aria-expanded") !== "true") {
      trigger.focus();
      clickWithoutSubmitting(trigger);
    }
    option = findCustomOptionElement(trigger, doc, desired, true);
    let elapsed = 0;
    while (!option && elapsed < timeoutMs) {
      const step = Math.min(CUSTOM_DROPDOWN_POLL_MS, timeoutMs - elapsed);
      await waitMs(step);
      elapsed += step;
      option = findCustomOptionElement(trigger, doc, desired, true);
    }
  }

  if (!option) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Option not found after open",
    };
  }

  clickWithoutSubmitting(option);
  const chosenValue =
    option.getAttribute("data-value") ?? ((option.textContent ?? "").trim() || desired);
  return {
    fieldId: target.fieldId,
    finalValue: chosenValue,
    edited: false,
    result: "filled",
    error: null,
  };
}

async function fillSingleTarget(
  target: FillTarget,
  doc: Document,
  options: FillOptions,
): Promise<FillItemResult> {
  const elements = findFieldElements(doc, target.fieldId);

  if (isPasswordField(target, elements)) {
    return {
      fieldId: target.fieldId,
      finalValue: null,
      edited: false,
      result: "skipped",
      error: "Password fields are not auto-filled",
    };
  }

  const primary = elements[0];
  if (!primary) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Field not found on page",
    };
  }

  if (target.value === null && !target.file) {
    return {
      fieldId: target.fieldId,
      finalValue: null,
      edited: false,
      result: "skipped",
      error: null,
    };
  }

  const win = primary.ownerDocument.defaultView;
  const InputCtor = win?.HTMLInputElement ?? HTMLInputElement;
  const TextAreaCtor = win?.HTMLTextAreaElement ?? HTMLTextAreaElement;
  const SelectCtor = win?.HTMLSelectElement ?? HTMLSelectElement;

  const tag = primary.tagName.toLowerCase();
  const elInputType =
    tag === "input" ? (primary.getAttribute("type") ?? "text").toLowerCase().trim() : "";
  const effectiveType = target.type.toLowerCase();

  if (effectiveType === "radio" || elInputType === "radio") {
    return fillRadioGroup(elements, doc, target);
  }

  if (isDisabledOrReadOnly(primary)) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Field is disabled or read-only",
    };
  }

  if (effectiveType === "file" || elInputType === "file") {
    if (!(primary instanceof InputCtor)) {
      return {
        fieldId: target.fieldId,
        finalValue: target.value,
        edited: false,
        result: "failed",
        error: "Target is not a file input",
      };
    }
    return fillFileField(primary, target);
  }

  if (effectiveType === "checkbox" || elInputType === "checkbox") {
    if (!(primary instanceof InputCtor)) {
      return {
        fieldId: target.fieldId,
        finalValue: target.value,
        edited: false,
        result: "failed",
        error: "Target is not a checkbox input",
      };
    }
    const desired = toBoolean(target.value);
    if (desired === null) {
      return {
        fieldId: target.fieldId,
        finalValue: target.value,
        edited: false,
        result: "failed",
        error: "Invalid checkbox value",
      };
    }
    if (primary.checked !== desired) {
      primary.click();
    }
    return {
      fieldId: target.fieldId,
      finalValue: desired,
      edited: false,
      result: "filled",
      error: null,
    };
  }

  if (tag === "select" || effectiveType === "select-one" || effectiveType === "select-multiple") {
    if (!(primary instanceof SelectCtor)) {
      return {
        fieldId: target.fieldId,
        finalValue: target.value,
        edited: false,
        result: "failed",
        error: "Target is not a select element",
      };
    }
    return fillSelectField(primary, target);
  }

  const role = primary.getAttribute("role");
  const ariaHasPopup = primary.getAttribute("aria-haspopup");
  if (
    effectiveType === "custom-dropdown" ||
    role === "combobox" ||
    role === "listbox" ||
    ariaHasPopup === "listbox" ||
    ariaHasPopup === "menu"
  ) {
    return fillCustomDropdown(
      primary,
      doc,
      target,
      options.customDropdownTimeoutMs ?? CUSTOM_DROPDOWN_TIMEOUT_MS,
    );
  }

  const ce = primary.getAttribute("contenteditable");
  if (
    effectiveType === "contenteditable" ||
    ce === "true" ||
    ce === "" ||
    ce === "plaintext-only"
  ) {
    const text = valueToString(target.value);
    primary.focus();
    primary.textContent = text;
    primary.dispatchEvent(new Event("input", { bubbles: true }));
    primary.blur();
    return {
      fieldId: target.fieldId,
      finalValue: text,
      edited: false,
      result: "filled",
      error: null,
    };
  }

  if (!(primary instanceof InputCtor) && !(primary instanceof TextAreaCtor)) {
    return {
      fieldId: target.fieldId,
      finalValue: target.value,
      edited: false,
      result: "failed",
      error: "Unsupported element for text fill",
    };
  }

  const rawText = valueToString(target.value);
  const isDate = effectiveType === "date" || elInputType === "date" || Boolean(target.dateFormatHint);
  const formatted = isDate
    ? formatDateValue(rawText, elInputType === "date", target.dateFormatHint)
    : rawText;

  setNativeControlValue(primary, formatted);

  if (
    (elInputType === "date" || elInputType === "number") &&
    primary.value !== formatted
  ) {
    return {
      fieldId: target.fieldId,
      finalValue: primary.value,
      edited: false,
      result: "failed",
      error: "Value rejected by input",
    };
  }

  return {
    fieldId: target.fieldId,
    finalValue: formatted,
    edited: false,
    result: "filled",
    error: null,
  };
}

/**
 * Fill each target field one at a time using React-safe native setters and
 * real user events. Never clicks or triggers form submission.
 */
export async function fillTargets(
  targets: FillTarget[],
  doc: Document = document,
  options: FillOptions = {},
): Promise<FillItemResult[]> {
  const results: FillItemResult[] = [];
  for (const target of targets) {
    try {
      const result = await fillSingleTarget(target, doc, options);
      results.push(result);
    } catch (error: unknown) {
      results.push({
        fieldId: target.fieldId,
        finalValue: target.value,
        edited: false,
        result: "failed",
        error: error instanceof Error ? error.message : "Unexpected fill error",
      });
    }
  }
  return results;
}
