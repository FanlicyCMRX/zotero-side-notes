/**
 * Apple-inspired Floating Word-style Equation Builder Palette (`#zsn-math-palette`).
 * Draggable translucent floating panel with:
 *  - Categorized clickable Math Symbols (Basic, Greek, Arrows & Logic)
 *  - All 10 Microsoft Word Equation Structure categories with instant template picker
 *  - Interactive LaTeX composer with smart selection wrapping & cursor positioning
 *  - Apple segmented Inline ($...$) / Block ($$...$$) switcher + 1-click insert
 * 100% lossless cleanup via CleanupManager.
 */

import type { MathEditSession, MathPaletteCallbacks, MathPaletteHandle } from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml, createSvgIcon } from "../utils";
import {
  applyMathTemplate,
  MATH_STRUCTURE_CATEGORIES,
  MATH_SYMBOL_GROUPS,
} from "./mathCatalog";
import { createInteractiveMathPreview } from "./mathPreview";

const PALETTE_ID = "zsn-math-palette";

export function createMathPalette(
  win: any,
  callbacks: MathPaletteCallbacks,
  initialDisplayMode = false
): MathPaletteHandle {
  const doc: Document = win.document;
  const cleanup = new CleanupManager();

  let openState = false;
  let displayMode = Boolean(initialDisplayMode);
  let defaultDisplayMode = Boolean(initialDisplayMode);
  let editSession: MathEditSession | null = null;
  let savedInsertDraft = "";
  let savedInsertDisplayMode = Boolean(initialDisplayMode);
  let activeSymbolGroupId = MATH_SYMBOL_GROUPS[0]?.id || "basic";
  let activeStructureId: string | null = MATH_STRUCTURE_CATEGORIES[0]?.id || "fraction";
  let hasCustomPosition = false;
  let dragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let submitting = false;

  const palette = createHtml(doc, "div", "zsn-math-palette");
  palette.id = PALETTE_ID;
  palette.hidden = true;
  palette.setAttribute("role", "dialog");
  palette.setAttribute("aria-label", "浮动公式编辑器");
  cleanup.addDom(palette);

  // 1. Draggable Apple-style Header
  const header = createHtml(doc, "div", "zsn-mp-header");
  header.title = "按住标题栏可拖动公式助手";
  const titleWrap = createHtml(doc, "div", "zsn-mp-title-wrap");
  const dragGrip = createHtml(doc, "span", "zsn-mp-grip");
  dragGrip.setAttribute("aria-hidden", "true");
  dragGrip.appendChild(
    createSvgIcon(
      doc,
      ["M9 6h.01", "M9 12h.01", "M9 18h.01", "M15 6h.01", "M15 12h.01", "M15 18h.01"],
      12,
      "2.4"
    )
  );
  const titleBadge = createHtml(doc, "span", "zsn-mp-sigma");
  titleBadge.appendChild(
    createSvgIcon(doc, ["M17.5 6.8V4.5H6.5L12.6 12L6.5 19.5H17.5V17.2"], 13, "2")
  );
  const titleText = createHtml(doc, "span", "zsn-mp-title");
  titleText.textContent = "公式助手";
  const editBadge = createHtml(doc, "span", "zsn-mp-edit-badge");
  editBadge.textContent = "编辑中";
  editBadge.hidden = true;
  titleWrap.append(dragGrip, titleBadge, titleText, editBadge);

  // Apple segmented control: 行内 / 块级
  const segWrap = createHtml(doc, "div", "zsn-mp-segment");
  const inlineSeg = createHtml(doc, "button", "zsn-mp-seg-btn zsn-active");
  inlineSeg.type = "button";
  inlineSeg.textContent = "行内 $";
  inlineSeg.title = "行内公式（紧跟文字后插入）";

  const blockSeg = createHtml(doc, "button", "zsn-mp-seg-btn");
  blockSeg.type = "button";
  blockSeg.textContent = "块级 $$";
  blockSeg.title = "独立居中块级公式";
  segWrap.append(inlineSeg, blockSeg);

  const closeBtn = createHtml(doc, "button", "zsn-mp-close-btn");
  closeBtn.type = "button";
  closeBtn.title = "关闭公式面板 (Esc)";
  closeBtn.setAttribute("aria-label", "关闭公式面板");
  closeBtn.appendChild(createSvgIcon(doc, ["M18 6 6 18", "M6 6l12 12"], 13, "2"));

  header.append(titleWrap, segWrap, closeBtn);

  // 2. Symbol Ribbon Section (like Word's left Symbols panel)
  const symbolSection = createHtml(doc, "div", "zsn-mp-section");
  const symbolBar = createHtml(doc, "div", "zsn-mp-bar");
  const symbolLabel = createHtml(doc, "span", "zsn-mp-section-label");
  symbolLabel.textContent = "符号";
  const symbolTabs = createHtml(doc, "div", "zsn-mp-tabs");
  symbolBar.append(symbolLabel, symbolTabs);

  const symbolGrid = createHtml(doc, "div", "zsn-mp-symbol-grid");
  symbolSection.append(symbolBar, symbolGrid);

  // 3. Structure Ribbon Section (all 10 Word Structure tiles + template tray)
  const structSection = createHtml(doc, "div", "zsn-mp-section");
  const structBar = createHtml(doc, "div", "zsn-mp-bar");
  const structLabel = createHtml(doc, "span", "zsn-mp-section-label");
  structLabel.textContent = "结构模板";
  const structTip = createHtml(doc, "span", "zsn-mp-section-tip");
  structTip.textContent = "选中下方公式再点模板可自动包裹";
  structBar.append(structLabel, structTip);

  const structRow = createHtml(doc, "div", "zsn-mp-struct-row");
  const structTray = createHtml(doc, "div", "zsn-mp-template-tray");
  structSection.append(structBar, structRow, structTray);

  // 4. Interactive LaTeX Composer Card + Footer Actions
  const composerWrap = createHtml(doc, "div", "zsn-mp-composer-wrap");
  const editorBox = createHtml(doc, "div", "zsn-mp-editor-box");
  const editorMeta = createHtml(doc, "div", "zsn-mp-editor-meta");
  const delimiterPill = createHtml(doc, "span", "zsn-mp-delim-pill");
  delimiterPill.textContent = "$ … $";
  const shortcutHint = createHtml(doc, "span", "zsn-mp-shortcut-hint");
  shortcutHint.textContent = "Ctrl + ↵ 插入";
  editorMeta.append(delimiterPill, shortcutHint);

  const composer = createHtml(doc, "textarea", "zsn-mp-composer");
  composer.rows = 2;
  composer.placeholder = "点击上方符号或结构快速组合，也可直接输入 LaTeX…";
  composer.setAttribute("spellcheck", "false");
  editorBox.append(editorMeta, composer);

  const footer = createHtml(doc, "div", "zsn-mp-footer");
  const nativeBtn = createHtml(doc, "button", "zsn-mp-ghost-btn");
  nativeBtn.type = "button";
  nativeBtn.textContent = "原生空公式";
  nativeBtn.title = "在笔记光标处直接呼出 Zotero 原生空公式框";

  const clearBtn = createHtml(doc, "button", "zsn-mp-ghost-btn");
  clearBtn.type = "button";
  clearBtn.textContent = "清空";

  const insertBtn = createHtml(doc, "button", "zsn-mp-primary-btn");
  insertBtn.type = "button";
  insertBtn.textContent = "↵ 插入笔记";
  insertBtn.title = "确认并写入当前笔记光标处 (Ctrl+Enter)";

  footer.append(nativeBtn, clearBtn, insertBtn);
  const mathPreview = createInteractiveMathPreview({
    doc,
    win,
    composer,
    getDisplayMode: () => displayMode,
  });
  cleanup.add(mathPreview.destroy);
  composerWrap.append(mathPreview.el, editorBox, footer);

  palette.append(header, symbolSection, structSection, composerWrap);
  (doc.body || doc.documentElement).appendChild(palette);

  const syncModeUI = () => {
    const editing = Boolean(editSession);
    const lockMode = Boolean(editSession && !editSession.canChangeDisplayMode);
    palette.classList.toggle("zsn-mp-editing", editing);
    titleText.textContent = editing ? "编辑公式" : "公式助手";
    editBadge.hidden = !editing;
    nativeBtn.hidden = editing;
    insertBtn.textContent = editing ? "↵ 确认替换" : "↵ 插入笔记";
    insertBtn.title = editing
      ? "确认修改并替换原公式 (Ctrl+Enter)"
      : "确认并写入当前笔记光标处 (Ctrl+Enter)";
    shortcutHint.textContent = editing ? "Ctrl + ↵ 替换 · Esc 取消" : "Ctrl + ↵ 插入";
    inlineSeg.disabled = lockMode && displayMode;
    blockSeg.disabled = lockMode && !displayMode;
    inlineSeg.title = inlineSeg.disabled
      ? "当前位置暂不支持切换为行内公式"
      : "行内公式（紧跟文字后插入）";
    blockSeg.title = blockSeg.disabled
      ? "当前位置暂不支持切换为块级公式"
      : "独立居中块级公式";
    inlineSeg.classList.toggle("zsn-active", !displayMode);
    blockSeg.classList.toggle("zsn-active", displayMode);
    delimiterPill.textContent = displayMode ? "$$ 块级居中 $$" : "$ 行内公式 $";
    delimiterPill.classList.toggle("zsn-is-block", displayMode);
    mathPreview.update();
  };

  const exitEditMode = (notifyCancel: boolean) => {
    if (!editSession) return;
    const prevToken = editSession.token;
    editSession = null;
    mathPreview.closeInlineEditor(false);
    composer.value = savedInsertDraft;
    displayMode = savedInsertDisplayMode;
    syncModeUI();
    if (notifyCancel) callbacks.onCancelEdit?.(prevToken);
  };

  const applyTemplateToComposer = (template: string, preferDisplay?: boolean) => {
    if (mathPreview.applyTemplate(template)) return;
    if (preferDisplay && !editSession && !displayMode && !composer.value.trim()) {
      displayMode = true;
      syncModeUI();
    }
    const start = composer.selectionStart ?? composer.value.length;
    const end = composer.selectionEnd ?? composer.value.length;
    const next = applyMathTemplate(composer.value, start, end, template);
    composer.value = next.value;
    composer.focus();
    try {
      composer.setSelectionRange(next.selectionStart, next.selectionEnd);
    } catch {
      // Ignore selection range errors on detached inputs
    }
    mathPreview.update();
  };

  const renderSymbols = () => {
    symbolTabs.replaceChildren();
    for (const group of MATH_SYMBOL_GROUPS) {
      const tab = createHtml(doc, "button", "zsn-mp-tab-btn");
      tab.type = "button";
      tab.textContent = group.label;
      tab.classList.toggle("zsn-active", group.id === activeSymbolGroupId);
      tab.addEventListener("mousedown", (e) => e.preventDefault());
      tab.addEventListener("click", () => {
        activeSymbolGroupId = group.id;
        renderSymbols();
      });
      symbolTabs.appendChild(tab);
    }

    symbolGrid.replaceChildren();
    const currentGroup =
      MATH_SYMBOL_GROUPS.find((g) => g.id === activeSymbolGroupId) || MATH_SYMBOL_GROUPS[0];
    if (!currentGroup) return;
    for (const sym of currentGroup.items) {
      const btn = createHtml(doc, "button", "zsn-mp-sym-btn");
      btn.type = "button";
      btn.textContent = sym.glyph;
      btn.title = `${sym.label}  (${sym.latex.trim()})`;
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => applyTemplateToComposer(sym.latex));
      symbolGrid.appendChild(btn);
    }
  };

  const renderStructures = () => {
    structRow.replaceChildren();
    for (const cat of MATH_STRUCTURE_CATEGORIES) {
      const btn = createHtml(doc, "button", "zsn-mp-struct-btn");
      btn.type = "button";
      btn.classList.toggle("zsn-active", cat.id === activeStructureId);
      const badge = createHtml(doc, "span", "zsn-mp-struct-badge");
      badge.textContent = cat.badge;
      const lbl = createHtml(doc, "span", "zsn-mp-struct-label");
      lbl.textContent = cat.label;
      btn.append(badge, lbl);
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        activeStructureId = cat.id;
        renderStructures();
      });
      structRow.appendChild(btn);
    }

    structTray.replaceChildren();
    const currentCat =
      MATH_STRUCTURE_CATEGORIES.find((c) => c.id === activeStructureId) ||
      MATH_STRUCTURE_CATEGORIES[0];
    if (!currentCat) return;
    for (const tpl of currentCat.items) {
      const chip = createHtml(doc, "button", "zsn-mp-tpl-btn");
      chip.type = "button";
      chip.title = `${tpl.label}  (${tpl.template.replace(/\$[12]/g, "□")})`;
      const preview = createHtml(doc, "span", "zsn-mp-tpl-preview");
      preview.textContent = tpl.preview;
      const lbl = createHtml(doc, "span", "zsn-mp-tpl-label");
      lbl.textContent = tpl.label;
      chip.append(preview, lbl);
      chip.addEventListener("mousedown", (e) => e.preventDefault());
      chip.addEventListener("click", () =>
        applyTemplateToComposer(tpl.template, tpl.preferDisplay)
      );
      structTray.appendChild(chip);
    }
  };

  const clampPosition = (left: number, top: number) => {
    const vw = win.innerWidth || doc.documentElement?.clientWidth || 1200;
    const vh = win.innerHeight || doc.documentElement?.clientHeight || 800;
    const deckTop = Math.round(doc.getElementById("tabs-deck")?.getBoundingClientRect?.().top ?? 0);
    const minTop = Math.max(10, Math.min(deckTop, Math.floor(vh * 0.35)));
    const rect = palette.getBoundingClientRect();
    const w = rect.width || 440;
    const h = rect.height || 340;
    const x = Math.max(10, Math.min(left, Math.max(10, vw - w - 10)));
    const y = Math.max(minTop, Math.min(top, Math.max(minTop, vh - h - 10)));
    palette.style.left = `${Math.round(x)}px`;
    palette.style.top = `${Math.round(y)}px`;
  };

  const submitFormula = async () => {
    if (submitting) return;
    const submittedText = composer.value;
    const latex = submittedText.trim();
    if (!latex) {
      composer.focus();
      return;
    }
    submitting = true;
    insertBtn.disabled = true;
    try {
      if (editSession) {
        const token = editSession.token;
        const ok = await (callbacks.onReplaceFormula?.(token, latex, displayMode) ?? Promise.resolve(false));
        if (ok) {
          exitEditMode(false);
          close();
        }
      } else {
        const ok = await callbacks.onInsertFormula(latex, displayMode);
        // Only clear if the user did not continue editing the draft while awaiting insertion.
        if (ok && composer.value === submittedText) {
          composer.value = "";
          mathPreview.update();
        }
      }
    } finally {
      submitting = false;
      insertBtn.disabled = false;
    }
  };

  const focusComposer = (selectAll = false) => {
    composer.focus();
    try {
      if (selectAll) {
        composer.setSelectionRange(0, composer.value.length);
      } else {
        const end = composer.value.length;
        composer.setSelectionRange(end, end);
      }
    } catch {
      // Ignore selection range errors on detached inputs
    }
  };

  const positionPalette = (anchorRect?: DOMRect | null) => {
    if (!hasCustomPosition) {
      const left = anchorRect ? anchorRect.left - 120 : 360;
      const top = anchorRect ? anchorRect.bottom + 8 : 96;
      clampPosition(left, top);
    } else {
      const curLeft = Number.parseFloat(palette.style.left) || 360;
      const curTop = Number.parseFloat(palette.style.top) || 96;
      clampPosition(curLeft, curTop);
    }
  };

  const open = (anchorRect?: DOMRect | null) => {
    if (editSession) exitEditMode(true);
    openState = true;
    palette.hidden = false;
    syncModeUI();
    positionPalette(anchorRect);
    focusComposer(false);
  };

  const openEdit = (session: MathEditSession, anchorRect?: DOMRect | null) => {
    if (editSession) {
      if (editSession.token !== session.token) {
        callbacks.onCancelEdit?.(editSession.token);
      }
    } else {
      savedInsertDraft = composer.value;
      savedInsertDisplayMode = displayMode;
    }
    editSession = { ...session };
    displayMode = Boolean(session.displayMode);
    composer.value = session.latex;
    openState = true;
    palette.hidden = false;
    syncModeUI();
    positionPalette(anchorRect);
    focusComposer(false);
    // Re-assert focus on the next tick in case the iframe double-click completes after chrome focus.
    win.setTimeout?.(() => {
      if (openState && editSession?.token === session.token) focusComposer(false);
    }, 0);
  };

  const close = () => {
    mathPreview.closeInlineEditor(false);
    if (editSession) exitEditMode(true);
    openState = false;
    dragging = false;
    palette.classList.remove("zsn-dragging");
    palette.hidden = true;
  };

  // Wire controls & dragging
  cleanup.addListener(inlineSeg, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(inlineSeg, "click", () => {
    if (inlineSeg.disabled) return;
    displayMode = false;
    syncModeUI();
  });
  cleanup.addListener(blockSeg, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(blockSeg, "click", () => {
    if (blockSeg.disabled) return;
    displayMode = true;
    syncModeUI();
  });
  cleanup.addListener(closeBtn, "click", () => close());

  cleanup.addListener(clearBtn, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(clearBtn, "click", () => {
    mathPreview.closeInlineEditor(false);
    composer.value = "";
    mathPreview.update();
    composer.focus();
  });
  cleanup.addListener(nativeBtn, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(nativeBtn, "click", async () => {
    const ok = await callbacks.onInsertNativeBlank();
    if (ok) close();
  });
  cleanup.addListener(insertBtn, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(insertBtn, "click", () => {
    void submitFormula();
  });

  cleanup.addListener(composer, "keydown", (ev) => {
    const e = ev as KeyboardEvent;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      void submitFormula();
    }
  });

  cleanup.addListener(win, "keydown", (ev) => {
    if (!openState) return;
    const e = ev as KeyboardEvent;
    if (e.key === "Escape") {
      if (mathPreview.isInlineEditing()) {
        e.preventDefault();
        e.stopPropagation();
        mathPreview.closeInlineEditor(true);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }, true);

  // Dragging by header bar (skip clicks on buttons inside header)
  cleanup.addListener(header, "mousedown", (ev) => {
    const e = ev as MouseEvent;
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest?.("button")) return;
    e.preventDefault();
    const rect = palette.getBoundingClientRect();
    dragging = true;
    hasCustomPosition = true;
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
    palette.classList.add("zsn-dragging");
  });
  cleanup.addListener(win, "mousemove", (ev) => {
    if (!dragging) return;
    const e = ev as MouseEvent;
    clampPosition(e.clientX - dragOffsetX, e.clientY - dragOffsetY);
  });
  const stopDrag = () => {
    if (!dragging) return;
    dragging = false;
    palette.classList.remove("zsn-dragging");
  };
  cleanup.addListener(win, "mouseup", stopDrag);
  cleanup.addListener(win, "blur", stopDrag);
  cleanup.addListener(win, "resize", () => {
    if (!openState) return;
    const curLeft = Number.parseFloat(palette.style.left) || 360;
    const curTop = Number.parseFloat(palette.style.top) || 96;
    clampPosition(curLeft, curTop);
  });

  renderSymbols();
  renderStructures();
  syncModeUI();

  return {
    toggle(anchorRect) {
      if (openState && !editSession) close();
      else open(anchorRect);
    },
    open,
    openEdit,
    close,
    isOpen: () => openState,
    setDefaultDisplayMode(next: boolean) {
      defaultDisplayMode = Boolean(next);
      savedInsertDisplayMode = defaultDisplayMode;
      if (!editSession && !composer.value.trim()) {
        displayMode = defaultDisplayMode;
        syncModeUI();
      }
    },
    destroy() {
      close();
      cleanup.runAll();
    },
  };
}
