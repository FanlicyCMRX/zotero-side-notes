import type { CleanupManager } from "../lifecycle/cleanupManager";
import { normalizeMathLatex } from "../ui/mathCatalog";

const blocks = "p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th";
const wrappers = "strong,em,span,a,u,s,sub,sup,mark";
const artifacts = "img.ProseMirror-separator,br.ProseMirror-trailingBreak";
const invisible = /^[\u200B\uFEFF]*$/;

function asElement(target: EventTarget | null): Element | null {
  const node = target as Node | null;
  return node?.nodeType === 1 ? node as Element : node?.parentElement ?? null;
}

export function findMathNode(target: EventTarget | null, root: Element): Element | null {
  const math = asElement(target)?.closest("math-inline,math-display");
  return math && root.contains(math) ? math : null;
}

export function isNativeMathEditing(math: Element, doc: Document, target?: EventTarget | null): boolean {
  if (!math.classList.contains("ProseMirror-selectednode")) return false;
  const src = math.querySelector(".math-src");
  return !!src && (src.contains(doc.activeElement) || src.contains(doc.getSelection()?.anchorNode ?? null)
    || (!!(target as Node)?.nodeType && src.contains(target as Node)));
}

export function readMathLatex(math: Element): string | null {
  const src = math.querySelector(".math-src");
  if (src && isNativeMathEditing(math, math.ownerDocument)) return normalizeMathLatex(src.textContent ?? "");
  const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
  for (const value of [tex, src?.textContent, math.getAttribute("data-latex")]) {
    if (value?.trim()) return normalizeMathLatex(value);
  }
  return src || tex != null || math.hasAttribute("data-latex") ? "" : null;
}

export function findMathBeforeCaret(root: Element, range: Range): {
  math: Element; currentBlock: Element | null; zwspNodes: Text[];
} | null {
  const start = range.startContainer;
  if (!range.collapsed || !root.contains(start) || asElement(start)?.closest(".math-src,math-inline,math-display")) return null;
  const zwspNodes: Text[] = [];
  let parent: Element | null;
  let prev: Node | null;
  if (start.nodeType === 3) {
    const text = start as Text;
    if (!invisible.test(text.data.slice(0, range.startOffset))) return null;
    if (range.startOffset) zwspNodes.push(text);
    parent = text.parentElement;
    prev = text.previousSibling;
  } else if (start.nodeType === 1) {
    parent = start as Element;
    prev = parent.childNodes[range.startOffset - 1] ?? null;
  } else return null;

  function skip(node: Node | null) {
    while (node) {
      if (node.nodeType === 3 && invisible.test((node as Text).data)) zwspNodes.push(node as Text);
      else if (node.nodeType !== 1 || !(node as Element).matches(artifacts)) break;
      node = node.previousSibling;
    }
    return node;
  }

  while (parent && root.contains(parent)) {
    prev = skip(prev);
    if (prev) return (prev as Element).localName === "math-inline"
      ? { math: prev as Element, currentBlock: null, zwspNodes } : null;
    if (parent === root) break;
    if (parent.matches(blocks)) {
      const sibling = skip(parent.previousSibling);
      return (sibling as Element | null)?.localName === "math-display"
        ? { math: sibling as Element, currentBlock: parent, zwspNodes } : null;
    }
    if (!parent.matches(wrappers)) break;
    prev = parent.previousSibling;
    parent = parent.parentElement;
  }
  return null;
}

export function canChangeMathDisplayMode(math: Element, root: Element): boolean {
  if (!math.parentNode || !root.contains(math.parentNode)) return false;
  if (math.localName === "math-display") return true;
  const p = math.closest("p");
  if (!p || p.parentNode !== root) return false;
  return !Array.from(p.querySelectorAll("math-inline,[data-annotation],[data-citation],img:not(.ProseMirror-separator)"))
    .some(node => !math.contains(node));
}

function selectCaret(doc: Document, win: Window, range: Range) {
  range.collapse(true);
  const selection = win.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
  const event = doc.createEvent("Event");
  event.initEvent("selectionchange", false, false);
  doc.dispatchEvent(event);
}

function adjacentCaret(doc: Document, node: Element, display: boolean, after: boolean) {
  const range = doc.createRange();
  const next = node.nextElementSibling;
  const prior = node.previousElementSibling;
  if (display && next?.matches(blocks)) range.setStart(next, 0);
  else if (display && node.localName === "math-display" && prior?.matches(blocks)) {
    range.selectNodeContents(prior);
    range.collapse(false);
  } else if (after) range.setStartAfter(node);
  else range.setStartBefore(node);
  return range;
}

export function replaceMathNodeInDom(
  doc: Document, win: Window, root: Element, math: Element, latex: string, displayMode: boolean
): { ok: boolean; reason?: string } {
  const body = normalizeMathLatex(latex);
  if (!body) return { ok: false, reason: "请输入公式内容" };
  const wasDisplay = math.localName === "math-display";
  if (!root.contains(math) || (wasDisplay !== displayMode && !canChangeMathDisplayMode(math, root))) {
    return { ok: false, reason: "当前位置暂不支持转换为块级公式" };
  }
  const replacement = doc.createElement(displayMode ? "pre" : "span");
  replacement.className = "math";
  const delimiter = displayMode ? "$$" : "$";
  replacement.textContent = delimiter + body + delimiter;
  if (wasDisplay === displayMode) math.replaceWith(replacement);
  else if (!displayMode) {
    const p = doc.createElement("p");
    p.appendChild(replacement);
    math.replaceWith(p);
  } else {
    const paragraph = math.closest("p")!;
    const fragment = doc.createDocumentFragment();
    // Clone both sides off-document so ProseMirror observes a single replacement.
    for (const left of [true, false]) {
      const side = paragraph.cloneNode(false) as Element;
      const range = doc.createRange();
      range.selectNodeContents(paragraph);
      if (left) range.setEndBefore(math);
      else range.setStartAfter(math);
      side.appendChild(range.cloneContents());
      for (const artifact of side.querySelectorAll(artifacts)) artifact.remove();
      if (!invisible.test(side.textContent ?? "") || side.querySelector("br")) fragment.appendChild(side);
      if (left) fragment.appendChild(replacement);
    }
    paragraph.replaceWith(fragment);
  }
  selectCaret(doc, win, adjacentCaret(doc, replacement, displayMode, true));
  return { ok: true };
}

interface InteractionOptions {
  iframeWin: Window;
  iframeDoc: Document;
  scope: CleanupManager;
  isReadOnly: () => boolean;
  getFrameRect: () => DOMRect | null;
  onRequestEdit: (math: Element, latex: string, displayMode: boolean, anchorRect: DOMRect) => void;
}

function modified(e: MouseEvent | KeyboardEvent) {
  return e.shiftKey || e.ctrlKey || e.metaKey || e.altKey;
}

function consume(e: Event) {
  e.preventDefault();
  e.stopImmediatePropagation();
}

export function attachMathNodeInteraction(opts: InteractionOptions) {
  const { iframeWin: win, iframeDoc: doc, scope } = opts;
  const root = () => doc.querySelector<HTMLElement>(".ProseMirror");
  const mouse = (event: Event) => {
    const e = event as MouseEvent;
    if (e.button !== 0 || modified(e) || (e.type === "dblclick" && opts.isReadOnly())) return;
    const editor = root();
    if (!editor) return;
    const math = findMathNode(e.target, editor);
    if (!math || isNativeMathEditing(math, doc, e.target)) return;
    consume(e);
    const display = math.localName === "math-display";
    if (e.type === "mousedown" && e.detail === 1) {
      const rect = math.getBoundingClientRect();
      editor.focus();
      selectCaret(doc, win, adjacentCaret(doc, math, display, e.clientX >= rect.left + rect.width / 2));
    } else if (e.type === "dblclick") {
      const latex = readMathLatex(math);
      if (latex === null) return;
      const rect = math.getBoundingClientRect();
      const frame = opts.getFrameRect();
      const x = rect.left + (frame?.left ?? 0);
      const y = rect.top + (frame?.top ?? 0);
      const { width, height } = rect;
      opts.onRequestEdit(math, latex, display, {
        x, y, left: x, top: y, right: x + width, bottom: y + height, width, height,
        toJSON: () => ({ x, y, width, height }),
      });
    }
  };
  for (const name of ["mousedown", "click", "dblclick"]) scope.addListener(win, name, mouse, true);

  let backspaceHoldLocked = false;
  scope.addListener(win, "keydown", event => {
    const e = event as KeyboardEvent;
    if (e.key !== "Backspace" || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        modified(e) || opts.isReadOnly() || asElement(e.target)?.closest(".math-src")) return;
    if (e.repeat && backspaceHoldLocked) return consume(e);
    const editor = root();
    const selection = win.getSelection();
    if (!editor || !selection?.rangeCount || !selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const hit = findMathBeforeCaret(editor, range);
    if (!hit) return;
    consume(e);
    backspaceHoldLocked = true;
    const { math, currentBlock, zwspNodes } = hit;
    const caret = doc.createRange();
    if (currentBlock) caret.setStart(currentBlock, 0);
    else caret.setStartBefore(math);
    caret.collapse(true);
    const start = range.startContainer;
    const offset = range.startOffset;
    math.remove();
    for (const text of zwspNodes) {
      if (text === start && offset < text.length) text.deleteData(0, offset);
      else text.remove();
    }
    selectCaret(doc, win, caret);
  }, true);
  scope.addListener(win, "keyup", e => {
    if ((e as KeyboardEvent).key === "Backspace") backspaceHoldLocked = false;
  }, true);
  scope.addListener(win, "blur", () => { backspaceHoldLocked = false; }, true);
}
