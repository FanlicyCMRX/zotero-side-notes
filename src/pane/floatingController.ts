import { CleanupManager } from "../lifecycle/cleanupManager";
import type { FloatRect } from "../types";
import { createHtml } from "../utils";

export const FLOAT_MIN_WIDTH = 300;
export const FLOAT_MIN_HEIGHT = 280;
export const DOCK_SNAP_THRESHOLD_X = 72;
type Viewport = { width: number; height: number; safeTop?: number };

const EDGE_CURSOR: Record<string, string> = {
  "": "grabbing",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
};

function bound(value: number, min: number, max: number) {
  return Math.round(Math.max(min, Math.min(value, max)));
}

export function clampFloatRect(rect: FloatRect, viewport: Viewport): FloatRect {
  const minTop = Math.max(8, Math.round(viewport.safeTop ?? 8));
  const width = bound(rect.width, FLOAT_MIN_WIDTH, Math.floor(viewport.width * 0.88));
  const height = bound(rect.height, FLOAT_MIN_HEIGHT,
    Math.min(Math.floor(viewport.height * 0.90), viewport.height - minTop - 8));
  return {
    x: bound(rect.x, 8, viewport.width - width - 8),
    y: bound(rect.y, minTop, viewport.height - height - 8),
    width, height,
  };
}

export function resizeFloatRect(start: FloatRect, edge: string, dx: number, dy: number,
                                viewport: Viewport): FloatRect {
  const r = clampFloatRect(start, viewport);
  const minTop = Math.max(8, Math.round(viewport.safeTop ?? 8));
  const right = r.x + r.width, bottom = r.y + r.height;
  const west = edge.includes("w"), north = edge.includes("n");
  if (west) r.width = Math.min(right - 8, r.width - dx);
  if (north) r.height = Math.min(bottom - minTop, r.height - dy);
  if (edge.includes("e")) r.width = Math.min(viewport.width - r.x - 8, r.width + dx);
  if (edge.includes("s")) r.height = Math.min(viewport.height - r.y - 8, r.height + dy);
  const next = clampFloatRect(r, viewport);
  if (west) next.x = right - next.width;
  if (north) next.y = bottom - next.height;
  return next;
}

// Keep the pane position for caller compatibility. Only the pointer enters the snap zone.
export function shouldSnapToDock(clientX: number, _rectLeft: number, snapEnabled: boolean, dockLeft = 0) {
  const base = Math.max(0, dockLeft);
  return snapEnabled && clientX <= base + DOCK_SNAP_THRESHOLD_X;
}

export interface FloatingControllerOptions {
  paneEl: HTMLElement;
  headerEl: HTMLElement;
  getState: () => {
    visible: boolean; collapsed: boolean; floating: boolean; alwaysOnTop: boolean;
    snapToDock: boolean; rect: FloatRect; dockedWidth: number;
  };
  onSetFloating: (floating: boolean, rect?: FloatRect) => void;
  onUpdateRect: (rect: FloatRect, commit: boolean) => void;
  onAutoHide: () => void;
}

export interface FloatingControllerHandle {
  applyVisual(): void;
  destroy(): void;
}

export function attachFloatingController(win: any, opts: FloatingControllerOptions): FloatingControllerHandle {
  const doc: Document = win.document;
  const { paneEl, headerEl, getState } = opts;
  const cleanup = new CleanupManager();
  function visibleRect(id: string) {
    const el = doc.getElementById(id);
    if (!el || el.hidden || win.getComputedStyle?.(el).visibility === "hidden") return;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.width !== 0) return rect;
  }
  function viewport(): Viewport {
    const height = win.innerHeight;
    // Use #tabs-deck top (always right below Zotero's titlebar/tabbar in both horizontal and
    // vertical-tab themes); never read vertical #tab-bar-container.bottom which spans full height.
    const deckTop = visibleRect("tabs-deck")?.top;
    const titlebar = visibleRect("titlebar");
    const barBottom = titlebar && titlebar.height <= 96 ? titlebar.bottom : 0;
    const top = deckTop && deckTop > 0 ? deckTop : barBottom;
    const maxSafeTop = Math.max(8, Math.min(96, Math.floor(height * 0.25)));
    return { width: win.innerWidth, height, safeTop: bound(Math.ceil(top), 8, maxSafeTop) };
  }

  const host = doc.body || doc.documentElement;
  const preview = createHtml(doc, "div");
  preview.id = "zsn-dock-preview";
  preview.hidden = true;
  host.append(preview);
  cleanup.addDom(preview);

  // Full-viewport transparent capture shield active ONLY while dragging/resizing so
  // <note-editor> and PDF <browser>/<iframe> never swallow mousemove/mouseup events.
  const shield = createHtml(doc, "div");
  shield.id = "zsn-drag-shield";
  shield.hidden = true;
  host.append(shield);
  cleanup.addDom(shield);

  const { left, top, width, height, flexBasis, transform } = paneEl.style;
  const originalFloating = paneEl.classList.contains("zsn-floating");
  const originalDragging = paneEl.classList.contains("zsn-dragging");
  let rafId: number | null = null;
  let pendingClientX = 0;
  let pendingClientY = 0;

  function cancelRaf() {
    if (rafId !== null) {
      win.cancelAnimationFrame?.(rafId);
      rafId = null;
    }
  }

  cleanup.add(() => {
    cancelRaf();
    Object.assign(paneEl.style, { left, top, width, height, flexBasis, transform });
    paneEl.classList.toggle("zsn-floating", originalFloating);
    paneEl.classList.toggle("zsn-dragging", originalDragging);
  });

  function paint(r: FloatRect) {
    paneEl.style.transform = "";
    Object.assign(paneEl.style, {
      left: r.x + "px", top: r.y + "px", width: r.width + "px", height: r.height + "px", flexBasis: "",
    });
  }

  let drag: {
    x: number; y: number; edge: string; start: FloatRect; current: FloatRect;
    vp: Viewport; deck: { left: number; top: number; height: number } | null;
    active: boolean; docked: boolean;
  } | null = null;

  function setShield(active: boolean, edge = "") {
    shield.hidden = !active;
    shield.style.cursor = active ? (EDGE_CURSOR[edge] || "grabbing") : "";
  }

  function cancel() {
    cancelRaf();
    drag = null;
    preview.hidden = true;
    setShield(false);
    paneEl.style.transform = "";
    paneEl.classList.remove("zsn-dragging");
  }

  function applyVisual() {
    const s = getState();
    const floating = s.visible && !s.collapsed && s.floating;
    paneEl.classList.toggle("zsn-floating", floating);
    if (floating) {
      if (!drag?.active) {
        paneEl.classList.remove("zsn-dragging");
        paint(clampFloatRect(s.rect, viewport()));
      }
    } else {
      cancel();
      paneEl.style.left = paneEl.style.top = paneEl.style.height = paneEl.style.transform = "";
    }
  }

  // A drag may end without a click. Never swallow the next genuine press.
  let suppressClick = false;
  cleanup.addListener(doc, "mousedown", ev => {
    suppressClick = false;
    const s = getState();
    if (s.visible && !s.collapsed && s.floating && !s.alwaysOnTop &&
        !(ev.target as Element)?.closest?.(
          "#zsn-left-pane, #zsn-edge-handle, #zsn-math-palette, #zsn-image-studio, #zsn-image-studio-backdrop, #zsn-note-link-popover, .zsn-card-ctx-menu, .zsn-vtab-btn, [data-zsn-toolbar-btn]"
        )) opts.onAutoHide();
  }, true);
  cleanup.addListener(doc, "click", ev => {
    if (!suppressClick) return;
    suppressClick = false;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);

  function readDockTarget(vp: Viewport) {
    const el = doc.getElementById("tabs-deck");
    if (!el || el.hidden) return null;
    const deckRect = el.getBoundingClientRect();
    return deckRect
      ? { left: Math.round(deckRect.left), top: Math.round(deckRect.top), height: Math.round(deckRect.height || vp.height) }
      : null;
  }

  function begin(ev: Event, edge = "") {
    const e = ev as MouseEvent;
    const s = getState();
    if (e.button !== 0 || !s.visible || s.collapsed || (edge && !s.floating)) return;
    if (!edge && (e.target as Element)?.closest?.(".zsn-actions button, .zsn-more-menu")) return;
    // Cancel native dragging without consuming the picker's subsequent click.
    e.preventDefault();
    e.stopPropagation();
    const vp = viewport();
    const start = clampFloatRect(s.rect, vp);
    if (!s.floating) {
      const box = paneEl.getBoundingClientRect();
      start.x = e.clientX - bound(e.clientX - box.left, 0, start.width - 8);
      start.y = box.top;
    }
    // Only sample #tabs-deck while already floating; while docked, #tabs-deck is pushed right
    // by #zsn-left-pane and must be measured after detaching to floating mode.
    const deck = s.floating ? readDockTarget(vp) : null;
    drag = {
      x: e.clientX, y: e.clientY, start, current: start, vp, deck,
      edge, active: !!edge, docked: !s.floating,
    };
    if (edge) {
      paneEl.classList.add("zsn-dragging");
      setShield(true, edge);
    }
  }

  function applyMoveFrame(clientX: number, clientY: number) {
    const d = drag;
    if (!d) return;
    const dx = clientX - d.x, dy = clientY - d.y;
    if (!d.active && Math.hypot(dx, dy) <= 8) return;
    if (!d.active) {
      d.active = true;
      setShield(true, d.edge);
    }
    const r = d.current = d.edge
      ? resizeFloatRect(d.start, d.edge, dx, dy, d.vp)
      : clampFloatRect({ ...d.start, x: d.start.x + dx, y: d.start.y + dy }, d.vp);
    if (d.docked) {
      d.docked = false;
      opts.onSetFloating(true, r);
      paint(r);
      d.deck = readDockTarget(d.vp);
    } else if (d.edge) {
      paint(r);
    } else {
      // Smooth GPU-composited move during drag without full reflow on every frame
      paneEl.style.left = r.x + "px";
      paneEl.style.top = r.y + "px";
    }
    paneEl.classList.add("zsn-dragging");
    opts.onUpdateRect(r, false);
    const s = getState();
    if (!d.edge && !d.deck) d.deck = readDockTarget(d.vp);
    const dockLeft = Math.max(0, d.deck?.left ?? 0);
    const wasHidden = preview.hidden;
    preview.hidden = !!d.edge || !shouldSnapToDock(clientX, r.x, s.snapToDock, dockLeft);
    if (!preview.hidden) {
      if (wasHidden) d.deck = readDockTarget(d.vp) ?? d.deck;
      const margin = 6;
      const baseLeft = Math.max(0, d.deck?.left ?? 0);
      const baseTop = Math.max(0, d.deck?.top ?? 0);
      const baseHeight = d.deck?.height || d.vp.height;
      Object.assign(preview.style, {
        left: (baseLeft + margin) + "px",
        width: Math.max(220, s.dockedWidth - margin * 2) + "px",
        top: (baseTop + margin) + "px",
        height: Math.max(120, baseHeight - margin * 2) + "px",
      });
    }
  }

  cleanup.addListener(headerEl, "mousedown", ev => begin(ev), true);
  for (const edge of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
    const handle = createHtml(doc, "div", "zsn-float-handle");
    handle.setAttribute("data-zsn-resize", edge);
    paneEl.append(handle);
    cleanup.addDom(handle);
    cleanup.addListener(handle, "mousedown", ev => begin(ev, edge), true);
  }

  cleanup.addListener(win, "mousemove", ev => {
    const d = drag;
    if (!d) return;
    const e = ev as MouseEvent;
    pendingClientX = e.clientX;
    pendingClientY = e.clientY;
    if (d.active || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (typeof win.requestAnimationFrame === "function") {
      if (rafId !== null) return;
      rafId = win.requestAnimationFrame(() => {
        rafId = null;
        applyMoveFrame(pendingClientX, pendingClientY);
      });
    } else {
      applyMoveFrame(pendingClientX, pendingClientY);
    }
  }, true);

  cleanup.addListener(win, "mouseup", ev => {
    if (rafId !== null) {
      cancelRaf();
      applyMoveFrame(pendingClientX, pendingClientY);
    }
    const d = drag;
    const snap = !preview.hidden;
    cancel();
    if (!d?.active) return;
    ev.preventDefault();
    ev.stopPropagation();
    suppressClick = !d.edge;
    if (snap) opts.onSetFloating(false);
    else {
      const committed = clampFloatRect(d.current, viewport());
      paint(committed);
      opts.onUpdateRect(committed, true);
    }
  }, true);
  let lastWinW = win.innerWidth;
  let lastWinH = win.innerHeight;
  cleanup.addListener(win, "blur", cancel);
  cleanup.addListener(win, "resize", () => {
    // Only react to real outer window resizes; never cancel an active floating resize drag
    // if child XUL layout emits an internal resize notification.
    if (win.innerWidth === lastWinW && win.innerHeight === lastWinH) return;
    lastWinW = win.innerWidth;
    lastWinH = win.innerHeight;
    cancel();
    const s = getState();
    if (s.visible && !s.collapsed && s.floating) applyVisual();
  });
  return { applyVisual, destroy: () => cleanup.runAll() };
}
