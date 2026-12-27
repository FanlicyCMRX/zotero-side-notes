import type { CleanupManager } from "../lifecycle/cleanupManager";
import { findMathNode, readMathLatex } from "./mathNodeInteraction";
import { buildWordFormulaHtml, escapeXml, mathmlNodeToOmml, OMML_NAMESPACE } from "./mathmlToOmml";

const artifacts = [
  ".ProseMirror-separator", ".ProseMirror-trailingBreak", ".zsn-code-overlay-bar",
  ".zsn-img-overlay", ".zsn-img-popover", ".zsn-staged-layer", ".zsn-anchor-flash-layer",
].join(",");

const htmlStart = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" ' +
  `xmlns:m="${OMML_NAMESPACE}" xmlns="http://www.w3.org/TR/REC-html40">` +
  '<head><meta charset="utf-8"></head><body><!--StartFragment-->';
const htmlEnd = "<!--EndFragment--></body></html>";
const mathSelector = "math-inline,math-display";

function inSource(node: Node) {
  return (node.nodeType === 1 ? node as Element : node.parentElement)?.closest(".math-src");
}

// Lift the display node out of its paragraph, splitting any inline wrappers
// along the way. Only the detached copy is modified.
function splitParagraph(formula: Element) {
  const paragraph = formula.closest("p");
  if (!paragraph) return;
  while (formula.parentElement) {
    const parent = formula.parentElement;
    const after = parent.cloneNode(false) as Element;
    while (formula.nextSibling) after.appendChild(formula.nextSibling);
    parent.after(formula);
    if (after.hasChildNodes()) formula.after(after);
    if (!parent.hasChildNodes()) parent.remove();
    if (parent === paragraph) break;
  }
}

const blocks = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "pre", "tr", "math-display"]);

function plainText(root: Element, sources: Map<Element, string>): string {
  // Defer block endings so a selection ending in a paragraph has no
  // synthetic trailing newline. Explicit line breaks are always preserved.
  let result = "";
  let pendingBreak = false;
  function write(value: string) {
    if (pendingBreak) result += "\n";
    pendingBreak = false;
    result += value;
  }
  function visit(node: Node) {
    if (node.nodeType === 3) {
      write((node.textContent ?? "").replace(/[\u200B\uFEFF]/g, ""));
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.localName;
    if (tag === "br") return write("\n");
    const block = blocks.has(tag);
    if (block && result && !result.endsWith("\n")) pendingBreak = true;
    if (sources.has(el)) write(sources.get(el)!);
    else {
      if (tag === "p" && !el.hasChildNodes()) write("");
      for (const child of el.childNodes) visit(child);
    }
    if (block) pendingBreak = true;
    if ((tag === "td" || tag === "th") && el.nextElementSibling) {
      pendingBreak = false;
      write("\t");
    }
  }
  for (const child of root.childNodes) visit(child);
  return result;
}

export function buildWordClipboardPayload(doc: Document, root: Element, range: Range):
  { html: string; text: string; formulaCount: number } | null {
  const { startContainer, endContainer } = range;
  if (range.collapsed || !root.contains(startContainer) || !root.contains(endContainer) ||
      inSource(startContainer) || inSource(endContainer)) return null;

  const start = findMathNode(startContainer, root);
  const end = findMathNode(endContainer, root);
  // Skip cloning altogether for ordinary text and formula-free blocks.
  const common = range.commonAncestorContainer;
  if (!start && !end && common && (common.nodeType !== 1 || !(common as Element).querySelector(mathSelector))) return null;
  const copy = range.cloneRange();
  if (start) copy.setStartBefore(start);
  if (end) copy.setEndAfter(end);

  const scratch = doc.createElement("div");
  scratch.appendChild(copy.cloneContents());
  for (const ui of scratch.querySelectorAll(artifacts)) ui.remove();
  const formulas = Array.from(scratch.querySelectorAll(mathSelector));
  if (!formulas.length) return null;

  const sources = new Map<Element, string>();
  const fragments: string[] = [];
  for (const formula of formulas) {
    const display = formula.localName === "math-display";
    const math = formula.querySelector("math");
    const latex = readMathLatex(formula) || formula.querySelector(".katex-error")?.textContent ||
      math?.querySelector("semantics > :first-child")?.textContent || math?.textContent || "";
    const omml = math ? mathmlNodeToOmml(math, { display }) :
      `<m:oMath xmlns:m="${OMML_NAMESPACE}"><m:r><m:t>${escapeXml(latex)}</m:t></m:r></m:oMath>`;
    if (display) splitParagraph(formula);
    const dollars = display ? "$$" : "$";
    sources.set(formula, dollars + latex + dollars);
    fragments.push(buildWordFormulaHtml(omml, latex, display));
  }
  const text = plainText(scratch, sources);

  // Serialize the browser's HTML first. Inject Office markup in a single
  // callback pass, so neither the HTML serializer nor $-patterns alter it.
  const prefix = `ZSN_MATH_${Math.random().toString(36).slice(2)}_`;
  formulas.forEach((formula, index) => formula.replaceWith(doc.createTextNode(prefix + index + "_END")));
  const markers = new RegExp(prefix + "(\\d+)_END", "g");
  const html = scratch.innerHTML.replace(markers, (_, index) => fragments[Number(index)]);
  return { html: htmlStart + html + htmlEnd, text, formulaCount: formulas.length };
}

export function attachWordMathClipboard(opts: {
  iframeWin: Window; iframeDoc: Document; scope: CleanupManager; isEnabled: () => boolean;
}): void {
  const { iframeWin, iframeDoc, scope } = opts;
  scope.addListener(iframeWin, "copy", event => {
    try {
      const data = (event as ClipboardEvent).clipboardData;
      if (!data || !opts.isEnabled()) return;
      const selection = iframeWin.getSelection();
      const root = iframeDoc.querySelector(".ProseMirror");
      if (!root || selection?.rangeCount !== 1) return;
      const payload = buildWordClipboardPayload(iframeDoc, root, selection.getRangeAt(0));
      if (!payload) return;
      data.setData("text/html", payload.html);
      data.setData("text/plain", payload.text);
      event.preventDefault();
      event.stopImmediatePropagation();
    } catch {
      // A stale iframe, invalid range or unavailable clipboard leaves native copy in charge.
    }
  }, true);
}
