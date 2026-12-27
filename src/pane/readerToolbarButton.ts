/**
 * Companion Note Pane Toggle Button Controller.
 *
 * Primary placement (main window with Ethereal Style vertical rail):
 *   Mounts cleanly onto the far-left vertical sidebar (`.v-tab-container`) right above
 *   the Library folder icon (`.v-library-tab`), matching its exact tile geometry & hover-expand label.
 *
 * Automatic fallback (standalone reader window or when `.v-tab-container` is absent):
 *   Uses the native reader sidebar toggle as anchor and adds a collapsed edge handle.
 *
 * 100% lossless cleanup on disable/uninstall.
 */

import { PLUGIN_ID } from "../types";
import { createBrandLogoSvg } from "../ui/logo";
import { createHtml, createSvgIcon } from "../utils";
import { CleanupManager } from "../lifecycle/cleanupManager";

const READER_BTN_ATTR = "data-zsn-toolbar-btn";
const VTAB_SLOT_ID = "zsn-vtab-toggle-slot";

export interface ReaderToolbarController {
  sync: (visible: boolean, expanded: boolean) => void;
  destroy: () => void;
}

function readerBelongsToWindow(reader: any, win: any): boolean {
  if (!reader || !win) return false;
  try {
    if (reader._window === win || win.reader === reader) return true;
    const iframeTop = reader._iframeWindow?.top;
    if (iframeTop === win) return true;
    if (reader.tabID && win.document?.getElementById?.(reader.tabID)) return true;
  } catch {
    // Ignore cross-window access issues on closing windows
  }
  return false;
}

export function attachReaderToolbarButton(
  win: any,
  onToggle: () => void,
  initialExpanded: boolean
): ReaderToolbarController {
  const z = (globalThis as any).Zotero;
  const mainDoc: Document = win.document;
  let visible = false;
  let expanded = initialExpanded;
  let destroyed = false;

  const readerButtons = new Set<HTMLButtonElement>();
  let vtabSlot: HTMLElement | null = null;
  let vtabBtn: HTMLButtonElement | null = null;
  let vtabIconHost: HTMLElement | null = null;
  let vtabStatusEl: HTMLElement | null = null;
  let lastVtabActive: boolean | null = null;
  const cleanup = new CleanupManager();
  let observer: MutationObserver | undefined;
  let railResizeObserver: ResizeObserver | undefined;
  let observedRail: HTMLElement | null = null;
  let hasVerticalSidebar = false;

  const tooltipText = () =>
    expanded ? "收起左侧伴读笔记栏 (Alt+Shift+N)" : "展开左侧伴读笔记栏 (Alt+Shift+N)";

  const isHidden = (el: HTMLElement) => {
    const style = win.getComputedStyle?.(el);
    return el.hidden || style?.display === "none" || style?.visibility === "hidden";
  };

  const findVerticalSidebar = (rail: HTMLElement | null): HTMLElement | null => {
    if (!rail?.isConnected || isHidden(rail)) return null;
    const bar = rail.closest?.<HTMLElement>("#tab-bar-container");
    if (bar && isHidden(bar)) return null;
    if (typeof rail.getBoundingClientRect === "function") {
      const rect = rail.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return null;
    }
    return rail;
  };

  const createEdgeHandle = () => {
    const root = mainDoc.body || mainDoc.documentElement;
    if (!root) return null;
    const handle = createHtml(mainDoc, "button", "zsn-edge-handle");
    handle.type = "button";
    handle.id = "zsn-edge-handle";
    handle.hidden = true;
    handle.setAttribute("data-zsn-edge-handle", "true");
    handle.setAttribute("aria-label", "展开左侧伴读笔记栏");
    handle.title = "展开左侧伴读笔记栏 (Alt+Shift+N)";
    const icon = createHtml(mainDoc, "span", "zsn-edge-handle-icon");
    icon.appendChild(createBrandLogoSvg(mainDoc, { size: 15, active: false }));
    const chevron = createHtml(mainDoc, "span", "zsn-edge-handle-chevron");
    chevron.appendChild(createSvgIcon(mainDoc, ["m9 18 6-6-6-6"], 11, "2.2"));
    handle.append(icon, chevron);
    const consume = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    cleanup.addListener(handle, "mousedown", consume);
    cleanup.addListener(handle, "click", (e) => {
      consume(e);
      onToggle();
    });
    root.appendChild(handle);
    cleanup.addDom(handle);
    return handle;
  };

  const edgeHandle = createEdgeHandle();
  const syncEdgeHandle = () => {
    if (!edgeHandle) return;
    const show = !destroyed && visible && !expanded && !hasVerticalSidebar;
    edgeHandle.hidden = !show;
    if (!show) return;
    const rect = mainDoc.getElementById?.("tabs-deck")?.getBoundingClientRect?.()
      ?? mainDoc.getElementById?.("zotero-reader")?.getBoundingClientRect?.();
    const offset = Math.max(56, Math.min(96, (rect?.height ?? 0) * 0.14));
    edgeHandle.style.left = Math.max(0, Math.round(rect?.left ?? 0)) + "px";
    edgeHandle.style.top = Math.max(52, Math.round((rect?.top ?? 0) + offset)) + "px";
  };
  if (edgeHandle && win.addEventListener) cleanup.addListener(win, "resize", syncEdgeHandle);

  const clearReaderButtons = () => {
    for (const btn of readerButtons) {
      try {
        const parent = btn.parentElement;
        btn.remove();
        if (parent && parent.classList.contains("zsn-toolbar-section") && !parent.children.length) {
          parent.remove();
        }
      } catch {
        // Ignore unloaded iframe docs
      }
    }
    readerButtons.clear();
  };

  const clearVtabSlot = () => {
    vtabSlot?.remove();
    vtabSlot = vtabBtn = vtabIconHost = vtabStatusEl = null;
    lastVtabActive = null;
  };

  const updateVtabVisual = () => {
    if (!vtabSlot || !vtabBtn || !vtabIconHost) return;
    const active = visible && expanded;
    vtabSlot.hidden = !visible;
    vtabBtn.classList.toggle("zsn-active", active);
    vtabBtn.setAttribute("aria-pressed", String(active));
    vtabBtn.title = tooltipText();
    if (vtabStatusEl) vtabStatusEl.textContent = active ? "已展开" : "已收起";
    if (lastVtabActive !== active) {
      lastVtabActive = active;
      vtabIconHost.replaceChildren(createBrandLogoSvg(mainDoc, { size: 20, active }));
    }
  };

  const syncVtabExpansion = (rail: HTMLElement | null) => {
    if (!vtabSlot || !rail) return;
    const width = typeof rail.getBoundingClientRect === "function" ? rail.getBoundingClientRect().width : 0;
    const isExpanded = width >= 96 || Boolean(
      rail.classList?.contains?.("expanded") || rail.classList?.contains?.("hover-expanded")
    );
    vtabSlot.classList.toggle("zsn-vtab-expanded", isExpanded);
  };

  const bindRailResizeObserver = (rail: HTMLElement | null) => {
    if (observedRail === rail) return;
    railResizeObserver?.disconnect();
    observedRail = null;
    if (!rail || destroyed) return;
    const Observer = win.ResizeObserver || (globalThis as any).ResizeObserver;
    if (typeof Observer === "function") {
      if (!railResizeObserver) {
        railResizeObserver = new Observer(() => {
          if (!destroyed && observedRail) syncVtabExpansion(observedRail);
        });
      }
      try {
        railResizeObserver!.observe(rail);
        observedRail = rail;
      } catch {
        // Ignore cross-compartment errors.
      }
    }
  };

  const positionVtabSlot = (rail: HTMLElement, slot: HTMLElement) => {
    let anchor = rail.querySelector<HTMLElement>(".v-library-tab")
      ?? rail.querySelector<HTMLElement>('[data-id="zotero-pane"]')
      ?? rail.querySelector<HTMLElement>("#zotero-pane-tab");
    while (anchor && anchor.parentElement !== rail) anchor = anchor.parentElement;

    let order = "";
    if (anchor && anchor !== slot) {
      if (slot.parentElement !== rail || slot.nextElementSibling !== anchor) {
        anchor.before(slot);
      }
      const libOrder = win.getComputedStyle?.(anchor)?.order;
      if (libOrder && libOrder !== "0" && /^-?\d+$/.test(libOrder)) order = libOrder;
    } else {
      // Keep the top chevron first while the library tab is loading.
      const firstOther = Array.from(rail.children).find(child => child !== slot);
      if (firstOther) {
        if (firstOther.nextElementSibling !== slot) firstOther.after(slot);
      } else if (slot.parentElement !== rail) {
        rail.appendChild(slot);
      }
    }
    if ((slot.style.order || "") !== order) slot.style.order = order;
  };

  const ensureVtabButton = (): boolean => {
    const candidate = mainDoc.querySelector<HTMLElement>(".v-tab-container");
    observer?.disconnect();
    try {
      const rail = findVerticalSidebar(candidate);
      hasVerticalSidebar = !!rail;
      syncEdgeHandle();
      bindRailResizeObserver(rail);
      if (!rail) {
        clearVtabSlot();
        return false;
      }

      if (vtabSlot && vtabSlot.isConnected && rail.contains(vtabSlot)) {
        positionVtabSlot(rail, vtabSlot);
        syncVtabExpansion(rail);
        return true;
      }

      clearVtabSlot();
      // While the companion pane is hidden (e.g. startup or Add-ons Manager tab), wait until
      // Ethereal Style finishes populating .v-tab-container before inserting our hidden slot.
      if (!visible && !rail.children.length) {
        return true;
      }

      const slot = createHtml(mainDoc, "div", "zsn-vtab-slot");
      slot.id = VTAB_SLOT_ID;

      const btn = createHtml(mainDoc, "button", "zsn-vtab-btn");
      btn.type = "button";
      btn.setAttribute("aria-label", "伴读笔记栏");

      const iconHost = createHtml(mainDoc, "span", "zsn-vtab-icon");
      const label = createHtml(mainDoc, "span", "zsn-vtab-label");
      label.textContent = "伴读笔记";
      const statusEl = createHtml(mainDoc, "span", "zsn-vtab-status");

      btn.append(iconHost, label, statusEl);
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      });
      slot.appendChild(btn);

      positionVtabSlot(rail, slot);

      vtabSlot = slot;
      vtabBtn = btn;
      vtabIconHost = iconHost;
      vtabStatusEl = statusEl;
      syncVtabExpansion(rail);
      updateVtabVisual();
      // Avoid showing duplicate toggle inside the reader top toolbar when mounted on the left rail
      clearReaderButtons();
      return true;
    } finally {
      if (observer && !destroyed) {
        // Rebind AFTER our own DOM updates so inserting our slot never self-triggers a mutation loop.
        const options = { attributes: true, attributeFilter: ["hidden", "style", "class"] };
        const containers = new Set(
          [
            mainDoc.getElementById?.("browser"),
            mainDoc.querySelector("#zotero-pane-stack > hbox"),
            mainDoc.getElementById?.("tab-bar-container"),
            candidate?.parentElement,
            candidate,
          ].filter(Boolean)
        );
        for (const target of containers) {
          observer.observe(target as Node, { ...options, childList: true });
        }
      }
    }
  };

  const updateReaderButtonVisual = (btn: HTMLButtonElement) => {
    const active = visible && expanded;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.title = tooltipText();
    const doc = btn.ownerDocument;
    if (doc && btn.dataset.zsnActive !== String(active)) {
      btn.dataset.zsnActive = String(active);
      btn.replaceChildren(createBrandLogoSvg(doc, { size: 18, active }));
    }
  };

  const createReaderButton = (doc: Document): HTMLButtonElement => {
    const btn = createHtml(doc, "button", "toolbar-button zsn-reader-toggle-btn");
    btn.type = "button";
    btn.setAttribute(READER_BTN_ATTR, "true");
    btn.style.width = "28px";
    btn.style.height = "28px";
    btn.style.padding = "0";
    btn.style.display = "inline-flex";
    btn.style.alignItems = "center";
    btn.style.justifyContent = "center";
    btn.style.borderRadius = "5px";
    btn.style.cursor = "pointer";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onToggle();
    });
    updateReaderButtonVisual(btn);
    readerButtons.add(btn);
    return btn;
  };

  const mountInReaderDocument = (
    doc: Document | null | undefined,
    appendOfficial?: (...nodes: Node[]) => void
  ) => {
    if (destroyed || !doc) return;
    const existing = doc.querySelector<HTMLButtonElement>(`[${READER_BTN_ATTR}="true"]`);
    if (existing) {
      readerButtons.add(existing);
      updateReaderButtonVisual(existing);
      return;
    }

    const startGroup = doc.querySelector(".toolbar .start");
    if (startGroup) {
      const anchor = startGroup.querySelector(".sidebar-toggle")
        ?? startGroup.querySelector('button[data-l10n-id*="sidebar" i]')
        ?? startGroup.querySelector("button");
      const btn = createReaderButton(doc);
      if (anchor) anchor.after(btn);
      else startGroup.prepend(btn);
      return;
    }

    if (typeof appendOfficial === "function") {
      appendOfficial(createReaderButton(doc));
      return;
    }

    const customSections = doc.querySelector(".toolbar .custom-sections");
    if (customSections) {
      const section = createHtml(doc, "div", "section zsn-toolbar-section");
      section.appendChild(createReaderButton(doc));
      customSections.appendChild(section);
    }
  };

  const scanOpenReaders = () => {
    if (destroyed) return;
    try {
      const readers: any[] = z?.Reader?._readers ?? [];
      for (const reader of readers) {
        if (!readerBelongsToWindow(reader, win)) continue;
        mountInReaderDocument(reader._iframeWindow?.document);
      }
    } catch {
      // Ignore transient reader startup errors
    }
  };

  const renderToolbarHandler = (event: any) => {
    if (destroyed) return;
    if (!readerBelongsToWindow(event?.reader, win)) return;
    if (ensureVtabButton()) return;
    const doc: Document | undefined = event?.reader?._iframeWindow?.document ?? event?.doc;
    mountInReaderDocument(doc, event?.append);
  };

  try {
    z?.Reader?.registerEventListener?.("renderToolbar", renderToolbarHandler, PLUGIN_ID);
  } catch {
    // Ignore if reader API unavailable
  }

  let refreshing = false;
  const refreshPlacement = () => {
    if (destroyed || refreshing) return;
    refreshing = true;
    try {
      if (ensureVtabButton()) updateVtabVisual();
      else scanOpenReaders();
    } finally {
      refreshing = false;
    }
  };

  if (typeof win.MutationObserver === "function") {
    observer = new win.MutationObserver(refreshPlacement);
    cleanup.addObserver(observer!);
  }

  refreshPlacement();

  return {
    sync(nextVisible: boolean, nextExpanded: boolean) {
      visible = nextVisible;
      expanded = nextExpanded;
      refreshPlacement();
      if (!hasVerticalSidebar) {
        for (const btn of readerButtons) {
          if (btn.isConnected) updateReaderButtonVisual(btn);
          else readerButtons.delete(btn);
        }
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      bindRailResizeObserver(null);
      cleanup.runAll();
      clearVtabSlot();
      try {
        z?.Reader?.unregisterEventListener?.("renderToolbar", renderToolbarHandler);
      } catch {
        // Ignore teardown error
      }
      clearReaderButtons();
    },
  };
}
