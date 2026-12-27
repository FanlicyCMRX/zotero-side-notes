import { CleanupManager } from "../lifecycle/cleanupManager";

function isProtectedTabRail(node: ChildNode): boolean {
  if ((node as Element).nodeType !== 1) return false;
  const el = node as Element;
  if (el.id === "tab-bar-container" || el.classList?.contains?.("v-tab-container")) return true;
  return Boolean(el.querySelector?.("#tab-bar-container, .v-tab-container"));
}

function hasLiveEditor(paneEl: Element): boolean {
  if (typeof paneEl.querySelector !== "function") return true;
  return Boolean(paneEl.querySelector("note-editor"));
}

export function repairDockOrder(anchorEl: Element, paneEl: Element, splitterEl: Element, onPaneMoved?: () => void): number {
  const parent = anchorEl.parentElement;
  if (!parent) return 0;

  // If Ethereal Style or Zotero wrapped #tabs-deck into a new container, follow #tabs-deck
  // only when safe (re-parenting our own pane rather than leaving it stranded in an outer vbox).
  if (paneEl.parentElement !== parent) {
    if (!hasLiveEditor(paneEl)) {
      anchorEl.before(paneEl);
      paneEl.after(splitterEl);
      onPaneMoved?.();
      return 1;
    }
    return 0;
  }
  if (splitterEl.parentElement !== parent) return 0;

  // Collect any siblings sitting between paneEl and anchorEl.
  const interlopers: ChildNode[] = [];
  let node = paneEl.nextSibling;
  while (node && node !== anchorEl) {
    if (node !== splitterEl) interlopers.push(node);
    node = node.nextSibling;
  }
  if (!node) return 0; // The anchor precedes the pane.

  if (interlopers.length) {
    // NEVER detach/reconnect Ethereal Style's .v-tab-container or Zotero's #tab-bar-container:
    // moving a live tab bar triggers XUL/custom-element disconnectedCallback and can break
    // Style's vertical sidebar. Move our own pane+splitter instead (also whenever no live
    // <note-editor> is mounted yet, e.g. startup or plugin installation).
    if (interlopers.some(isProtectedTabRail) || !hasLiveEditor(paneEl)) {
      anchorEl.before(paneEl);
      paneEl.after(splitterEl);
      onPaneMoved?.();
      return interlopers.length;
    }
    // Moving the pane while a live <note-editor> is mounted would reload its iframe;
    // move only ordinary non-tabbar interlopers.
    for (const sibling of interlopers) paneEl.before(sibling);
  }
  if (paneEl.nextElementSibling !== splitterEl) {
    paneEl.after(splitterEl);
    return interlopers.length + 1;
  }
  return interlopers.length;
}

export function deferUntilFrame(win: any, callback: () => void): () => void {
  if (typeof win.requestAnimationFrame === "function") {
    const id = win.requestAnimationFrame(callback);
    return () => win.cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 0);
  return () => clearTimeout(id);
}

export function attachDockOrderGuard(win: any, anchorEl: Element, paneEl: Element, splitterEl: Element, onPaneMoved?: () => void) {
  const cleanup = new CleanupManager();
  let repairing = false;
  let destroyed = false;
  let observer: MutationObserver | null = null;
  let observedParent: Element | null = null;

  function observeCurrentParent() {
    if (!observer || destroyed) return;
    const parent = anchorEl.parentElement;
    if (!parent || parent === observedParent) return;
    if (observedParent) observer.disconnect();
    observedParent = parent;
    observer.observe(parent, { childList: true });
  }

  function repair(): number {
    if (destroyed || repairing) return 0;
    let paneMoved = false;
    repairing = true;
    try {
      const moved = repairDockOrder(anchorEl, paneEl, splitterEl, () => { paneMoved = true; });
      observeCurrentParent();
      return moved;
    } finally {
      repairing = false;
      if (paneMoved) onPaneMoved?.();
    }
  }
  function destroy() {
    destroyed = true;
    observedParent = null;
    cleanup.runAll();
  }
  repair();
  if (anchorEl.parentElement) {
    observer = new win.MutationObserver(repair);
    cleanup.addObserver(observer!);
    try {
      observeCurrentParent();
      cleanup.add(deferUntilFrame(win, repair));
    } catch (error) {
      destroy();
      throw error;
    }
  }
  return { repair, destroy };
}
