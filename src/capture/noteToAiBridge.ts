import type { NoteSelectionOptions, SelectionViewportRect } from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { collectSelectedTextSegments } from "../notes/pdfLinkResolver";
import { cancelTimer, createHtml, createSvgIcon, scheduleTimer } from "../utils";
import { extractCleanTextWithMath } from "./contentConverter";
import { cloneRangePreservingMath, elementOf } from "./selectionCapture";

function formatPreviewLine(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*+]\s+|\d+\.\s+|>\s*)/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function findVisible<T extends HTMLElement>(win: any, doc: Document, ...selectors: string[]): T | undefined {
  for (const selector of selectors) {
    const el = doc.querySelector<T>(selector);
    if (
      el &&
      el.isConnected &&
      !el.hidden &&
      el.getClientRects?.().length !== 0 &&
      win.getComputedStyle?.(el).visibility !== "hidden"
    ) {
      return el;
    }
  }
  return undefined;
}

function findAiTextarea(win: any, doc: Document): HTMLTextAreaElement | undefined {
  return findVisible<HTMLTextAreaElement>(
    win,
    doc,
    "#gpt-side-panel #input-area-container textarea#question",
    "#gpt-side-panel textarea#question",
    "#gpt-side-panel textarea#input",
    "#gpt-side-panel #input-area-container textarea",
    "#gpt-side-panel #input-container textarea",
    "#gpt-side-panel textarea",
    "#zoterogpt-note-section-content #question"
  );
}

function countWordsOrChars(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "0 字";
  const cjk = (clean.match(/[\u4e00-\u9fff]/g) || []).length;
  const words = (clean.replace(/[\u4e00-\u9fff]/g, " ").match(/[A-Za-z0-9_]+/g) || []).length;
  const total = cjk + words || clean.length;
  return cjk >= words ? `${total} 字` : `${total} 词`;
}

export interface NoteContextTrayController {
  /** Automatically sync a live selection card into right Awesome GPT (hold Alt to accumulate multiple) */
  setLiveSelection: (text: string | null, options?: NoteSelectionOptions) => void;
  clear: () => void;
  destroy: () => void;
}

interface ContextItemEntry {
  id: number;
  text: string;
  /** Locked items survive deselection (added via Alt+highlight) */
  locked: boolean;
}

/**
 * Mounts an official-grade full-bleed Note Context Tray (`笔记选中文本 · N 字`) right above
 * Awesome GPT's input composer, supporting both single live highlight and Alt-key multi-snippet
 * accumulation, and automatically bundling all attached snippets into outgoing AI prompts.
 */
export function attachNoteContextTray(win: any): NoteContextTrayController {
  const doc: Document = win.document;
  const cleanup = new CleanupManager();
  let composer: HTMLTextAreaElement | null = null;
  let trayEl: HTMLElement | null = null;
  let headerEl: HTMLElement | null = null;
  let countEl: HTMLElement | null = null;
  let toggleBtnEl: HTMLButtonElement | null = null;
  let listEl: HTMLElement | null = null;
  let items: ContextItemEntry[] = [];
  let nextId = 1;
  let collapsed = false;
  let injectingSubmit = false;
  let destroyed = false;

  function removeTray() {
    composer = null;
    trayEl?.remove();
    trayEl = headerEl = countEl = toggleBtnEl = listEl = null;
  }

  function clear() {
    items = [];
    collapsed = false;
    removeTray();
  }
  cleanup.add(clear);

  function removeItemById(id: number) {
    items = items.filter((entry) => entry.id !== id);
    if (!items.length) {
      clear();
    } else {
      if (items.length === 1) collapsed = false;
      renderTray();
    }
  }

  function ensureTrayDom(host: HTMLElement, anchorEl: HTMLElement) {
    if (trayEl && trayEl.isConnected && trayEl.parentElement === host) return;
    removeTray();

    trayEl = createHtml(doc, "div");
    trayEl.id = "zsn-note-context-tray";

    headerEl = createHtml(doc, "div", "zsn-ctx-header");
    headerEl.hidden = true;

    const stackIcon = createHtml(doc, "span", "zsn-ctx-stack-icon");
    stackIcon.appendChild(
      createSvgIcon(doc, ["M12 2 2 7l10 5 10-5-10-5Z", "m2 12 10 5 10-5", "m2 17 10 5 10-5"], 15, "1.7")
    );

    countEl = createHtml(doc, "span", "zsn-ctx-count");

    toggleBtnEl = createHtml(doc, "button", "zsn-ctx-action-btn zsn-ctx-toggle-btn");
    toggleBtnEl.type = "button";
    toggleBtnEl.title = "折叠/展开笔记引用列表";
    toggleBtnEl.appendChild(createSvgIcon(doc, ["m6 9 6 6 6-6"], 14, "1.8"));
    toggleBtnEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    toggleBtnEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      collapsed = !collapsed;
      renderTray();
    });

    const clearAllBtn = createHtml(doc, "button", "zsn-ctx-action-btn");
    clearAllBtn.type = "button";
    clearAllBtn.title = "清空全部笔记引用";
    clearAllBtn.appendChild(
      createSvgIcon(
        doc,
        ["M3 6h18", "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2", "M19 6v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6", "M10 11v6", "M14 11v6"],
        14,
        "1.7"
      )
    );
    clearAllBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    clearAllBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clear();
    });

    headerEl.append(stackIcon, countEl, toggleBtnEl, clearAllBtn);

    listEl = createHtml(doc, "div", "zsn-ctx-list");
    trayEl.append(headerEl, listEl);
    host.insertBefore(trayEl, anchorEl);
  }

  function renderTray() {
    if (destroyed) return;
    if (!items.length) {
      removeTray();
      return;
    }
    const input = findAiTextarea(win, doc);
    if (!input || (composer && composer !== input)) {
      clear();
      return;
    }
    const areaContainer = input.closest<HTMLElement>("#input-area-container");
    const inputContainer = input.closest<HTMLElement>("#input-container");
    const host = areaContainer || inputContainer?.parentElement || input.parentElement;
    const anchorEl = areaContainer
      ? input.parentElement && input.parentElement.parentElement === areaContainer
        ? input.parentElement
        : input
      : inputContainer || input;
    if (!host || !anchorEl || anchorEl.parentElement !== host) return clear();

    ensureTrayDom(host, anchorEl);
    composer = input;
    if (!trayEl || !headerEl || !countEl || !toggleBtnEl || !listEl) return;

    trayEl.hidden = false;
    const multi = items.length >= 2;
    headerEl.hidden = !multi;
    if (multi) {
      countEl.textContent = `笔记 · ${items.length} 项`;
      toggleBtnEl.classList.toggle("zsn-collapsed", collapsed);
    }

    listEl.hidden = multi && collapsed;
    if (listEl.hidden) return;

    const list = listEl;
    while (list.children.length > items.length) list.children[list.children.length - 1].remove();
    items.forEach((entry, idx) => {
      const row = (list.children[idx] as HTMLElement | undefined) ?? createContextRow();
      updateContextRow(row, entry, idx);
      if (!row.parentElement) list.appendChild(row);
    });
  }

  function updateContextRow(row: HTMLElement, entry: ContextItemEntry, idx: number) {
    row.dataset.zsnItemId = String(entry.id);
    const title = row.querySelector<HTMLElement>(".zsn-ctx-title")!;
    const preview = row.querySelector<HTMLElement>(".zsn-ctx-preview")!;
    const label = items.length > 1 ? `笔记片段 ${idx + 1}` : "笔记选中文本";
    title.textContent = `${label} · ${countWordsOrChars(entry.text)}`;
    preview.textContent = formatPreviewLine(entry.text) || entry.text;
    preview.title = entry.text;
  }

  function createContextRow() {
    const row = createHtml(doc, "div", "zsn-ctx-item");
    const icon = createHtml(doc, "span", "zsn-ctx-icon");
    icon.appendChild(createSvgIcon(doc, ["M4 6h16", "M4 12h11", "M4 18h14"], 16, "2"));
    const meta = createHtml(doc, "div", "zsn-ctx-meta");
    meta.append(createHtml(doc, "div", "zsn-ctx-title"), createHtml(doc, "div", "zsn-ctx-preview"));
    const removeBtn = createHtml(doc, "button", "zsn-ctx-remove-btn");
    removeBtn.type = "button";
    removeBtn.title = "移除此条笔记引用";
    removeBtn.setAttribute("aria-label", "移除此条笔记引用");
    removeBtn.appendChild(createSvgIcon(doc, ["M18 6 6 18", "M6 6l12 12"], 14, "1.8"));
    removeBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      removeItemById(Number(row.dataset.zsnItemId));
    });
    row.append(icon, meta, removeBtn);
    return row;
  }

  function formatQuotedBlock(entries: ContextItemEntry[]): string {
    const quote = (text: string) =>
      text
        .split(/\r?\n/)
        .map((line) => "> " + line)
        .join("\n");
    if (entries.length === 1) return quote(entries[0]!.text);
    return entries.map((entry, idx) => `**笔记片段 ${idx + 1}**：\n${quote(entry.text)}`).join("\n\n");
  }

  function mergeContextIntoInput(input: HTMLTextAreaElement): boolean {
    if (!items.length || injectingSubmit || input !== composer) return false;
    if (!trayEl?.isConnected || trayEl.hidden || input !== findAiTextarea(win, doc)) {
      clear();
      return false;
    }
    const question = input.value.trim();
    const quoted = formatQuotedBlock(items);
    const combined = question
      ? `${question}\n\n（参考左侧笔记选中内容）：\n${quoted}`
      : `请结合当前论文解释我在笔记中选中的以下内容：\n\n${quoted}`;
    injectingSubmit = true;
    try {
      input.value = combined;
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
    } finally {
      injectingSubmit = false;
    }
    clear();
    return true;
  }

  const pane = doc.getElementById("zotero-context-pane");
  if (pane) {
    cleanup.addListener(
      pane,
      "keydown",
      (ev) => {
        const e = ev as KeyboardEvent;
        if (!items.length || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
        const target = e.target as HTMLElement | null;
        if (!target || target.tagName.toLowerCase() !== "textarea") return;
        if (!target.closest("#gpt-side-panel")) return;
        mergeContextIntoInput(target as HTMLTextAreaElement);
      },
      true
    );
    cleanup.addListener(
      pane,
      "click",
      (ev) => {
        if (!items.length) return;
        const target = ev.target as HTMLElement | null;
        if (
          !target?.closest?.(
            '#gpt-side-panel .send-button, #gpt-side-panel #input-area-container button[aria-label*="发送" i], #gpt-side-panel #input-area-container button[aria-label*="Send" i]'
          )
        ) {
          return;
        }
        const input = findAiTextarea(win, doc);
        if (input) mergeContextIntoInput(input);
      },
      true
    );
  }

  return {
    setLiveSelection(text: string | null, options?: NoteSelectionOptions) {
      if (destroyed) return;
      if (composer && (!trayEl?.isConnected || composer !== findAiTextarea(win, doc))) clear();
      const cleaned = text?.trim() || "";
      const append = Boolean(options?.append);

      if (!cleaned) {
        const activeInAi = Boolean(
          (doc.activeElement as HTMLElement | null)?.closest?.("#gpt-side-panel")
        );
        if (activeInAi) return;
        const remaining = items.filter((entry) => entry.locked);
        if (remaining.length !== items.length) {
          items = remaining;
          renderTray();
        }
        return;
      }

      if (append) {
        items = items.map((entry) => ({ ...entry, locked: true }));
        if (!items.some((entry) => entry.text === cleaned)) {
          items.push({ id: nextId++, text: cleaned, locked: true });
        }
        collapsed = false;
        renderTray();
        return;
      }

      const lockedItems = items.filter((entry) => entry.locked);
      if (lockedItems.length === 0) {
        items = [{ id: nextId++, text: cleaned, locked: false }];
      } else if (!lockedItems.some((entry) => entry.text === cleaned)) {
        items = [...lockedItems, { id: nextId++, text: cleaned, locked: false }];
      } else {
        items = lockedItems;
      }
      renderTray();
    },
    clear,
    destroy() {
      destroyed = true;
      cleanup.runAll();
    },
  };
}

const protectedNodes =
  "span.highlight[data-annotation], span.underline[data-annotation], [data-citation], .citation, a[href], .katex, .katex-display, math-inline, math-display, span.math, pre.math, [data-latex], img, pre, code";

// null means the host exposes no inspectable selection tree. An empty array
// means the live selection was inspected and must never be replaced wholesale.
export function linkableNoteSegments(range: Range, doc: Document) {
  const children = range.commonAncestorContainer?.childNodes;
  if (range.startContainer?.nodeType !== 3 && !Array.isArray(children) && !children?.length
      && typeof doc.createTreeWalker !== "function") return null;
  return collectSelectedTextSegments(range, doc).filter(({ node }) =>
    !node.parentElement?.closest?.("math-inline, math-display, .katex-display, [data-latex]"));
}

function suppressLink(range: Range, html: string, doc: Document, win: Window): boolean {
  for (const popup of doc.querySelectorAll?.<HTMLElement>(".popup-container .popup, .highlight-popup, .citation-popup") ?? []) {
    const rect = popup.getBoundingClientRect();
    if (popup.hidden || !rect.width || !rect.height) continue;
    const style = win.getComputedStyle?.(popup);
    if (style?.display !== "none" && style?.visibility !== "hidden" && style?.opacity !== "0") return true;
  }
  const segments = linkableNoteSegments(range, doc);
  if (segments) return segments.length === 0;
  if (elementOf(range.startContainer)?.closest(protectedNodes)
      || elementOf(range.endContainer)?.closest(protectedNodes)) return true;
  // Markup-only hosts lack Text nodes. Ignore protected fragments, not adjacent prose.
  const prose = html
    .replace(/<(pre|code|math-inline|math-display)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<a\b[^>]*\shref\s*=[^>]*>[\s\S]*?<\/a\s*>/gi, "")
    .replace(/<([\w-]+)\b[^>]*\s(?:data-(?:annotation|citation|latex)\b|class=["'][^"']*\b(?:citation|katex|math)\b)[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*>|&nbsp;|&#160;/gi, "");
  return !prose.trim();
}

/**
 * Watches text selection inside the left `<note-editor>` iframe and pushes
 * normalized text + preserved LaTeX formulas into the right AI context tray.
 */
export function attachNoteSelectionSync(
  iframeWin: Window,
  iframeDoc: Document,
  cleanup: CleanupManager,
  onSelectionChange: (selectedText: string | null, options?: NoteSelectionOptions) => void,
  getFrameRect?: () => { left: number; top: number; height?: number } | null,
  hostWin?: Window | null
): void {
  let timer: number | undefined;
  let lastNotified: string | null = null;
  let pointerDown = false;
  // A frame blur may precede mouseup in chrome. Keep tracking that drag
  // without treating unrelated host clicks as new note selections.
  let awaitingRelease = false;
  let pendingAppend = false;

  function emit(next: string | null, options?: NoteSelectionOptions) {
    if (!next && !lastNotified) return;
    lastNotified = next;
    onSelectionChange(next, options);
  }

  function syncSelection() {
    timer = undefined;
    const append = pendingAppend;
    pendingAppend = false;
    try {
      const selection = iframeWin.getSelection?.() || iframeDoc.getSelection?.();
      if (!selection?.rangeCount || selection.isCollapsed) {
        emit(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const containerEl = elementOf(range.commonAncestorContainer);
      if (
        !containerEl ||
        containerEl.closest(".editor-toolbar") ||
        !containerEl.closest(
          '.primary-editor, .ProseMirror, .cm-editor, .editor-core, [contenteditable="true"]'
        )
      ) {
        emit(null);
        return;
      }
      const { html, text, rect } = cloneRangePreservingMath(range, iframeDoc);
      const cleaned = extractCleanTextWithMath(html, text).trim();
      if (!cleaned) return emit(null);
      let viewportRect: SelectionViewportRect | null = null;
      try {
        // Cross-compartment Zotero <browser>/<iframe> sets iframeWin.frameElement to null,
        // so prefer the chrome-side frame rect callback when provided.
        const frame = getFrameRect?.() || iframeWin.frameElement?.getBoundingClientRect?.();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          const x = frame?.left ?? 0;
          const y = frame?.top ?? 0;
          const height = frame?.height ?? 0;
          const clampY = (value: number) => y + (height > 0 ? Math.min(height, Math.max(0, value)) : value);
          const top = clampY(rect.top);
          const bottom = clampY(rect.bottom);
          viewportRect = {
            left: x + rect.left, top,
            right: x + rect.right, bottom,
            width: rect.width, height: bottom - top,
          };
        }
      } catch { /* Geometry is optional for AI selection sync. */ }
      let suppressPdfLink = true;
      try {
        suppressPdfLink = suppressLink(range, html, iframeDoc, iframeWin);
      } catch { /* Keep the AI selection when popup inspection fails. */ }
      emit(cleaned, { ...(append ? { append: true } : {}), rawSelectedText: text, viewportRect, suppressPdfLink });
    } catch {
      emit(null);
    }
  }

  function trigger(ms = 35, append = false) {
    if (append) pendingAppend = true;
    cancelTimer(iframeWin, timer);
    timer = scheduleTimer(iframeWin, syncSelection, ms);
  }

  cleanup.add(() => {
    cancelTimer(iframeWin, timer);
    timer = undefined;
    pointerDown = false;
    awaitingRelease = false;
    pendingAppend = false;
    emit(null);
  });

  cleanup.addListener(
    iframeDoc,
    "mousedown",
    (ev) => {
      pointerDown = true;
      awaitingRelease = true;
      if ((ev as MouseEvent).altKey) pendingAppend = true;
    },
    true
  );
  const release = (ev: Event) => {
    pointerDown = false;
    awaitingRelease = false;
    trigger(20, Boolean((ev as MouseEvent).altKey));
  };
  for (const type of ["mouseup", "pointerup"]) {
    cleanup.addListener(iframeWin, type, release, true);
    if (hostWin && hostWin !== iframeWin && typeof hostWin.addEventListener === "function") {
      cleanup.addListener(hostWin, type, ev => {
        if (awaitingRelease) release(ev);
      }, true);
    }
  }
  cleanup.addListener(iframeDoc, "mousemove", ev => {
    if (awaitingRelease && (ev as MouseEvent).buttons === 0) {
      pointerDown = false;
      awaitingRelease = false;
      trigger(20, false);
    }
  }, true);
  cleanup.addListener(iframeWin, "blur", () => {
    pendingAppend = false;
    pointerDown = false;
  });
  cleanup.addListener(
    iframeDoc,
    "keyup",
    (ev) => {
      const { key, altKey } = ev as KeyboardEvent;
      if (["Escape", "Control", "Alt", "Meta", "Shift", "Tab"].includes(key)) return;
      trigger(40, Boolean(altKey));
    },
    true
  );
  cleanup.addListener(
    iframeDoc,
    "selectionchange",
    () => {
      if (pointerDown) return;
      trigger(35, false);
    },
    true
  );
}
