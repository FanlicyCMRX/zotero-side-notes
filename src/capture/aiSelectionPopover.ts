import type { CapturePayload } from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { cancelTimer, createHtml, scheduleTimer } from "../utils";
import { cloneRangePreservingMath, elementOf } from "./selectionCapture";

const env = globalThis as any;

// Keep each popover in its own document's coordinate space while using chrome-safe timers
// so unprivileged resource:// iframes (like Zotero's <note-editor>) never hit XrayWrapper errors.
export function bindSelectionPopover(
  win: Window,
  doc: Document,
  root: EventTarget,
  popover: HTMLElement,
  cleanup: CleanupManager,
  delay: number,
  snapshot: (selection: Selection) => DOMRect | null,
  options?: { preferBelow?: boolean; shouldSuppressFloating?: () => boolean }
) {
  let timer: number | undefined;
  popover.hidden = true;
  cleanup.addDom(popover);
  (doc.body || doc.documentElement).appendChild(popover);

  function hide() {
    cancelTimer(win, timer);
    timer = undefined;
    popover.hidden = true;
  }
  cleanup.add(hide);

  function show() {
    timer = undefined;
    try {
      const selection = win.getSelection?.() || doc.getSelection?.();
      if (!selection?.rangeCount || selection.isCollapsed) return hide();
      const rect = snapshot(selection);
      if (!rect || (rect.width === 0 && rect.height === 0)) return hide();
      if (options?.shouldSuppressFloating?.()) {
        popover.hidden = true;
        return;
      }
      popover.hidden = false;
      const width = popover.offsetWidth || 120;
      const height = popover.offsetHeight || 34;
      const vw = win.innerWidth || doc.documentElement?.clientWidth || 800;
      const vh = win.innerHeight || doc.documentElement?.clientHeight || 600;
      const clamp = (n: number, max: number) => Math.max(6, Math.min(n, Math.max(6, max - 6)));
      const above = rect.top - height - 8;
      const below = rect.bottom + 8;
      const top = options?.preferBelow
        ? below + height <= vh - 6 || above < 6
          ? below
          : above
        : above >= 6
          ? above
          : below;
      popover.style.left = clamp((rect.left + rect.right - width) / 2, vw - width) + "px";
      popover.style.top = clamp(top, vh - height) + "px";
    } catch (error) {
      env.Zotero?.logError?.(error);
      hide();
    }
  }

  function schedule(e: Event) {
    if (popover.contains(e.target as Node) || (e as KeyboardEvent).key === "Escape") return;
    cancelTimer(win, timer);
    timer = scheduleTimer(win, show, delay);
  }

  for (const event of ["mouseup", "keyup"]) cleanup.addListener(root, event, schedule, true);
  cleanup.addListener(
    doc,
    "mousedown",
    (e) => {
      if (!popover.contains(e.target as Node)) hide();
    },
    true
  );
  cleanup.addListener(
    doc,
    "keydown",
    (e) => {
      if ((e as KeyboardEvent).key === "Escape") hide();
    },
    true
  );
  cleanup.addListener(doc, "selectionchange", () => {
    // Opening a native <select> menu can briefly collapse the ProseMirror selection.
    const sel = win.getSelection?.() || doc.getSelection?.();
    if (!popover.contains(doc.activeElement) && sel?.isCollapsed) hide();
  });
  cleanup.addListener(win, "scroll", hide, true);
  cleanup.addListener(win, "resize", hide);
  cleanup.addListener(win, "blur", hide);
  return hide;
}

export function attachAiSelectionPopover(
  win: any,
  capture: (payload: CapturePayload) => Promise<boolean>
) {
  const doc: Document = win.document;
  const pane = doc.getElementById("zotero-context-pane");
  const cleanup = new CleanupManager();
  const destroy = () => cleanup.runAll();
  if (!pane) return { destroy };

  const popover = createHtml(doc, "div", "zsn-ai-sel-popover");
  const button = createHtml(doc, "button", "zsn-ai-sel-btn");
  button.type = "button";
  button.textContent = "↙ 添加到笔记";
  popover.appendChild(button);

  let payload: CapturePayload | undefined;
  let dockedButton: HTMLButtonElement | null = null;
  let dockedToolbar: HTMLElement | null = null;
  let originalToolbarLeft: string | null = null;
  let dockSyncTimer: number | undefined;
  let syncingDock = false;
  const excluded =
    'textarea,input,[contenteditable="true"],note-editor,#zsn-left-pane,.zsn-ai-sel-popover,.sidepanel-answer-selection-toolbar,#zsn-note-context-tray';

  function findVisibleGptToolbar(): HTMLElement | null {
    const toolbar = pane?.querySelector<HTMLElement>(
      "#gpt-side-panel .sidepanel-answer-selection-toolbar"
    );
    if (!toolbar || toolbar.hidden) return null;
    const style = win.getComputedStyle?.(toolbar);
    if (style && (style.display === "none" || style.visibility === "hidden")) return null;
    if (toolbar.getClientRects && toolbar.getClientRects().length === 0) return null;
    return toolbar;
  }

  function removeDockedButton() {
    dockedButton?.remove();
    dockedButton = null;
    if (dockedToolbar && originalToolbarLeft !== null) {
      try {
        dockedToolbar.style.left = originalToolbarLeft;
      } catch {
        // Ignore detached third-party toolbar
      }
    }
    dockedToolbar = null;
    originalToolbarLeft = null;
  }
  cleanup.add(removeDockedButton);
  cleanup.add(() => cancelTimer(win, dockSyncTimer));

  function isExcludedSelection(selection: Selection): boolean {
    for (const node of [selection.anchorNode, selection.focusNode]) {
      if (!pane?.contains(node) || elementOf(node)?.closest(excluded)) return true;
    }
    return false;
  }

  function triggerCapture(hidePopover: () => void) {
    // Re-read current selection if live (applying the same exclusion rules), else use snapshot
    const liveSel = win.getSelection?.() || doc.getSelection?.();
    let activePayload = payload;
    if (liveSel?.rangeCount && !liveSel.isCollapsed && !isExcludedSelection(liveSel)) {
      const range = liveSel.getRangeAt(0);
      if (pane?.contains(range.commonAncestorContainer) && liveSel.toString().trim()) {
        const { html, text } = cloneRangePreservingMath(range, doc);
        activePayload = { source: "selection", sourceLabel: "AI 划词", rawHtml: html, rawMarkdown: text };
      }
    }
    if (!activePayload) return;
    hidePopover();
    void capture(activePayload);
  }

  function keepToolbarInBounds(toolbar: HTMLElement) {
    try {
      const panel = pane?.querySelector<HTMLElement>("#gpt-side-panel") || pane;
      const panelRect = panel?.getBoundingClientRect();
      const tbRect = toolbar.getBoundingClientRect();
      if (!panelRect || tbRect.width <= 0) return;
      const maxRight = Math.min(panelRect.right, (win.innerWidth || panelRect.right) - 44) - 6;
      const minLeft = panelRect.left + 6;
      const recordOriginal = () => {
        if (dockedToolbar === toolbar && originalToolbarLeft === null) {
          originalToolbarLeft = toolbar.style.left;
        }
      };
      if (tbRect.right > maxRight) {
        const currentLeft = Number.parseFloat(toolbar.style.left) || tbRect.left;
        const shifted = Math.max(minLeft, currentLeft - (tbRect.right - maxRight));
        recordOriginal();
        toolbar.style.left = `${Math.round(shifted)}px`;
      } else if (tbRect.left < minLeft) {
        recordOriginal();
        toolbar.style.left = `${Math.round(minLeft)}px`;
      }
    } catch {
      // Ignore layout read errors
    }
  }

  function syncDockIntoGptToolbar(): boolean {
    syncingDock = true;
    try {
      const toolbar = findVisibleGptToolbar();
      if (!toolbar) {
        removeDockedButton();
        return false;
      }
      if (dockedButton && dockedButton.parentElement === toolbar) {
        keepToolbarInBounds(toolbar);
        return true;
      }
      removeDockedButton();
      const btn = createHtml(doc, "button", "zsn-gpt-sel-dock-btn");
      btn.type = "button";
      btn.textContent = "↙ 笔记";
      btn.title = "将选中的 AI 内容写入左侧伴读笔记（保留格式与公式）";
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        triggerCapture(hide);
      });
      // Place neatly before the trailing "..." more button when present, else append
      const children = Array.from(toolbar.children);
      const moreBtn = children.length >= 2 ? children[children.length - 1] : null;
      if (
        moreBtn &&
        (moreBtn.textContent?.includes("…") ||
          moreBtn.textContent?.includes("...") ||
          moreBtn.getAttribute("aria-haspopup") === "menu")
      ) {
        toolbar.insertBefore(btn, moreBtn);
      } else {
        toolbar.appendChild(btn);
      }
      dockedButton = btn;
      dockedToolbar = toolbar;
      keepToolbarInBounds(toolbar);
      win.requestAnimationFrame?.(() => {
        if (dockedButton?.parentElement === toolbar) {
          syncingDock = true;
          try { keepToolbarInBounds(toolbar); } finally { syncingDock = false; }
        }
      });
      return true;
    } finally {
      syncingDock = false;
    }
  }

  const rawHide = bindSelectionPopover(
    win,
    doc,
    pane,
    popover,
    cleanup,
    110,
    (selection) => {
      if (isExcludedSelection(selection)) return null;
      const range = selection.getRangeAt(0);
      if (!pane.contains(range.commonAncestorContainer) || !selection.toString().trim()) return null;
      const { html, text, rect } = cloneRangePreservingMath(range, doc);
      payload = { source: "selection", sourceLabel: "AI 划词", rawHtml: html, rawMarkdown: text };
      return rect;
    },
    {
      preferBelow: true,
      shouldSuppressFloating: () => syncDockIntoGptToolbar(),
    }
  );
  const hide = () => {
    payload = undefined;
    rawHide();
  };

  // Observe Awesome GPT mounting/showing its selection toolbar; skip idle AI streaming churn
  if (typeof win.MutationObserver === "function") {
    const obs = new win.MutationObserver((mutations: MutationRecord[]) => {
      if (syncingDock) return;
      const sel = win.getSelection?.() || doc.getSelection?.();
      const hasSel = Boolean(sel && !sel.isCollapsed);
      if (!hasSel && !dockedButton) {
        const touchedToolbar = mutations.some((m) => {
          const t = m.target as Element | null;
          return (
            t?.classList?.contains?.("sidepanel-answer-selection-toolbar") ||
            Array.from(m.addedNodes).some(
              (n) => (n as Element)?.classList?.contains?.("sidepanel-answer-selection-toolbar")
            )
          );
        });
        if (!touchedToolbar) return;
      }
      cancelTimer(win, dockSyncTimer);
      dockSyncTimer = scheduleTimer(win, () => {
        if (syncDockIntoGptToolbar()) {
          popover.hidden = true;
        }
      }, 30);
    });
    obs.observe(pane, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "class"] });
    cleanup.addObserver(obs);
  }

  cleanup.addListener(button, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(button, "click", () => {
    if (popover.hidden || !payload) return;
    triggerCapture(hide);
  });

  return { destroy };
}
