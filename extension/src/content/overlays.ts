import type { OverlayResultItem, OverlayReviewItem } from "../types/forms";

export const OVERLAY_ROOT_ID = "af-overlay-root";
export const RESULT_AUTO_CLEAR_MS = 4000;
// Safety net if the side panel closes mid-review; each hover re-shows and restarts it.
export const REVIEW_AUTO_CLEAR_MS = 30_000;

const OVERLAY_STATE_SYMBOL = Symbol.for("autofill-agent.overlay-state");
const AF_ID_ATTR = "data-af-id";
const COLOR_ACCENT = "#5b5bd6";
const COLOR_ACCENT_TEXT = "#4646c0";
const COLOR_ACCENT_BG = "#efeffd";
const COLOR_OK = "#15803d";
const COLOR_ERR = "#c0262d";
const COLOR_PILL_BG = "#171717";

type SavedStyle = {
  outline: string;
  outlineOffset: string;
  boxShadow: string;
};

type OverlayState = {
  savedStyles: Map<HTMLElement, SavedStyle>;
  container: HTMLElement | null;
  clearTimer: ReturnType<typeof setTimeout> | null;
  repositionHandler: (() => void) | null;
};

type OverlayDocument = Document & {
  [OVERLAY_STATE_SYMBOL]?: OverlayState;
};

function getState(doc: Document): OverlayState {
  const flaggedDoc = doc as OverlayDocument;
  let state = flaggedDoc[OVERLAY_STATE_SYMBOL];
  if (!state) {
    state = {
      savedStyles: new Map(),
      container: null,
      clearTimer: null,
      repositionHandler: null,
    };
    flaggedDoc[OVERLAY_STATE_SYMBOL] = state;
  }
  return state;
}

function findFieldElements(doc: Document, fieldId: string): HTMLElement[] {
  const matches: HTMLElement[] = [];
  for (const el of doc.querySelectorAll(`[${AF_ID_ATTR}]`)) {
    if (el.getAttribute(AF_ID_ATTR) === fieldId) {
      matches.push(el as HTMLElement);
    }
  }
  return matches;
}

function applyElementOutline(
  state: OverlayState,
  el: HTMLElement,
  outline: string,
  boxShadow?: string,
): void {
  if (!state.savedStyles.has(el)) {
    state.savedStyles.set(el, {
      outline: el.style.outline,
      outlineOffset: el.style.outlineOffset,
      boxShadow: el.style.boxShadow,
    });
  }
  el.style.outline = outline;
  el.style.outlineOffset = "2px";
  if (boxShadow !== undefined) {
    el.style.boxShadow = boxShadow;
  }
}

function createOverlayRoot(doc: Document): HTMLElement {
  const root = doc.createElement("div");
  root.id = OVERLAY_ROOT_ID;
  root.style.position = "fixed";
  root.style.top = "0";
  root.style.left = "0";
  root.style.width = "100%";
  root.style.height = "100%";
  root.style.pointerEvents = "none";
  root.style.zIndex = "2147483647";
  root.style.fontFamily = "Inter, system-ui, sans-serif";
  (doc.body ?? doc.documentElement).appendChild(root);
  return root;
}

function createCircleBadge(doc: Document, text: string, fieldId: string): HTMLElement {
  const badge = doc.createElement("div");
  badge.setAttribute("data-af-badge", fieldId);
  badge.textContent = text;
  badge.style.position = "fixed";
  badge.style.width = "18px";
  badge.style.height = "18px";
  badge.style.borderRadius = "9999px";
  badge.style.display = "flex";
  badge.style.alignItems = "center";
  badge.style.justifyContent = "center";
  badge.style.fontSize = "11px";
  badge.style.fontWeight = "600";
  badge.style.lineHeight = "1";
  badge.style.pointerEvents = "none";
  return badge;
}

function isAnchorInViewport(anchor: HTMLElement, rect: DOMRect): boolean {
  if (!anchor.isConnected) {
    return false;
  }
  if (rect.width === 0 && rect.height === 0) {
    return false;
  }
  const win = anchor.ownerDocument.defaultView;
  if (!win) {
    return true;
  }
  if (
    rect.bottom < 0 ||
    rect.right < 0 ||
    rect.top > win.innerHeight ||
    rect.left > win.innerWidth
  ) {
    return false;
  }
  return true;
}

function positionCornerBadge(badge: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  if (!isAnchorInViewport(anchor, rect)) {
    badge.style.display = "none";
    return;
  }
  badge.style.display = "flex";
  badge.style.top = `${Math.max(0, rect.top - 9)}px`;
  badge.style.left = `${Math.max(0, rect.right - 9)}px`;
}

function positionErrorPill(pill: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  if (!isAnchorInViewport(anchor, rect)) {
    pill.style.display = "none";
    return;
  }
  pill.style.display = "block";
  pill.style.top = `${rect.bottom + 4}px`;
  pill.style.left = `${Math.max(0, rect.right - 140)}px`;
}

function attachReposition(doc: Document, state: OverlayState, update: () => void): void {
  update();
  const win = doc.defaultView;
  if (!win) {
    return;
  }
  state.repositionHandler = update;
  win.addEventListener("scroll", update, true);
  win.addEventListener("resize", update);
}

/**
 * Remove all active in-page outlines, badges, timers, and scroll listeners.
 */
export function clearOverlays(doc: Document = document): void {
  const state = getState(doc);
  if (state.clearTimer !== null) {
    clearTimeout(state.clearTimer);
    state.clearTimer = null;
  }
  if (state.repositionHandler && doc.defaultView) {
    doc.defaultView.removeEventListener("scroll", state.repositionHandler, true);
    doc.defaultView.removeEventListener("resize", state.repositionHandler);
    state.repositionHandler = null;
  }
  for (const [el, saved] of state.savedStyles.entries()) {
    el.style.outline = saved.outline;
    el.style.outlineOffset = saved.outlineOffset;
    el.style.boxShadow = saved.boxShadow;
  }
  state.savedStyles.clear();

  if (state.container) {
    state.container.remove();
    state.container = null;
  }
  doc.getElementById(OVERLAY_ROOT_ID)?.remove();
}

/**
 * Highlight included fields with accent outlines and numbered badges.
 */
export function showReviewOverlays(
  items: OverlayReviewItem[],
  hoveredFieldId?: string | null,
  doc: Document = document,
): void {
  clearOverlays(doc);
  const includedItems = items.filter((item) => item.included);
  if (includedItems.length === 0) {
    return;
  }

  const state = getState(doc);
  const root = createOverlayRoot(doc);
  state.container = root;

  const positioned: Array<{ badge: HTMLElement; anchor: HTMLElement }> = [];

  for (const item of includedItems) {
    const elements = findFieldElements(doc, item.fieldId);
    const anchor = elements[0];
    if (!anchor) {
      continue;
    }

    const isHovered = Boolean(hoveredFieldId && item.fieldId === hoveredFieldId);
    const outline = isHovered ? `2px solid ${COLOR_ACCENT}` : `1.5px solid ${COLOR_ACCENT}`;
    const halo = isHovered ? "0 0 0 4px rgba(91, 91, 214, 0.2)" : undefined;

    for (const el of elements) {
      applyElementOutline(state, el, outline, halo);
    }

    const badge = createCircleBadge(doc, String(item.index), item.fieldId);
    if (isHovered) {
      badge.style.backgroundColor = COLOR_ACCENT;
      badge.style.color = "#ffffff";
    } else {
      badge.style.backgroundColor = COLOR_ACCENT_BG;
      badge.style.color = COLOR_ACCENT_TEXT;
      badge.style.boxShadow = `inset 0 0 0 1px ${COLOR_ACCENT}`;
    }

    root.appendChild(badge);
    positioned.push({ badge, anchor });
  }

  attachReposition(doc, state, () => {
    for (const entry of positioned) {
      positionCornerBadge(entry.badge, entry.anchor);
    }
  });

  state.clearTimer = setTimeout(() => {
    clearOverlays(doc);
  }, REVIEW_AUTO_CLEAR_MS);
}

/**
 * Show per-field fill result outlines and status badges, auto-clearing after 4000ms.
 */
export function showResultOverlays(
  items: OverlayResultItem[],
  doc: Document = document,
): void {
  clearOverlays(doc);
  const activeItems = items.filter((item) => item.result !== "skipped");
  if (activeItems.length === 0) {
    return;
  }

  const state = getState(doc);
  const root = createOverlayRoot(doc);
  state.container = root;

  const badges: Array<{ badge: HTMLElement; anchor: HTMLElement }> = [];
  const pills: Array<{ pill: HTMLElement; anchor: HTMLElement }> = [];

  for (const item of activeItems) {
    const elements = findFieldElements(doc, item.fieldId);
    const anchor = elements[0];
    if (!anchor) {
      continue;
    }

    const isSuccess = item.result === "filled";
    const color = isSuccess ? COLOR_OK : COLOR_ERR;

    for (const el of elements) {
      applyElementOutline(state, el, `1.5px solid ${color}`);
    }

    const badge = createCircleBadge(doc, isSuccess ? "✓" : "!", item.fieldId);
    badge.style.backgroundColor = color;
    badge.style.color = "#ffffff";
    root.appendChild(badge);
    badges.push({ badge, anchor });

    if (!isSuccess && item.error) {
      const pill = doc.createElement("div");
      pill.setAttribute("data-af-error", item.fieldId);
      pill.textContent = item.error;
      pill.style.position = "fixed";
      pill.style.backgroundColor = COLOR_PILL_BG;
      pill.style.color = "#ffffff";
      pill.style.fontSize = "11px";
      pill.style.fontWeight = "500";
      pill.style.lineHeight = "1.2";
      pill.style.padding = "3px 7px";
      pill.style.borderRadius = "4px";
      pill.style.maxWidth = "220px";
      pill.style.whiteSpace = "nowrap";
      pill.style.overflow = "hidden";
      pill.style.textOverflow = "ellipsis";
      pill.style.pointerEvents = "none";
      root.appendChild(pill);
      pills.push({ pill, anchor });
    }
  }

  attachReposition(doc, state, () => {
    for (const entry of badges) {
      positionCornerBadge(entry.badge, entry.anchor);
    }
    for (const entry of pills) {
      positionErrorPill(entry.pill, entry.anchor);
    }
  });

  state.clearTimer = setTimeout(() => {
    clearOverlays(doc);
  }, RESULT_AUTO_CLEAR_MS);
}
