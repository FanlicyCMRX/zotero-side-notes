import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml } from "../utils";
import { applyMathTemplate } from "./mathCatalog";
import { latexToInteractiveMathML } from "../image/formula";

export interface InteractiveMathPreviewOptions {
  doc: Document;
  win: any;
  composer: HTMLTextAreaElement;
  getDisplayMode?: () => boolean;
  compact?: boolean;
  onComposerChange?: () => void;
}

export interface InteractiveMathPreviewHandle {
  el: HTMLElement;
  update: () => void;
  closeInlineEditor: (revert?: boolean) => void;
  isInlineEditing: () => boolean;
  applyTemplate: (template: string) => boolean;
  destroy: () => void;
}

const mapped = "[data-zsn-start]";
function range(node: Element, inner = false) {
  const prefix = inner && node.hasAttribute("data-zsn-inner-start") ? "data-zsn-inner-" : "data-zsn-";
  return { start: Number(node.getAttribute(prefix + "start")), end: Number(node.getAttribute(prefix + "end")) };
}

export function createInteractiveMathPreview(opts: InteractiveMathPreviewOptions): InteractiveMathPreviewHandle {
  const { doc, composer } = opts;
  const cleanup = new CleanupManager();
  const el = createHtml(doc, "div", "zsn-mp-preview-card" + (opts.compact ? " zsn-compact" : ""));
  function add<K extends keyof HTMLElementTagNameMap>(host: HTMLElement, tag: K, cls: string, text = "") {
    const child = createHtml(doc, tag, "zsn-mp-" + cls);
    child.textContent = text;
    return host.appendChild(child);
  }
  const bar = add(el, "div", "preview-bar");
  add(bar, "span", "preview-label", "公式预览");
  const status = add(bar, "span", "preview-status");
  add(bar, "span", "preview-hint", "点击公式项直接修改");
  const stage = add(el, "div", "preview-stage");
  const editor = add(el, "div", "inline-editor");
  editor.hidden = true;
  const label = add(editor, "span", "inline-tag", "修改选中项");
  const input = add(editor, "input", "inline-input");
  input.type = "text";
  input.setAttribute("spellcheck", "false");
  input.placeholder = "输入 LaTeX 片段…";
  function button(text: string, title: string, cls = "") {
    const btn = add(editor, "button", "inline-btn" + cls, text);
    btn.type = "button";
    btn.title = title;
    return btn;
  }
  const expand = button("↑", "扩大到上一级结构");
  const remove = button("⌫", "删除此项", " zsn-danger");
  const done = button("✓", "完成修改 (Enter)", " zsn-done");

  let original = "", rendered = "";
  let editStart = 0, editEnd = 0;
  let outer = { start: 0, end: 0 };
  let active: Element | null = null;
  const isInlineEditing = () => !editor.hidden;

  function wider(node: Element | null, start: number, end: number) {
    while (node) {
      const r = range(node, true);
      if (r.start <= start && r.end >= end && (r.start < start || r.end > end)) return node;
      node = node.parentElement?.closest(mapped) ?? null;
    }
    return null;
  }

  function highlight(node: Element | null) {
    active?.classList.remove("zsn-mp-node-active");
    active = node;
    active?.classList.add("zsn-mp-node-active");
    expand.disabled = !wider(active, editStart, editEnd);
  }

  function sync() {
    const editing = isInlineEditing();
    const start = editing ? editStart : composer.selectionStart;
    const end = editing ? editEnd : composer.selectionEnd;
    let exact: Element | null = null, containing: Element | null = null;
    // Descendants follow their parents in document order. Prefer an exact
    // outer match so a selected group survives edits to its contents.
    for (const node of stage.querySelectorAll(mapped)) {
      const r = range(node);
      if (editing && r.start === outer.start && r.end === outer.end) exact = node;
      if (r.start <= start && r.end >= end && (start < r.end || start === rendered.length || r.start === r.end)) {
        containing = node;
      }
    }
    highlight(exact ?? containing);
  }

  function update() {
    const raw = composer.value;
    if (rendered !== raw && isInlineEditing()) editor.hidden = true;
    rendered = raw;
    active = null;
    stage.textContent = "";
    const empty = !raw.trim();
    stage.classList.toggle("zsn-empty", empty);
    status.hidden = empty;
    expand.disabled = true;
    if (empty) {
      status.textContent = "";
      stage.textContent = "实时公式预览（输入或点击上方符号）";
      return;
    }
    const result = latexToInteractiveMathML(raw, opts.getDisplayMode?.() ?? true);
    status.className = "zsn-mp-preview-status " + (result.ok ? "zsn-ok" : "zsn-warn");
    status.textContent = result.ok ? "✓ 语法正常" : "⚠ " + result.warning;
    try {
      const Parser = opts.win?.DOMParser ?? doc.defaultView?.DOMParser;
      const xml = new Parser().parseFromString(result.mathml, "application/xml");
      if (xml.documentElement.localName !== "math" || xml.querySelector?.("parsererror")) {
        stage.textContent = raw;
        return;
      }
      stage.appendChild(doc.importNode(xml.documentElement, true));
    } catch {
      stage.textContent = raw;
      return;
    }
    sync();
  }

  function open(node: Element | null, expanding = false) {
    if (!expanding) original = composer.value;
    outer = node ? range(node) : { start: composer.value.length, end: composer.value.length };
    const edit = node ? range(node, true) : outer;
    editStart = edit.start;
    editEnd = edit.end;
    editor.hidden = false;
    label.textContent = expanding ? "已扩大选区" : node ? "修改选中项" : "新增末尾";
    input.value = composer.value.slice(editStart, editEnd);
    composer.setSelectionRange?.(editStart, editEnd);
    highlight(node);
    input.focus();
    input.select();
  }

  function closeInlineEditor(revert = false) {
    if (!isInlineEditing()) return;
    editor.hidden = true;
    highlight(null);
    if (revert) {
      composer.value = original;
      update();
      opts.onComposerChange?.();
    }
  }

  function splice() {
    if (!isInlineEditing()) return;
    const value = input.value;
    composer.value = composer.value.slice(0, editStart) + value + composer.value.slice(editEnd);
    outer.end += editStart + value.length - editEnd;
    editEnd = editStart + value.length;
    composer.setSelectionRange?.(editStart, editEnd);
    rendered = composer.value;
    update();
    opts.onComposerChange?.();
  }

  function applyTemplate(template: string) {
    if (!isInlineEditing()) return false;
    const result = applyMathTemplate(input.value, input.selectionStart!, input.selectionEnd!, template);
    input.value = result.value;
    splice();
    input.focus();
    input.setSelectionRange(result.selectionStart, result.selectionEnd);
    return true;
  }

  function target(e: Event) {
    const node = (e.target as Element)?.closest?.(mapped);
    return node && stage.contains(node) ? node : null;
  }
  cleanup.addListener(stage, "mouseover", e => {
    const node = target(e);
    if (!node) return;
    const { start, end } = range(node);
    node.classList.add("zsn-mp-node-hover");
    node.setAttribute("title", composer.value.slice(start, end));
  });
  cleanup.addListener(stage, "mouseout", e => target(e)?.classList.remove("zsn-mp-node-hover"));
  cleanup.addListener(stage, "click", e => open(target(e)));
  cleanup.addListener(stage, "dblclick", e => {
    const node = target(e);
    if (!node) return;
    const { start, end } = range(node, true);
    open(wider(node, start, end) ?? node);
  });
  cleanup.addListener(expand, "click", () => {
    const parent = wider(active, editStart, editEnd);
    if (parent) open(parent, true);
  });
  function finish(revert = false) {
    closeInlineEditor(revert);
    composer.focus();
  }
  cleanup.addListener(remove, "click", () => {
    input.value = "";
    splice();
    finish();
  });
  cleanup.addListener(done, "click", () => finish());
  cleanup.addListener(input, "input", splice);
  cleanup.addListener(input, "keydown", event => {
    const e = event as KeyboardEvent;
    if (e.isComposing || e.keyCode === 229 || !["Enter", "Escape", "Tab"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key !== "Tab") return finish(e.key === "Escape");
    const leaves = Array.from(stage.querySelectorAll('[data-zsn-leaf="1"]'));
    if (!leaves.length) return;
    const index = leaves.indexOf(active!);
    if (index >= 0) return open(leaves[(index + (e.shiftKey ? -1 : 1) + leaves.length) % leaves.length]);
    if (e.shiftKey) leaves.reverse();
    open(leaves.find(node => e.shiftKey ? range(node).end <= editStart : range(node).start >= editEnd) ?? leaves[0]);
  });
  cleanup.addListener(composer, "input", () => {
    closeInlineEditor();
    update();
  });
  for (const type of ["keyup", "mouseup", "select"]) {
    cleanup.addListener(composer, type, () => {
      if (doc.activeElement === composer) closeInlineEditor();
      sync();
    });
  }
  update();
  return {
    el, update, closeInlineEditor, isInlineEditing, applyTemplate,
    destroy() {
      closeInlineEditor();
      cleanup.runAll();
      el.remove();
    },
  };
}
