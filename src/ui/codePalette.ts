/**
 * Monochrome Graphite Typora-style Floating Code Block Studio (`#zsn-code-palette`).
 * Layered zero-drift editor:
 *  - Line-number gutter synced vertically on scroll/input
 *  - Back layer `<pre class="zsn-cp-highlight"><code>` rendered live by `highlightCodeToHtml`
 *  - Front layer transparent `<textarea class="zsn-cp-textarea">` (100% native IME & caret)
 *  - Caret-anchored smart syntax autocomplete popover (keywords, builtins, custom grammars, live ids)
 *  - Typora/IDE ergonomics: Tab/Shift+Tab indent, Enter auto-indent, bracket/quote pairing, Ctrl+Enter submit
 */

import type {
  CodeCompletionItem,
  CodeEditSession,
  CodePaletteCallbacks,
  CodePaletteHandle,
} from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml, createSvgIcon } from "../utils";
import {
  detectCodeLanguage,
  highlightCodeToHtml,
  listAvailableLanguages,
} from "../code/syntaxEngine";
import { applyCodeCompletion, getCodeCompletions } from "../code/autocomplete";

const PALETTE_ID = "zsn-code-palette";
const CLOSE_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
  "`": "`",
};

const KIND_LABELS: Record<CodeCompletionItem["kind"], string> = {
  keyword: "kw",
  type: "type",
  builtin: "fn",
  snippet: "snip",
  identifier: "id",
};

function computeLineCol(text: string, pos: number): { line: number; col: number } {
  let line = 1;
  let lastNl = -1;
  const end = Math.max(0, Math.min(pos, text.length));
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNl = i;
    }
  }
  return { line, col: end - lastNl };
}

export function createCodePalette(
  win: any,
  callbacks: CodePaletteCallbacks,
  initialOpts: { defaultLanguage?: string; autocomplete?: boolean } = {}
): CodePaletteHandle {
  const doc: Document = win.document;
  const cleanup = new CleanupManager();

  let openState = false;
  let defaultLanguage = initialOpts.defaultLanguage || "auto";
  let autocompleteEnabled = initialOpts.autocomplete !== false;
  let selectedLang = defaultLanguage;
  let resolvedLang = "plaintext";
  let editSession: CodeEditSession | null = null;
  let savedDraft = "";
  let savedLang = defaultLanguage;
  let hasCustomPosition = false;
  let submitting = false;
  let imeComposing = false;
  let dragMode: "move" | "resize" | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartLeft = 0;
  let dragStartTop = 0;
  let dragStartW = 560;
  let dragStartH = 380;

  let acState: {
    prefix: string;
    start: number;
    end: number;
    items: CodeCompletionItem[];
    index: number;
  } | null = null;

  const palette = createHtml(doc, "div", "zsn-code-palette");
  palette.id = PALETTE_ID;
  palette.hidden = true;
  palette.setAttribute("role", "dialog");
  palette.setAttribute("aria-label", "浮动代码块编辑器");
  cleanup.addDom(palette);

  // 1. Header: [Grip] [</>] [Title] [Edit badge] ... [Lang Picker] [Copy] [Close]
  const header = createHtml(doc, "div", "zsn-cp-header");
  header.title = "按住标题栏可拖动代码块编辑器";

  const titleWrap = createHtml(doc, "div", "zsn-cp-title-wrap");
  const grip = createHtml(doc, "span", "zsn-cp-grip");
  grip.setAttribute("aria-hidden", "true");
  grip.appendChild(
    createSvgIcon(
      doc,
      ["M9 6h.01", "M9 12h.01", "M9 18h.01", "M15 6h.01", "M15 12h.01", "M15 18h.01"],
      12,
      "2.4"
    )
  );
  const badgeIcon = createHtml(doc, "span", "zsn-cp-badge-icon");
  badgeIcon.appendChild(
    createSvgIcon(
      doc,
      ["M8.5 7 3.5 12l5 5", "M15.5 7l5 5-5 5", "M13.5 4.5l-3 15"],
      13,
      "2"
    )
  );
  const titleText = createHtml(doc, "span", "zsn-cp-title");
  titleText.textContent = "代码块助手";
  const editBadge = createHtml(doc, "span", "zsn-cp-edit-badge");
  editBadge.textContent = "编辑中";
  editBadge.hidden = true;
  titleWrap.append(grip, badgeIcon, titleText, editBadge);

  const headerControls = createHtml(doc, "div", "zsn-cp-header-controls");

  // Searchable language selector dropdown
  const langWrap = createHtml(doc, "div", "zsn-cp-lang-wrap");
  const langBtn = createHtml(doc, "button", "zsn-cp-lang-btn");
  langBtn.type = "button";
  langBtn.setAttribute("aria-haspopup", "listbox");
  langBtn.setAttribute("aria-expanded", "false");
  langBtn.title = "选择代码语言（支持自动识别与自定义语法）";
  const langBtnLabel = createHtml(doc, "span", "zsn-cp-lang-label");
  langBtnLabel.textContent = "自动识别";
  const langChevron = createHtml(doc, "span", "zsn-cp-lang-chevron");
  langChevron.appendChild(createSvgIcon(doc, ["m6 9 6 6 6-6"], 11, "2"));
  langBtn.append(langBtnLabel, langChevron);

  const langMenu = createHtml(doc, "div", "zsn-cp-lang-menu");
  langMenu.hidden = true;
  const langSearch = createHtml(doc, "input", "zsn-cp-lang-search");
  langSearch.type = "text";
  langSearch.placeholder = "搜索语言…";
  langSearch.autocomplete = "off";
  const langList = createHtml(doc, "div", "zsn-cp-lang-list");
  langList.setAttribute("role", "listbox");
  langMenu.append(langSearch, langList);
  langWrap.append(langBtn, langMenu);

  const copyBtn = createHtml(doc, "button", "zsn-cp-icon-btn");
  copyBtn.type = "button";
  copyBtn.title = "复制代码";
  copyBtn.setAttribute("aria-label", "复制代码");
  copyBtn.appendChild(
    createSvgIcon(
      doc,
      ["M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2Z", "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"],
      13,
      "1.8"
    )
  );

  const closeBtn = createHtml(doc, "button", "zsn-cp-icon-btn");
  closeBtn.type = "button";
  closeBtn.title = "关闭代码块编辑器 (Esc)";
  closeBtn.setAttribute("aria-label", "关闭代码块编辑器");
  closeBtn.appendChild(createSvgIcon(doc, ["M18 6 6 18", "M6 6l12 12"], 13, "2"));

  headerControls.append(langWrap, copyBtn, closeBtn);
  header.append(titleWrap, headerControls);

  // 2. Layered Editor Body: Gutter + Synchronized Highlight Backdrop + Transparent Textarea + Autocomplete
  const editorShell = createHtml(doc, "div", "zsn-cp-editor-shell");
  const gutter = createHtml(doc, "div", "zsn-cp-gutter");
  gutter.setAttribute("aria-hidden", "true");

  const codeStage = createHtml(doc, "div", "zsn-cp-stage");
  const highlightPre = createHtml(doc, "pre", "zsn-cp-highlight");
  highlightPre.setAttribute("aria-hidden", "true");
  const highlightCode = createHtml(doc, "code", "zsn-cp-highlight-code");
  highlightPre.appendChild(highlightCode);

  const textarea = createHtml(doc, "textarea", "zsn-cp-textarea");
  textarea.setAttribute("spellcheck", "false");
  textarea.setAttribute("autocapitalize", "off");
  textarea.setAttribute("autocomplete", "off");
  textarea.placeholder = "在此输入或粘贴代码…（Tab 缩进 · Ctrl+Space 补全 · Ctrl+↵ 插入）";

  const mirror = createHtml(doc, "div", "zsn-cp-mirror");
  mirror.setAttribute("aria-hidden", "true");

  const acMenu = createHtml(doc, "div", "zsn-cp-ac-menu");
  acMenu.hidden = true;
  acMenu.setAttribute("role", "listbox");

  codeStage.append(highlightPre, textarea, mirror, acMenu);
  editorShell.append(gutter, codeStage);

  // 3. Footer: Cursor position + Detected lang + Actions
  const footer = createHtml(doc, "div", "zsn-cp-footer");
  const statusInfo = createHtml(doc, "span", "zsn-cp-status");
  statusInfo.textContent = "Ln 1, Col 1 · Plaintext";
  const footerHint = createHtml(doc, "span", "zsn-cp-hint");
  footerHint.textContent = "Ctrl + ↵ 插入 · Ctrl + Space 补全";

  const clearBtn = createHtml(doc, "button", "zsn-cp-ghost-btn");
  clearBtn.type = "button";
  clearBtn.textContent = "清空";

  const submitBtn = createHtml(doc, "button", "zsn-cp-primary-btn");
  submitBtn.type = "button";
  submitBtn.textContent = "↵ 插入笔记";
  submitBtn.title = "将语法高亮后的代码块插入当前笔记 (Ctrl+Enter)";

  footer.append(statusInfo, footerHint, clearBtn, submitBtn);

  const resizeGrip = createHtml(doc, "div", "zsn-cp-resize-grip");
  resizeGrip.title = "拖动调整代码块编辑器大小";

  palette.append(header, editorShell, footer, resizeGrip);
  (doc.body || doc.documentElement).appendChild(palette);

  const findLangName = (id: string) => {
    const langs = listAvailableLanguages();
    return langs.find(l => l.id === id)?.name || id;
  };

  const syncScroll = () => {
    highlightPre.scrollTop = textarea.scrollTop;
    highlightPre.scrollLeft = textarea.scrollLeft;
    gutter.scrollTop = textarea.scrollTop;
  };

  const updateGutter = (code: string) => {
    const count = Math.max(1, code.split("\n").length);
    const frag = doc.createDocumentFragment();
    for (let i = 1; i <= count; i++) {
      const n = createHtml(doc, "div", "zsn-cp-line-num");
      n.textContent = String(i);
      frag.appendChild(n);
    }
    gutter.replaceChildren(frag);
  };

  const updateStatus = () => {
    const pos = textarea.selectionStart ?? textarea.value.length;
    const { line, col } = computeLineCol(textarea.value, pos);
    const langDisplay = findLangName(resolvedLang);
    statusInfo.textContent =
      selectedLang === "auto"
        ? `Ln ${line}, Col ${col} · 自动: ${langDisplay}`
        : `Ln ${line}, Col ${col} · ${langDisplay}`;
  };

  const renderHighlight = () => {
    const raw = textarea.value;
    const effectiveInput = selectedLang === "auto" ? detectCodeLanguage(raw) : selectedLang;
    const res = highlightCodeToHtml(raw, effectiveInput);
    resolvedLang = res.language;
    // Append a trailing zero-width newline spacer so highlight height matches textarea on trailing `\n`
    const suffix = raw.endsWith("\n") ? " " : "";
    highlightCode.innerHTML = res.html + suffix;
    updateGutter(raw);
    langBtnLabel.textContent =
      selectedLang === "auto"
        ? (raw.trim() ? `自动 · ${findLangName(resolvedLang)}` : "自动识别")
        : findLangName(selectedLang);
    updateStatus();
    syncScroll();
  };

  const hideAutocomplete = () => {
    acState = null;
    acMenu.hidden = true;
    acMenu.replaceChildren();
  };

  const positionAutocomplete = (caretPos: number) => {
    const text = textarea.value;
    const before = text.slice(0, caretPos);
    const marker = createHtml(doc, "span");
    marker.textContent = "|";
    mirror.textContent = before;
    mirror.appendChild(marker);
    const top = Math.max(4, marker.offsetTop - textarea.scrollTop + 20);
    const left = Math.max(4, marker.offsetLeft - textarea.scrollLeft);
    const stageW = codeStage.clientWidth || 460;
    const stageH = codeStage.clientHeight || 240;
    const menuW = 216;
    const menuH = Math.min(200, (acState?.items.length || 1) * 26 + 8);
    const clampedLeft = Math.max(6, Math.min(left, Math.max(6, stageW - menuW - 8)));
    const clampedTop = top + menuH > stageH - 6 ? Math.max(6, top - menuH - 22) : top;
    acMenu.style.left = `${Math.round(clampedLeft)}px`;
    acMenu.style.top = `${Math.round(clampedTop)}px`;
  };

  const acceptAutocomplete = (idx?: number) => {
    if (!acState) return false;
    const pick = acState.items[idx ?? acState.index];
    if (!pick) return false;
    const applied = applyCodeCompletion(textarea.value, acState.start, acState.end, pick);
    textarea.value = applied.value;
    textarea.focus();
    try {
      textarea.setSelectionRange(applied.caret, applied.caret);
    } catch {}
    hideAutocomplete();
    renderHighlight();
    return true;
  };

  const renderAutocomplete = () => {
    if (!acState || !acState.items.length) {
      hideAutocomplete();
      return;
    }
    acMenu.replaceChildren();
    acState.items.forEach((item, idx) => {
      const row = createHtml(doc, "div", "zsn-cp-ac-item");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(idx === acState!.index));
      if (idx === acState!.index) row.classList.add("zsn-active");

      const kind = createHtml(doc, "span", `zsn-cp-ac-kind zsn-kind-${item.kind}`);
      kind.textContent = KIND_LABELS[item.kind] || "id";
      const lbl = createHtml(doc, "span", "zsn-cp-ac-label");
      lbl.textContent = item.label;
      row.append(kind, lbl);
      if (item.detail) {
        const detail = createHtml(doc, "span", "zsn-cp-ac-detail");
        detail.textContent = item.detail;
        row.appendChild(detail);
      }
      row.addEventListener("mousedown", e => {
        e.preventDefault();
        e.stopPropagation();
        acceptAutocomplete(idx);
      });
      acMenu.appendChild(row);
    });
    acMenu.hidden = false;
    positionAutocomplete(textarea.selectionStart ?? textarea.value.length);
  };

  const refreshAutocomplete = (force = false) => {
    if (!autocompleteEnabled && !force) {
      hideAutocomplete();
      return;
    }
    if (imeComposing) return;
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? start;
    if (start !== end && !force) {
      hideAutocomplete();
      return;
    }
    const lang = selectedLang === "auto" ? resolvedLang : selectedLang;
    const res = getCodeCompletions(textarea.value, start, lang, force);
    if (!res.items.length) {
      hideAutocomplete();
      return;
    }
    acState = { prefix: res.prefix, start: res.start, end: res.end, items: res.items, index: 0 };
    renderAutocomplete();
  };

  const closeLangMenu = () => {
    if (langMenu.hidden) return;
    langMenu.hidden = true;
    langBtn.setAttribute("aria-expanded", "false");
    langBtn.classList.remove("zsn-open");
  };

  const renderLangList = () => {
    langList.replaceChildren();
    const q = langSearch.value.trim().toLowerCase();
    const all = listAvailableLanguages();
    const filtered = q
      ? all.filter(
          l =>
            l.name.toLowerCase().includes(q) ||
            l.id.toLowerCase().includes(q) ||
            l.aliases.some(a => a.toLowerCase().includes(q))
        )
      : all;
    if (!filtered.length) {
      const empty = createHtml(doc, "div", "zsn-cp-lang-empty");
      empty.textContent = "未找到匹配语言";
      langList.appendChild(empty);
      return;
    }
    for (const lang of filtered) {
      const opt = createHtml(doc, "button", "zsn-cp-lang-opt");
      opt.type = "button";
      opt.setAttribute("role", "option");
      opt.classList.toggle("zsn-active", lang.id === selectedLang);
      const nameSpan = createHtml(doc, "span", "zsn-cp-lang-opt-name");
      nameSpan.textContent = lang.name;
      opt.appendChild(nameSpan);
      if (lang.custom) {
        const customTag = createHtml(doc, "span", "zsn-cp-lang-tag");
        customTag.textContent = "自定义";
        opt.appendChild(customTag);
      } else if (lang.id !== "auto") {
        const idTag = createHtml(doc, "span", "zsn-cp-lang-id");
        idTag.textContent = lang.id;
        opt.appendChild(idTag);
      }
      opt.addEventListener("mousedown", e => e.preventDefault());
      opt.addEventListener("click", () => {
        selectedLang = lang.id;
        closeLangMenu();
        renderHighlight();
        hideAutocomplete();
        textarea.focus();
      });
      langList.appendChild(opt);
    }
  };

  const syncModeUI = () => {
    const editing = Boolean(editSession);
    palette.classList.toggle("zsn-cp-editing", editing);
    titleText.textContent = editing ? "编辑代码块" : "代码块助手";
    editBadge.hidden = !editing;
    submitBtn.textContent = editing ? "↵ 确认替换" : "↵ 插入笔记";
    submitBtn.title = editing
      ? "确认修改并替换原代码块 (Ctrl+Enter)"
      : "将语法高亮后的代码块插入当前笔记 (Ctrl+Enter)";
    footerHint.textContent = editing
      ? "Ctrl + ↵ 替换 · Esc 取消"
      : "Ctrl + ↵ 插入 · Ctrl + Space 补全";
  };

  const clampRect = (left: number, top: number, w?: number, h?: number) => {
    const vw = win.innerWidth || doc.documentElement?.clientWidth || 1200;
    const vh = win.innerHeight || doc.documentElement?.clientHeight || 800;
    const deckTop = Math.round(doc.getElementById("tabs-deck")?.getBoundingClientRect?.().top ?? 0);
    const minTop = Math.max(10, Math.min(deckTop, Math.floor(vh * 0.35)));
    const rect = palette.getBoundingClientRect();
    const width = Math.max(420, Math.min(w ?? (rect.width || 580), vw - 20));
    const height = Math.max(280, Math.min(h ?? (rect.height || 400), vh - minTop - 10));
    palette.style.width = `${Math.round(width)}px`;
    palette.style.height = `${Math.round(height)}px`;
    const x = Math.max(10, Math.min(left, Math.max(10, vw - width - 10)));
    const y = Math.max(minTop, Math.min(top, Math.max(minTop, vh - height - 10)));
    palette.style.left = `${Math.round(x)}px`;
    palette.style.top = `${Math.round(y)}px`;
  };

  const positionPalette = (anchorRect?: DOMRect | null) => {
    if (!hasCustomPosition) {
      const vw = win.innerWidth || 1200;
      const left = anchorRect ? anchorRect.left - 140 : Math.floor((vw - 580) / 2);
      const top = anchorRect ? anchorRect.bottom + 8 : 96;
      clampRect(left, top, 580, 400);
    } else {
      clampRect(
        Number.parseFloat(palette.style.left) || 260,
        Number.parseFloat(palette.style.top) || 96
      );
    }
  };

  const exitEditMode = (notifyCancel: boolean) => {
    if (!editSession) return;
    const prev = editSession.token;
    editSession = null;
    textarea.value = savedDraft;
    selectedLang = savedLang;
    syncModeUI();
    renderHighlight();
    if (notifyCancel) callbacks.onCancelEdit?.(prev);
  };

  const submitCode = async () => {
    if (submitting) return;
    const raw = textarea.value;
    if (!raw.trim()) {
      textarea.focus();
      return;
    }
    const targetLang = selectedLang === "auto" ? resolvedLang : selectedLang;
    submitting = true;
    submitBtn.disabled = true;
    try {
      if (editSession) {
        const token = editSession.token;
        const ok = await (callbacks.onReplaceCode?.(token, raw, targetLang) ?? Promise.resolve(false));
        if (ok) {
          exitEditMode(false);
          close();
        }
      } else {
        const ok = await callbacks.onInsertCode(raw, targetLang);
        if (ok && textarea.value === raw) {
          textarea.value = "";
          renderHighlight();
          hideAutocomplete();
          close();
        }
      }
    } finally {
      submitting = false;
      submitBtn.disabled = false;
    }
  };

  const open = (anchorRect?: DOMRect | null, initialLanguage?: string) => {
    if (editSession) exitEditMode(true);
    if (initialLanguage) selectedLang = initialLanguage;
    else if (!textarea.value.trim()) selectedLang = defaultLanguage;
    openState = true;
    palette.hidden = false;
    closeLangMenu();
    hideAutocomplete();
    syncModeUI();
    renderHighlight();
    positionPalette(anchorRect);
    textarea.focus();
  };

  const openEdit = (session: CodeEditSession, anchorRect?: DOMRect | null) => {
    if (editSession) {
      if (editSession.token !== session.token) callbacks.onCancelEdit?.(editSession.token);
    } else {
      savedDraft = textarea.value;
      savedLang = selectedLang;
    }
    editSession = { ...session };
    textarea.value = session.code;
    selectedLang = session.language || "auto";
    openState = true;
    palette.hidden = false;
    closeLangMenu();
    hideAutocomplete();
    syncModeUI();
    renderHighlight();
    positionPalette(anchorRect);
    textarea.focus();
    win.setTimeout?.(() => {
      if (openState && editSession?.token === session.token) textarea.focus();
    }, 0);
  };

  const close = () => {
    closeLangMenu();
    hideAutocomplete();
    if (editSession) exitEditMode(true);
    openState = false;
    dragMode = null;
    palette.classList.remove("zsn-dragging");
    palette.hidden = true;
  };

  // Wire controls
  cleanup.addListener(langBtn, "mousedown", e => e.preventDefault());
  cleanup.addListener(langBtn, "click", e => {
    e.stopPropagation();
    const openNext = langMenu.hidden;
    langMenu.hidden = !openNext;
    langBtn.setAttribute("aria-expanded", String(openNext));
    langBtn.classList.toggle("zsn-open", openNext);
    if (openNext) {
      langSearch.value = "";
      renderLangList();
      langSearch.focus();
    }
  });
  cleanup.addListener(langSearch, "input", renderLangList);
  cleanup.addListener(langSearch, "keydown", ev => {
    const e = ev as KeyboardEvent;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeLangMenu();
      textarea.focus();
    } else if (e.key === "Enter") {
      const first = langList.querySelector<HTMLButtonElement>(".zsn-cp-lang-opt");
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });

  cleanup.addListener(copyBtn, "click", () => {
    const val = textarea.value;
    if (!val) return;
    try {
      void win.navigator?.clipboard?.writeText?.(val);
    } catch {}
    copyBtn.classList.add("zsn-copied");
    win.setTimeout?.(() => copyBtn.classList.remove("zsn-copied"), 1100);
  });

  cleanup.addListener(closeBtn, "click", () => close());
  cleanup.addListener(clearBtn, "mousedown", e => e.preventDefault());
  cleanup.addListener(clearBtn, "click", () => {
    textarea.value = "";
    hideAutocomplete();
    renderHighlight();
    textarea.focus();
  });
  cleanup.addListener(submitBtn, "mousedown", e => e.preventDefault());
  cleanup.addListener(submitBtn, "click", () => {
    void submitCode();
  });

  cleanup.addListener(textarea, "compositionstart", () => { imeComposing = true; });
  cleanup.addListener(textarea, "compositionend", () => {
    imeComposing = false;
    renderHighlight();
    refreshAutocomplete(false);
  });
  cleanup.addListener(textarea, "input", () => {
    renderHighlight();
    refreshAutocomplete(false);
  });
  cleanup.addListener(textarea, "scroll", () => {
    syncScroll();
    if (acState) positionAutocomplete(textarea.selectionStart ?? 0);
  });
  cleanup.addListener(textarea, "click", () => {
    updateStatus();
    hideAutocomplete();
  });
  cleanup.addListener(textarea, "keyup", ev => {
    const e = ev as KeyboardEvent;
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) updateStatus();
  });

  cleanup.addListener(textarea, "keydown", ev => {
    const e = ev as KeyboardEvent;
    if (e.isComposing || e.keyCode === 229) return;

    // Submit
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      hideAutocomplete();
      void submitCode();
      return;
    }

    // Manual autocomplete trigger
    if ((e.ctrlKey || e.metaKey) && e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      refreshAutocomplete(true);
      return;
    }

    // Active autocomplete navigation
    if (acState && acState.items.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        acState.index = (acState.index + 1) % acState.items.length;
        renderAutocomplete();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        acState.index = (acState.index - 1 + acState.items.length) % acState.items.length;
        renderAutocomplete();
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        acceptAutocomplete();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        hideAutocomplete();
        return;
      }
    }

    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? start;
    const val = textarea.value;

    // Tab / Shift+Tab indentation
    if (e.key === "Tab") {
      e.preventDefault();
      if (start === end && !e.shiftKey) {
        textarea.value = val.slice(0, start) + "  " + val.slice(end);
        textarea.setSelectionRange(start + 2, start + 2);
      } else {
        const lineStart = val.lastIndexOf("\n", start - 1) + 1;
        const lineEndRaw = val.indexOf("\n", end);
        const lineEnd = lineEndRaw === -1 ? val.length : lineEndRaw;
        const block = val.slice(lineStart, lineEnd);
        const lines = block.split("\n");
        let deltaFirst = 0;
        let deltaTotal = 0;
        const nextLines = lines.map((line, i) => {
          if (e.shiftKey) {
            const cut = line.startsWith("  ") ? 2 : line.startsWith("\t") || line.startsWith(" ") ? 1 : 0;
            if (i === 0) deltaFirst = -cut;
            deltaTotal -= cut;
            return line.slice(cut);
          }
          if (i === 0) deltaFirst = 2;
          deltaTotal += 2;
          return "  " + line;
        });
        textarea.value = val.slice(0, lineStart) + nextLines.join("\n") + val.slice(lineEnd);
        textarea.setSelectionRange(Math.max(lineStart, start + deltaFirst), Math.max(lineStart, end + deltaTotal));
      }
      renderHighlight();
      return;
    }

    // Enter auto-indent (adds extra 2-space indent after block openers)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const lineStart = val.lastIndexOf("\n", start - 1) + 1;
      const beforeLine = val.slice(lineStart, start);
      const indent = beforeLine.match(/^[ \t]*/)?.[0] || "";
      const prevChar = val[start - 1] || "";
      const nextChar = val[end] || "";
      const opensBlock = /[{:(\[]$/.test(beforeLine.trimEnd());
      const betweenBrackets = (prevChar === "{" && nextChar === "}") || (prevChar === "[" && nextChar === "]") || (prevChar === "(" && nextChar === ")");
      if (betweenBrackets) {
        const insert = `\n${indent}  \n${indent}`;
        textarea.value = val.slice(0, start) + insert + val.slice(end);
        const caret = start + 1 + indent.length + 2;
        textarea.setSelectionRange(caret, caret);
      } else {
        const insert = `\n${indent}${opensBlock ? "  " : ""}`;
        textarea.value = val.slice(0, start) + insert + val.slice(end);
        const caret = start + insert.length;
        textarea.setSelectionRange(caret, caret);
      }
      renderHighlight();
      return;
    }

    // Backspace deletes matching empty pair
    if (e.key === "Backspace" && start === end && start > 0) {
      const prev = val[start - 1];
      const next = val[start];
      if (prev && CLOSE_PAIRS[prev] === next) {
        e.preventDefault();
        textarea.value = val.slice(0, start - 1) + val.slice(start + 1);
        textarea.setSelectionRange(start - 1, start - 1);
        renderHighlight();
        return;
      }
    }

    // Auto-close brackets & quotes
    if (CLOSE_PAIRS[e.key] && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const closeChar = CLOSE_PAIRS[e.key]!;
      const selected = val.slice(start, end);
      if (selected.length > 0) {
        e.preventDefault();
        textarea.value = val.slice(0, start) + e.key + selected + closeChar + val.slice(end);
        textarea.setSelectionRange(start + 1, end + 1);
        renderHighlight();
        return;
      }
      const nextChar = val[start] || "";
      if (nextChar === e.key && (e.key === '"' || e.key === "'" || e.key === "`")) {
        e.preventDefault();
        textarea.setSelectionRange(start + 1, start + 1);
        return;
      }
      if (!nextChar || /[\s)\]}.,;:]/.test(nextChar)) {
        e.preventDefault();
        textarea.value = val.slice(0, start) + e.key + closeChar + val.slice(end);
        textarea.setSelectionRange(start + 1, start + 1);
        renderHighlight();
        return;
      }
    }
    if ((e.key === ")" || e.key === "]" || e.key === "}") && !e.ctrlKey && !e.metaKey && !e.altKey && start === end && val[start] === e.key) {
      e.preventDefault();
      textarea.setSelectionRange(start + 1, start + 1);
    }
  });

  cleanup.addListener(doc, "mousedown", ev => {
    const t = ev.target as Node;
    if (!langMenu.hidden && !langWrap.contains(t)) closeLangMenu();
    if (!acMenu.hidden && !acMenu.contains(t) && t !== textarea) hideAutocomplete();
  }, true);

  cleanup.addListener(win, "keydown", ev => {
    if (!openState) return;
    const e = ev as KeyboardEvent;
    if (e.key !== "Escape") return;
    if (acState) {
      e.preventDefault();
      e.stopPropagation();
      hideAutocomplete();
      return;
    }
    if (!langMenu.hidden) {
      e.preventDefault();
      e.stopPropagation();
      closeLangMenu();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    close();
  }, true);

  // Header drag & bottom-right resize
  cleanup.addListener(header, "mousedown", ev => {
    const e = ev as MouseEvent;
    if (e.button !== 0 || (e.target as Element)?.closest?.("button, input, .zsn-cp-lang-menu")) return;
    e.preventDefault();
    const r = palette.getBoundingClientRect();
    dragMode = "move";
    hasCustomPosition = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartLeft = r.left;
    dragStartTop = r.top;
    palette.classList.add("zsn-dragging");
  });
  cleanup.addListener(resizeGrip, "mousedown", ev => {
    const e = ev as MouseEvent;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const r = palette.getBoundingClientRect();
    dragMode = "resize";
    hasCustomPosition = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartLeft = r.left;
    dragStartTop = r.top;
    dragStartW = r.width;
    dragStartH = r.height;
    palette.classList.add("zsn-dragging");
  });
  cleanup.addListener(win, "mousemove", ev => {
    if (!dragMode) return;
    const e = ev as MouseEvent;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (dragMode === "move") clampRect(dragStartLeft + dx, dragStartTop + dy);
    else clampRect(dragStartLeft, dragStartTop, dragStartW + dx, dragStartH + dy);
  });
  const stopDrag = () => {
    if (!dragMode) return;
    dragMode = null;
    palette.classList.remove("zsn-dragging");
  };
  cleanup.addListener(win, "mouseup", stopDrag);
  cleanup.addListener(win, "blur", stopDrag);
  cleanup.addListener(win, "resize", () => {
    if (!openState) return;
    clampRect(
      Number.parseFloat(palette.style.left) || 260,
      Number.parseFloat(palette.style.top) || 96
    );
  });

  syncModeUI();
  renderHighlight();

  return {
    toggle(anchorRect) {
      if (openState && !editSession) close();
      else open(anchorRect);
    },
    open,
    openEdit,
    close,
    isOpen: () => openState,
    syncConfig(opts) {
      if (opts.defaultLanguage !== undefined) {
        defaultLanguage = opts.defaultLanguage || "auto";
        savedLang = defaultLanguage;
        if (!editSession && !textarea.value.trim()) selectedLang = defaultLanguage;
      }
      if (opts.autocomplete !== undefined) {
        autocompleteEnabled = opts.autocomplete;
        if (!autocompleteEnabled) hideAutocomplete();
      }
      renderHighlight();
    },
    destroy() {
      close();
      cleanup.runAll();
    },
  };
}
