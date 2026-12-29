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
type Span = { node: Element; start: number; end: number; leaf: boolean; slot?: number };
type Snapshot = { value: string; anchor: number; head: number };

function readSpan(node: Element): Span {
  const start = Number(node.getAttribute("data-zsn-start"));
  const end = Number(node.getAttribute("data-zsn-end"));
  const inner = node.getAttribute("data-zsn-inner-start");
  const empty = inner !== null && inner === node.getAttribute("data-zsn-inner-end");
  return { node, start, end, leaf: node.getAttribute("data-zsn-leaf") === "1",
    slot: empty || node.hasAttribute("data-zsn-empty") ? Number(inner ?? start) : undefined };
}

// UTF-16 offsets match both MathML source spans and textarea selections.
function tokens(raw: string) {
  return raw.matchAll(/\\[a-zA-Z]+|\\.|\{\}|\[\]|\(\)|./gsu);
}

function deletion(raw: string, pos: number, backwards: boolean) {
  const index = backwards ? pos - 1 : pos;
  for (const match of tokens(raw)) {
    const start = match.index!, end = start + match[0].length;
    if (index >= start && index < end) return [start, end];
  }
  return [pos, pos];
}

function adjacent(stops: number[], pos: number, backwards: boolean) {
  return backwards ? stops.slice().reverse().find(n => n < pos) : stops.find(n => n > pos);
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
  add(bar, "span", "preview-hint", "点击公式任意处放置光标直接编辑 · 双击选中项");
  const actions = add(bar, "div", "preview-actions");
  const expand = add(actions, "button", "preview-act-btn", "↑ 扩选");
  const remove = add(actions, "button", "preview-act-btn zsn-danger", "⌫ 删除");
  expand.type = remove.type = "button";
  const stage = add(el, "div", "preview-stage");
  stage.tabIndex = 0;
  stage.setAttribute("role", "textbox");
  stage.setAttribute("aria-label", "可视化公式编辑区");
  // Gecko routes paste and Image Studio routes shortcuts to editable fields.
  // Keep the browser's own caret and native mutations out of the MathML.
  stage.contentEditable = "true";
  stage.spellcheck = false;
  if (stage.style) stage.style.caretColor = "transparent";
  const caret = createHtml(doc, "div", "zsn-mp-visual-caret");
  caret.setAttribute("aria-hidden", "true");
  caret.hidden = true;

  let visualStart: Snapshot | undefined;
  let visualActive = false;
  let raw = composer.value, anchor = 0, head = 0;
  let spans: Span[] = [], stops: number[] = [], slots: number[] = [];
  let active: Span | undefined;
  let moving: ReturnType<typeof setTimeout> | undefined;
  const undo: Snapshot[] = [], redo: Snapshot[] = [];
  const snapshot = () => ({ value: raw, anchor, head });
  const selStart = () => Math.min(anchor, head);
  const selEnd = () => Math.max(anchor, head);

  function render() {
    stage.textContent = "";
    const empty = !raw.trim();
    stage.classList.toggle("zsn-empty", empty);
    status.hidden = empty;
    if (empty) {
      status.textContent = "";
      stage.textContent = visualActive ? "" : "实时公式预览（输入或点击上方符号）";
    } else {
      const result = latexToInteractiveMathML(raw, opts.getDisplayMode?.() ?? true);
      status.className = "zsn-mp-preview-status " + (result.ok ? "zsn-ok" : "zsn-warn");
      status.textContent = result.ok ? "✓ 语法正常" : "⚠ " + result.warning;
      try {
        const Parser = opts.win?.DOMParser ?? doc.defaultView?.DOMParser;
        const xml = new Parser().parseFromString(result.mathml, "application/xml");
        if (xml.documentElement.localName !== "math" || xml.querySelector?.("parsererror")) {
          stage.textContent = raw;
        } else stage.appendChild(doc.importNode(xml.documentElement, true));
      } catch { stage.textContent = raw; }
    }
    stage.appendChild(caret);
    spans = Array.from(stage.querySelectorAll(mapped), readSpan);
    const boundaries = new Set<number>();
    slots = [];
    for (const { node, start, end, slot, leaf } of spans) {
      if (slot !== undefined) {
        // Empty MathML rows otherwise have no width for hit testing.
        const placeholder = node.localName === "mrow"
          ? node.appendChild(doc.createElementNS("http://www.w3.org/1998/Math/MathML", "mtext")) : node;
        placeholder.textContent = "□";
        slots.push(slot);
        boundaries.add(slot);
      } else if (leaf) {
        boundaries.add(start);
        boundaries.add(end);
      }
    }
    if (!boundaries.size) {
      for (const token of tokens(raw)) {
        boundaries.add(token.index!);
        if (token[0] === "{}") {
          slots.push(token.index! + 1);
          boundaries.add(token.index! + 1);
        }
      }
    }
    stops = [...boundaries.add(0).add(raw.length)].sort((a, b) => a - b);
    slots.sort((a, b) => a - b);
    active = undefined;
  }

  function containing(start: number, end: number, wider = false) {
    let best: Span | undefined;
    for (const span of spans) {
      if (span.start > start || span.end < end) continue;
      if (wider && span.start === start && span.end === end) continue;
      if (!best || span.end - span.start <= best.end - best.start) best = span;
    }
    return best;
  }

  function positionCaret() {
    if (caret.hidden || !caret.style) return;
    const box = stage.getBoundingClientRect?.();
    let rect = active?.node.getBoundingClientRect?.();
    if (!rect && raw.trim() && stage.firstChild?.nodeType === 3 && doc.createRange) {
      // The XML fallback displays plain LaTeX. Measure its text offset directly.
      const cursor = doc.createRange();
      cursor.setStart(stage.firstChild, head);
      cursor.collapse(true);
      rect = cursor.getBoundingClientRect?.();
    }
    const height = Math.max(16, rect?.height || 18);
    const width = rect?.width ?? 0;
    const left = rect && active
      ? (rect.left ?? 0) - (box?.left ?? 0) + (head === active.slot ? width / 2 : head >= active.end ? width : 0)
      : (box?.width ?? 0) / 2;
    const top = rect ? (rect.top ?? 0) - (box?.top ?? 0) : ((box?.height || height) - height) / 2;
    caret.style.left = (left + (stage.scrollLeft || 0)) + "px";
    caret.style.top = (top + (stage.scrollTop || 0)) + "px";
    caret.style.height = height + "px";
    if (stage.clientWidth && (left < 0 || left > stage.clientWidth - 2)) {
      stage.scrollLeft += left < 0 ? left : left - stage.clientWidth + 2;
    }
    if (stage.clientHeight && (top < 0 || top + height > stage.clientHeight)) {
      stage.scrollTop += top < 0 ? top : top + height - stage.clientHeight;
    }
  }

  function paint(preferred?: Span) {
    const start = selStart(), end = selEnd();
    const selected = visualActive && start < end;
    el.classList.toggle("zsn-has-caret", visualActive);
    stage.classList.toggle("zsn-has-caret", visualActive);
    actions.hidden = !selected;
    expand.disabled = !selected || !containing(start, end, true);
    active?.node.classList.remove("zsn-mp-node-active");
    active = preferred ?? (start === end ? spans.find(s => s.slot === head)
      ?? spans.find(s => s.leaf && s.start === head) ?? spans.find(s => s.leaf && s.end === head) : undefined)
      ?? containing(start, end);
    active?.node.classList.add("zsn-mp-node-active");
    const exact = active?.start === start && active.end === end;
    for (const span of spans) {
      span.node.classList.toggle("zsn-mp-node-selected", selected && (exact ? span === active :
        span.start >= start && span.end <= end && (span.leaf || span.slot !== undefined)));
    }
    caret.hidden = !visualActive || selected;
    clearTimeout(moving);
    caret.classList.toggle("zsn-mp-caret-moving", !caret.hidden);
    if (!caret.hidden) {
      positionCaret();
      moving = setTimeout(() => caret.classList.remove("zsn-mp-caret-moving"), 160);
    }
  }

  function readSelection() {
    const start = Math.min(raw.length, composer.selectionStart ?? raw.length);
    const end = Math.min(raw.length, composer.selectionEnd ?? start);
    [anchor, head] = composer.selectionDirection === "backward" ? [end, start] : [start, end];
  }

  function update() {
    if (raw !== composer.value) {
      // A different draft or edit session must not inherit the previous undo stack.
      undo.length = redo.length = 0;
      raw = composer.value;
    }
    readSelection();
    render();
    paint();
  }

  function select(from: number, to = from, preferred?: Span) {
    anchor = from;
    head = to;
    composer.setSelectionRange?.(selStart(), selEnd(), head < anchor ? "backward" : "forward");
    paint(preferred);
  }

  function remember() {
    undo.push(snapshot());
    if (undo.length > 100) undo.shift();
    redo.length = 0;
  }

  function restore(next: Snapshot) {
    composer.value = next.value;
    raw = composer.value;
    render();
    select(next.anchor, next.head);
    opts.onComposerChange?.();
  }

  function replace(text: string, start = selStart(), end = selEnd()) {
    if (!text && start === end) return;
    remember();
    const pos = start + text.length;
    restore({ value: raw.slice(0, start) + text + raw.slice(end), anchor: pos, head: pos });
  }

  function history(e: KeyboardEvent) {
    const key = e.key.toLowerCase();
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !["z", "y"].includes(key)) return false;
    const forward = key === "y" || e.shiftKey;
    const next = (forward ? redo : undo).pop();
    if (next) {
      (forward ? undo : redo).push(snapshot());
      restore(next);
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  function activate() {
    if (visualActive) return;
    visualActive = true;
    readSelection();
    visualStart = snapshot();
    if (!raw.trim()) render();
    paint();
  }

  function closeInlineEditor(revert = false) {
    if (!visualActive) return;
    visualActive = false;
    const original = visualStart;
    visualStart = undefined;
    if (revert && original && original.value !== raw) {
      remember();
      restore(original);
      return;
    }
    if (!raw.trim()) render();
    paint();
  }

  function applyTemplate(template: string) {
    if (!visualActive && doc.activeElement !== stage) return false;
    activate();
    const next = applyMathTemplate(raw, selStart(), selEnd(), template);
    remember();
    restore({ value: next.value, anchor: next.selectionStart, head: next.selectionEnd });
    stage.focus();
    return true;
  }

  function target(e: Event) {
    const element = e.target as Element | null;
    const node = element?.closest?.('[data-zsn-leaf="1"]') ?? element?.closest?.(mapped);
    return spans.find(span => span.node === node);
  }

  cleanup.addListener(stage, "mouseover", e => {
    const hit = target(e);
    if (!hit) return;
    hit.node.classList.add("zsn-mp-node-hover");
    hit.node.setAttribute("title", raw.slice(hit.start, hit.end));
  });
  cleanup.addListener(stage, "mouseout", e => target(e)?.node.classList.remove("zsn-mp-node-hover"));
  cleanup.addListener(stage, "focus", activate);
  cleanup.addListener(stage, "blur", () => closeInlineEditor());
  for (const node of [stage, expand, remove]) {
    cleanup.addListener(node, "mousedown", e => {
      if ((e as MouseEvent).button === 0) e.preventDefault();
    });
  }
  cleanup.addListener(stage, "click", event => {
    const hit = target(event);
    const x = (event as MouseEvent).clientX;
    const rect = (hit ?? spans[0])?.node.getBoundingClientRect?.();
    const left = rect && x < rect.left + (hit ? rect.width / 2 : 0);
    const pos = hit ? hit.slot ?? (left ? hit.start : hit.end) : left ? 0 : raw.length;
    stage.focus();
    activate();
    select(pos, pos, hit);
  });
  cleanup.addListener(stage, "dblclick", event => {
    const hit = target(event);
    if (!hit) return;
    event.preventDefault();
    stage.focus();
    activate();
    select(hit.start, hit.end, hit);
  });
  cleanup.addListener(expand, "click", () => {
    const parent = containing(selStart(), selEnd(), true);
    if (parent) select(parent.start, parent.end, parent);
  });
  cleanup.addListener(remove, "click", () => replace(""));

  cleanup.addListener(stage, "keydown", event => {
    const e = event as KeyboardEvent;
    if (e.isComposing || e.keyCode === 229 || !visualActive || history(e)) return;
    const { key, shiftKey } = e;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const start = selStart(), end = selEnd();
    if (key === "Escape") {
      if (start === end) {
        closeInlineEditor();
        stage.blur?.();
        return;
      }
      select(head);
    } else if (key === "Tab") {
      const pos = shiftKey ? start : end;
      const next = adjacent(slots, pos, shiftKey) ?? adjacent(stops, pos, shiftKey);
      if (next === undefined) return;
      select(next);
    } else if (["Home", "End", "ArrowLeft", "ArrowRight"].includes(key)) {
      const left = key === "ArrowLeft";
      const pos = key === "Home" ? 0 : key === "End" ? raw.length :
        !shiftKey && start !== end ? (left ? start : end) : adjacent(stops, head, left) ?? head;
      select(shiftKey ? anchor : pos, pos);
    } else if (key === "Backspace" || key === "Delete") {
      const [from, to] = start < end ? [start, end] : deletion(raw, head, key === "Backspace");
      replace("", from, to);
    } else if (Array.from(key).length === 1) {
      replace(key);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  cleanup.addListener(stage, "beforeinput", event => event.preventDefault());
  cleanup.addListener(stage, "compositionend", event => {
    const text = (event as CompositionEvent).data;
    if (visualActive && text) replace(text);
    else update();
  });
  cleanup.addListener(stage, "paste", event => {
    const data = (event as ClipboardEvent).clipboardData;
    if (!visualActive || !data || Array.from(data.files ?? []).some(f => f.type.startsWith("image/")) ||
        Array.from(data.items ?? []).some(item => item.type.startsWith("image/"))) return;
    const text = data.getData?.("text/plain");
    if (!text) return;
    event.preventDefault();
    replace(text.replace(/\r\n?/g, "\n"));
  });

  cleanup.addListener(composer, "beforeinput", readSelection);
  cleanup.addListener(composer, "input", () => {
    if (raw !== composer.value) remember();
    raw = composer.value;
    visualActive = false;
    visualStart = undefined;
    update();
  });
  cleanup.addListener(composer, "keydown", event => {
    const e = event as KeyboardEvent;
    if (!e.isComposing && e.keyCode !== 229) history(e);
  });
  for (const type of ["focus", "keyup", "mouseup", "select", "selectionchange"]) {
    cleanup.addListener(composer, type, () => {
      if (doc.activeElement === composer) closeInlineEditor();
      if (visualActive || raw !== composer.value) return;
      readSelection();
      paint();
    });
  }
  if (opts.win?.ResizeObserver) {
    const observer = new opts.win.ResizeObserver(positionCaret);
    observer.observe(stage);
    cleanup.addObserver(observer);
  }
  update();
  return {
    el, update, closeInlineEditor, isInlineEditing: () => visualActive, applyTemplate,
    destroy() {
      cleanup.runAll();
      visualActive = false;
      clearTimeout(moving);
      el.remove();
    },
  };
}
