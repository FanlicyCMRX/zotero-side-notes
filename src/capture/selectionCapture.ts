import type { CapturePayload, CleanupHandle } from "../types";
import { HTML_NS } from "../utils";

export function elementOf(node: Node | null) {
  return node?.nodeType === 1 ? node as Element : node?.parentElement;
}

export function cloneRangePreservingMath(range: Range, doc: Document):
    { html: string; text: string; rect: DOMRect | null } {
  const r = range.cloneRange();
  const math = ".katex-display, .katex, math-display, math-inline, span.math, pre.math, [data-latex]";
  function wrapper(node: Node) {
    let el = elementOf(node)?.closest(math);
    // Display KaTeX nests a .katex inside .katex-display.
    while (el?.parentElement?.matches(math)) el = el.parentElement;
    return el;
  }
  const start = wrapper(r.startContainer);
  const end = wrapper(r.endContainer);
  if (start) r.setStartBefore(start);
  if (end) r.setEndAfter(end);
  const create = (tag: string) => doc.createElementNS(HTML_NS, tag);
  const box = create("div");
  box.append(r.cloneContents());
  box.querySelectorAll(".zsn-gpt-insert-btn,.zsn-gpt-floating-bar,.gpt-latex-copy,.code-copy-btn,.gpt-html-copy")
    .forEach(el => el.remove());
  const context = elementOf(r.commonAncestorContainer);
  const text = r.toString();
  function wrap(tag: string) {
    const el = create(tag);
    el.append(...Array.from(box.childNodes));
    box.append(el);
  }
  const heading = context?.closest("h1,h2,h3,h4,h5,h6");
  if (context?.closest("pre") && !box.querySelector("pre")) {
    if (!box.querySelector("code")) wrap("code");
    wrap("pre");
  } else if (context?.closest("code") && !box.querySelector("code")) {
    wrap("code");
  } else if (box.querySelector(":scope > li")) {
    wrap(context?.closest("ol,ul")?.localName || "ul");
  } else if (!context?.closest("li") && heading &&
             text.trim().length >= (heading.textContent || "").trim().length * 0.8) {
    wrap(heading.localName);
  }
  return { html: box.innerHTML, text, rect: range.getBoundingClientRect?.() ?? null };
}

export function captureSelection(doc: Document): CapturePayload | null {
  const pane = doc.getElementById("zotero-context-pane");
  if (!pane) return null;
  function read(root: Element): CapturePayload | null {
    const current = root.ownerDocument;
    const active = current.activeElement;
    const frames = [...root.querySelectorAll<HTMLIFrameElement>("iframe,browser")];
    frames.sort((a, b) => Number(b === active) - Number(a === active));
    for (const frame of frames) {
      if (active !== frame && current.getSelection()?.isCollapsed === false) continue;
      try {
        const nested = frame.contentDocument?.documentElement;
        const result = nested && read(nested);
        if (result) return result;
      } catch { /* Inaccessible remote frame. */ }
    }
    const selection = current.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const parts = [];
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      if (!root.contains(range.commonAncestorContainer)) return null;
      parts.push(cloneRangePreservingMath(range, current));
    }
    return { source: "selection", sourceLabel: "右侧选区", rawHtml: parts.map(p => p.html).join(""),
      rawMarkdown: parts.map(p => p.text).join("\n") };
  }
  return read(pane);
}

export function bindShortcuts(win: Window, cleanup: CleanupHandle, enabled: () => boolean,
                              capture: () => void, toggle: () => void) {
  cleanup.addListener(win, "keydown", event => {
    const e = event as KeyboardEvent;
    if (!enabled() || e.repeat || !e.shiftKey || e.metaKey) return;
    const key = e.key.toLowerCase();
    const action = e.ctrlKey && !e.altKey && key === "i" ? capture :
      e.altKey && !e.ctrlKey && key === "n" ? toggle : null;
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  }, true);
}
