import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml, PANE_DEFAULT_WIDTH } from "../utils";

export const DOCKED_MIN_WIDTH = 290;
export const DOCKED_MIN_READER_WIDTH = 560;
export const DOCKED_MAX_SINGLE_RATIO = 0.48;
export const DOCKED_MAX_SPLIT_RATIO = 0.58;
export const DOCKED_SPLITTER_RESERVE = 8;

const env = globalThis as any;

function visible(el: Element, view: Window | null, skipSpacers = false): boolean {
  if ((el as HTMLElement).hidden || el.getAttribute?.("hidden") === "true") return false;
  const style = view?.getComputedStyle?.(el);
  if (style?.display === "none" || style?.visibility === "hidden") return false;
  if (skipSpacers && (el.matches?.("spacer, .spacer, .flex-spacer, .toolbar-spacer, [data-spacer]") ||
      (Number(style?.flexGrow) > 0 && el.matches?.("div:empty, span:empty")))) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height !== 0;
}

function toolbarWidth(doc: Document, win: Window): number | null {
  const toolbar = doc.querySelector(".toolbar, #toolbarContainer, #toolbarViewer");
  if (!toolbar) return null;
  const view = doc.defaultView || win;
  const children = (el: Element) => Array.from(el.children || []).filter(child => visible(child, view, true));
  const spacing = (el: Element, count: number) => {
    const css = view?.getComputedStyle?.(el);
    const column = parseFloat(css?.columnGap);
    const gap = Number.isFinite(column) ? column : parseFloat(css?.gap);
    return (parseFloat(css?.paddingLeft) || 0) + (parseFloat(css?.paddingRight) || 0) +
      Math.max(0, count - 1) * (Number.isFinite(gap) ? gap : 2);
  };
  const width = (el: Element) => Math.ceil(el.getBoundingClientRect().width || 0);
  const groups = children(toolbar);
  let sum = 0;
  let grouped = false;
  for (const group of groups) {
    const isGroup = group.matches?.(".start, .middle, .end") ||
      (group.children?.length && !group.matches?.("button, input, select, a, [role=button]"));
    if (!isGroup) {
      sum += width(group);
      continue;
    }
    grouped = true;
    const items = children(group);
    if (items.length) {
      sum += items.reduce((total, item) => total + width(item), 0) + spacing(group, items.length);
    } else {
      sum += Math.max(group.scrollWidth || 0, width(group));
    }
  }
  if (sum > 0) sum += spacing(toolbar, grouped ? 1 : groups.length) + 24;
  if (toolbar.scrollWidth > toolbar.clientWidth && toolbar.scrollWidth > 0) {
    sum = Math.max(sum, Math.ceil(toolbar.scrollWidth) + 12);
  }
  return sum > 0 ? Math.min(1200, Math.max(360, Math.ceil(sum))) : null;
}

export function measureReaderToolbarMinWidth(win: any, anchorEl?: Element | null): number | null {
  const fromReader = (reader: any) => {
    try {
      const doc = reader?._iframeWindow?.document;
      return doc && !doc.hidden ? toolbarWidth(doc, win) : null;
    } catch { return null; }
  };
  try {
    const id = env.Zotero?.Tabs?.selectedID;
    const api = env.Zotero?.Reader;
    let selected;
    try { selected = api?.getByTabID?.(id); } catch { /* Reader tab is switching. */ }
    const direct = fromReader(selected) ?? fromReader(win?.reader);
    if (direct != null) return direct;
    for (const reader of api?._readers || []) {
      if (reader?.hidden || reader?._iframe?.hidden || (id != null && (reader?.tabID ?? reader?._tabID) !== id)) continue;
      const result = fromReader(reader);
      if (result != null) return result;
    }
  } catch { /* Fall back to the visible deck frame. */ }
  try {
    const deck = anchorEl || win?.document?.getElementById?.("tabs-deck");
    for (const frame of Array.from<Element>(deck?.querySelectorAll?.("browser, iframe") || [])) {
      try {
        if (!visible(frame, win)) continue;
        const doc = (frame as HTMLIFrameElement).contentDocument;
        const result = doc && toolbarWidth(doc, win);
        if (result != null) return result;
      } catch { /* A frame may be inaccessible or unloading. */ }
    }
  } catch { /* Detached deck. */ }
  return null;
}

export function computeDockedMaxWidth(params: {
  containerWidth: number;
  viewportWidth?: number;
  otherSiblingsWidth: number;
  expanded: boolean;
  minReaderWidth?: number;
}): number {
  const { containerWidth, viewportWidth, otherSiblingsWidth, minReaderWidth } = params;
  const available = containerWidth > 0 && viewportWidth && viewportWidth > 0
    ? Math.min(containerWidth, viewportWidth)
    : containerWidth > 0 ? containerWidth : (viewportWidth || 1280);
  const requestedMinReader = typeof minReaderWidth === "number" && Number.isFinite(minReaderWidth) && minReaderWidth > 0
    ? Math.ceil(minReaderWidth) : DOCKED_MIN_READER_WIDTH;
  const layoutBudget = Math.floor(available - Math.max(0, otherSiblingsWidth)
    - requestedMinReader - DOCKED_SPLITTER_RESERVE);
  return Math.max(DOCKED_MIN_WIDTH, layoutBudget);
}

export function measureOtherSiblingsWidth(
  parent: Element | null,
  exclude: ReadonlyArray<Element | null | undefined>,
  win?: Window | null
): number {
  if (!parent) return 0;
  let total = 0;
  for (const el of Array.from(parent.children)) {
    if (exclude.includes(el) || (el as HTMLElement).hidden ||
        el.getAttribute?.("hidden") === "true" || el.getAttribute?.("collapsed") === "true") continue;
    const style = win?.getComputedStyle?.(el);
    if (style?.display === "none" || style?.position === "fixed" || style?.position === "absolute") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    total += Math.ceil(rect.width);
  }
  return total;
}

export interface DockedResizeOptions {
  paneEl: HTMLElement;
  splitterEl: HTMLElement;
  anchorEl: HTMLElement;
  getMinReaderWidth?: () => number | null;
  getState: () => {
    visible: boolean;
    collapsed: boolean;
    floating: boolean;
    width: number;
    expanded: boolean;
  };
  onUpdateWidth: (width: number, commit: boolean) => void;
}

export interface DockedResizeHandle {
  getMaxWidth(): number;
  clampWidth(width: number): number;
  syncLayout(): { width: number; maxWidth: number };
  destroy(): void;
}

type State = ReturnType<DockedResizeOptions["getState"]>;
const isDocked = (s: State) => s.visible && !s.collapsed && !s.floating;
const defaultWidth = (s: State) => s.expanded ? 640 : PANE_DEFAULT_WIDTH;
const clamp = (width: number, max: number) => Math.max(DOCKED_MIN_WIDTH, Math.min(max, Math.round(width)));

export function attachDockedResizeController(win: any, opts: DockedResizeOptions): DockedResizeHandle {
  const { paneEl, splitterEl, anchorEl } = opts;
  const doc: Document = win.document;
  const cleanup = new CleanupManager();
  const shield = createHtml(doc, "div");
  shield.id = "zsn-splitter-shield";
  shield.hidden = true;
  shield.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:transparent;pointer-events:auto;";
  (doc.body || doc.documentElement).appendChild(shield);
  cleanup.addDom(shield);

  function getMaxWidth() {
    const parent = anchorEl.parentElement;
    return computeDockedMaxWidth({
      containerWidth: parent?.getBoundingClientRect?.().width || win.innerWidth || 0,
      viewportWidth: win.innerWidth,
      otherSiblingsWidth: measureOtherSiblingsWidth(parent, [paneEl, splitterEl, anchorEl], win),
      expanded: opts.getState().expanded,
      minReaderWidth: opts.getMinReaderWidth?.() ?? measureReaderToolbarMinWidth(win, anchorEl) ?? undefined,
    });
  }

  function clampWidth(width: number) {
    return clamp(width || defaultWidth(opts.getState()), getMaxWidth());
  }

  function applyDockedStyles(width: number, maxWidth: number) {
    paneEl.style.width = paneEl.style.flexBasis = width + "px";
    paneEl.style.maxWidth = maxWidth + "px";
  }

  function syncLayout() {
    refreshTargets();
    const s = opts.getState();
    const maxWidth = getMaxWidth();
    if (s.floating) {
      paneEl.style.maxWidth = "";
      return { width: s.width, maxWidth };
    }
    const width = clamp(s.width || defaultWidth(s), maxWidth);
    if (isDocked(s)) applyDockedStyles(width, maxWidth);
    return { width, maxWidth };
  }

  let destroyed = false;
  let drag: { startX: number; startWidth: number; pendingX: number; current: number } | null = null;
  let frame: number | null = null;

  // Drag updates and passive layout checks never need to run in the same frame.
  function cancelFrame() {
    if (frame !== null) win.cancelAnimationFrame?.(frame);
    frame = null;
  }

  function schedule(fn: () => void) {
    if (destroyed || frame !== null) return;
    if (!win.requestAnimationFrame) return fn();
    frame = win.requestAnimationFrame(() => {
      frame = null;
      if (!destroyed) fn();
    });
  }

  function update(value: number, commit: boolean) {
    const max = getMaxWidth();
    const width = clamp(value, max);
    if (drag) drag.current = width;
    applyDockedStyles(width, max);
    opts.onUpdateWidth(width, commit);
  }

  cleanup.addListener(splitterEl, "mousedown", event => {
    const e = event as MouseEvent;
    const s = opts.getState();
    if (drag || e.button !== 0 || !isDocked(s)) return;
    e.preventDefault();
    e.stopPropagation();
    cancelFrame();
    const startWidth = Math.round(paneEl.getBoundingClientRect?.().width) || s.width;
    drag = { startX: e.clientX, pendingX: e.clientX, startWidth, current: startWidth };
    shield.hidden = false;
    shield.style.cursor = "ew-resize";
    splitterEl.setAttribute("state", "dragging");
  });

  function move(event: Event) {
    if (!drag || !isDocked(opts.getState())) return;
    const x = (event as MouseEvent).clientX;
    // The same move can reach both window capture and the shield.
    if (drag.pendingX === x) return;
    drag.pendingX = x;
    schedule(() => {
      if (drag && isDocked(opts.getState())) update(drag.startWidth + (drag.pendingX - drag.startX), false);
    });
  }

  function resetDrag() {
    cancelFrame();
    drag = null;
    shield.hidden = true;
    shield.style.cursor = "";
    splitterEl.removeAttribute("state");
  }

  function finish(x?: number) {
    if (!drag) return;
    const value = typeof x === "number" ? drag.startWidth + (x - drag.startX) : drag.current;
    resetDrag();
    if (isDocked(opts.getState())) update(value, true);
  }

  cleanup.addListener(win, "mousemove", move, true);
  cleanup.addListener(shield, "mousemove", move);
  cleanup.addListener(win, "mouseup", e => finish((e as MouseEvent).clientX), true);
  cleanup.addListener(win, "blur", () => finish());
  cleanup.addListener(win, "keydown", e => {
    if (!drag || (e as KeyboardEvent).key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish();
  }, true);
  cleanup.addListener(splitterEl, "dblclick", e => {
    const s = opts.getState();
    if (!isDocked(s)) return;
    e.preventDefault();
    e.stopPropagation();
    update(defaultWidth(s), true);
  });

  function reclamp() {
    const s = opts.getState();
    if (drag || !isDocked(s)) return;
    const { width } = syncLayout();
    if (width !== s.width) opts.onUpdateWidth(width, false);
  }

  function layoutChanged() {
    if (destroyed) return;
    refreshTargets();
    if (!drag && isDocked(opts.getState())) schedule(reclamp);
  }

  let resize: ResizeObserver | undefined;
  let mutation: MutationObserver | undefined;
  let parent: Element | null = null;
  let context: Element | null = null;

  function refreshTargets() {
    if (destroyed) return;
    const nextParent = anchorEl.parentElement;
    const nextContext = doc.getElementById("zotero-context-pane");
    if (parent === nextParent && context === nextContext) return;
    parent = nextParent;
    context = nextContext;
    resize?.disconnect();
    mutation?.disconnect();
    for (const target of [parent, context]) {
      if (!target) continue;
      // Gecko may deny access to an individual target across compartments.
      try { resize?.observe(target); } catch {}
      try {
        mutation?.observe(target, target === parent ? { childList: true } : {
          attributes: true, attributeFilter: ["hidden", "collapsed", "style"],
        });
      } catch {}
    }
  }

  try {
    const Observer = win.ResizeObserver || globalThis.ResizeObserver;
    if (Observer) resize = new Observer(layoutChanged);
  } catch {}
  try {
    const Observer = win.MutationObserver || globalThis.MutationObserver;
    if (Observer) mutation = new Observer(layoutChanged);
  } catch {}
  if (resize) cleanup.addObserver(resize);
  if (mutation) cleanup.addObserver(mutation);
  cleanup.addListener(win, "resize", layoutChanged);
  refreshTargets();

  return {
    getMaxWidth, clampWidth, syncLayout,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      resetDrag();
      cleanup.runAll();
    },
  };
}
