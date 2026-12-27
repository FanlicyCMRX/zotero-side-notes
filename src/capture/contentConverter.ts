/**
 * Pure content conversion helpers for Zotero Side Notes.
 *
 * Zero Node-only imports and zero required DOM globals: this module works
 * identically inside the Zotero runtime and in Node-based unit tests.
 */

import type { CapturePayload, ConvertOptions, ConvertedContent } from "../types";

const DEFAULT_MAX_LENGTH = 120000;
const PREVIEW_MAX_LENGTH = 80;

const ALLOWED_TAGS = new Set<string>([
  "p",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "a",
  "hr",
  "span",
  "div",
]);

const VOID_TAGS = new Set<string>(["br", "hr"]);

const NOISE_CLASS_PATTERN = /gpt-latex-copy|code-copy-btn|zsn-gpt-insert-btn|gpt-html-copy/i;

const REMOVE_WITH_CONTENT = new Set<string>([
  "script",
  "style",
  "iframe",
  "object",
  "form",
  "textarea",
  "svg",
]);

const REMOVE_TAG_ONLY = new Set<string>(["input", "embed"]);

/* -------------------------------------------------------------------------- */
/* Basic escaping / entity helpers                                            */
/* -------------------------------------------------------------------------- */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (match: string, entity: string): string => {
      if (entity.charAt(0) === "#") {
        const isHex = entity.charAt(1).toLowerCase() === "x";
        const codePoint = isHex
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) {
          return match;
        }
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      const decoded = NAMED_ENTITIES[entity.toLowerCase()];
      return decoded !== undefined ? decoded : match;
    }
  );
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.length === 0) return false;
  const compact = trimmed.replace(/[\u0000-\u0020\u007f]+/g, "").toLowerCase();
  return (
    compact.startsWith("http://") ||
    compact.startsWith("https://") ||
    compact.startsWith("zotero://") ||
    compact.startsWith("mailto:")
  );
}

/* -------------------------------------------------------------------------- */
/* Lightweight tag scanner (no DOM dependency)                                */
/* -------------------------------------------------------------------------- */

interface HtmlTagToken {
  start: number;
  end: number;
  isClosing: boolean;
  isSelfClosing: boolean;
  name: string;
  attrs: string;
}

function findTagEnd(html: string, tagStart: number): number {
  let quote: string | null = null;
  for (let i = tagStart + 1; i < html.length; i++) {
    const ch = html.charAt(i);
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i + 1;
    }
  }
  return -1;
}

function scanNextTag(html: string, from: number): HtmlTagToken | null {
  let searchFrom = from;
  while (searchFrom < html.length) {
    const start = html.indexOf("<", searchFrom);
    if (start === -1) return null;

    if (html.startsWith("<!--", start)) {
      const commentEnd = html.indexOf("-->", start + 4);
      const end = commentEnd === -1 ? html.length : commentEnd + 3;
      return {
        start,
        end,
        isClosing: false,
        isSelfClosing: false,
        name: "!--",
        attrs: "",
      };
    }

    const next = html.charAt(start + 1);
    if (next === "/") {
      const end = html.indexOf(">", start + 2);
      if (end === -1) return null;
      const raw = html.slice(start, end + 1);
      const nameMatch = /^<\s*\/\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(raw);
      if (!nameMatch) {
        searchFrom = start + 2;
        continue;
      }
      return {
        start,
        end: end + 1,
        isClosing: true,
        isSelfClosing: false,
        name: (nameMatch[1] ?? "").toLowerCase(),
        attrs: "",
      };
    }

    if (next === "!" || next === "?") {
      const end = findTagEnd(html, start);
      if (end === -1) return null;
      return {
        start,
        end,
        isClosing: false,
        isSelfClosing: false,
        name: "!",
        attrs: "",
      };
    }

    if (!/[a-zA-Z]/.test(next)) {
      searchFrom = start + 1;
      continue;
    }

    const end = findTagEnd(html, start);
    if (end === -1) return null;

    const raw = html.slice(start, end);
    const nameMatch = /^<\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(raw);
    if (!nameMatch) {
      searchFrom = start + 1;
      continue;
    }

    const name = (nameMatch[1] ?? "").toLowerCase();
    const body = raw.slice(nameMatch[0].length, raw.length - 1);
    const isSelfClosing = /\/\s*$/.test(body);
    const attrs = isSelfClosing ? body.replace(/\/\s*$/, "") : body;

    return {
      start,
      end,
      isClosing: false,
      isSelfClosing,
      name,
      attrs,
    };
  }
  return null;
}

function getAttribute(attrs: string, name: string): string | null {
  const escaped = escapeRegExp(name);
  const re = new RegExp(
    "(?:^|[\\s/])" + escaped + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>`]+))",
    "i"
  );
  const match = re.exec(attrs);
  if (!match) return null;
  const value = match[1] ?? match[2] ?? match[3];
  return value ?? "";
}

function findElementEnd(
  html: string,
  tagName: string,
  afterOpenEnd: number
): { contentEnd: number; elementEnd: number } | null {
  let depth = 1;
  let scan = afterOpenEnd;
  while (scan < html.length) {
    const tag = scanNextTag(html, scan);
    if (!tag) return null;
    scan = tag.end;
    if (tag.name !== tagName) continue;
    if (tag.isClosing) {
      depth--;
      if (depth === 0) {
        return { contentEnd: tag.start, elementEnd: tag.end };
      }
    } else if (!tag.isSelfClosing && tag.name !== "!--" && tag.name !== "!") {
      depth++;
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* HTML sanitization                                                          */
/* -------------------------------------------------------------------------- */

function removeRawTextElement(html: string, tagName: string): string {
  const tag = escapeRegExp(tagName);
  let result = html;

  result = result.replace(new RegExp("<" + tag + "\\b[^>]*\\/\\s*>", "gi"), "");

  const paired = new RegExp(
    "<" + tag + "\\b[^>]*>[\\s\\S]*?<\\/" + tag + "\\s*>",
    "gi"
  );
  let previous = "";
  while (previous !== result) {
    previous = result;
    result = result.replace(paired, "");
  }

  // Remove any unclosed leading tag along with its raw contents.
  result = result.replace(new RegExp("<" + tag + "\\b[^>]*>[\\s\\S]*$", "gi"), "");
  result = result.replace(new RegExp("<\\/?" + tag + "\\b[^>]*>", "gi"), "");
  return result;
}

function removeElements(
  html: string,
  names: Set<string>,
  removeContent: boolean
): string {
  const out: string[] = [];
  let cursor = 0;
  let scan = 0;

  while (scan < html.length) {
    const tag = scanNextTag(html, scan);
    if (!tag) break;
    scan = tag.end;

    if (tag.isClosing || tag.name === "!--" || tag.name === "!") continue;
    if (!names.has(tag.name)) continue;

    out.push(html.slice(cursor, tag.start));

    if (tag.isSelfClosing || !removeContent) {
      cursor = tag.end;
      scan = cursor;
      continue;
    }

    const endInfo = findElementEnd(html, tag.name, tag.end);
    if (endInfo) {
      cursor = endInfo.elementEnd;
      scan = cursor;
    } else {
      cursor = tag.end;
    }
  }

  out.push(html.slice(cursor));
  return out.join("");
}

function removeNoiseElements(html: string, pattern: RegExp): string {
  const out: string[] = [];
  let cursor = 0;
  let scan = 0;

  while (scan < html.length) {
    const tag = scanNextTag(html, scan);
    if (!tag) break;
    scan = tag.end;

    if (tag.isClosing || tag.name === "!--" || tag.name === "!") continue;
    const rawClass = getAttribute(tag.attrs, "class");
    if (rawClass === null) continue;
    if (!pattern.test(decodeHtmlEntities(rawClass))) continue;

    out.push(html.slice(cursor, tag.start));

    if (tag.isSelfClosing) {
      cursor = tag.end;
      scan = cursor;
      continue;
    }

    const endInfo = findElementEnd(html, tag.name, tag.end);
    if (endInfo) {
      cursor = endInfo.elementEnd;
      scan = cursor;
    } else {
      cursor = tag.end;
    }
  }

  out.push(html.slice(cursor));
  return out.join("");
}

interface KatexCandidate {
  tag: HtmlTagToken;
  isKatex: boolean;
  display: boolean;
  dataLatex: string | null;
}

function getClassTokens(attrs: string): string[] {
  const rawClass = getAttribute(attrs, "class");
  if (rawClass === null) return [];
  return decodeHtmlEntities(rawClass)
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function extractPlainText(html: string): string {
  const out: string[] = [];
  let cursor = 0;
  let scan = 0;
  while (scan < html.length) {
    const tag = scanNextTag(html, scan);
    if (!tag) break;
    scan = tag.end;
    if (tag.start > cursor) {
      out.push(html.slice(cursor, tag.start));
    }
    cursor = tag.end;
  }
  if (cursor < html.length) {
    out.push(html.slice(cursor));
  }
  return decodeHtmlEntities(out.join(""));
}

function findKatexCandidate(html: string, from: number): KatexCandidate | null {
  let scan = from;
  while (scan < html.length) {
    const tag = scanNextTag(html, scan);
    if (!tag) return null;
    scan = tag.end;

    if (tag.isClosing || tag.name === "!--" || tag.name === "!") continue;

    const classTokens = getClassTokens(tag.attrs);
    const dataLatex = getAttribute(tag.attrs, "data-latex");
    const isMathTag = tag.name === "math-inline" || tag.name === "math-display";
    const isDisplayClass =
      classTokens.includes("katex-display") || classTokens.includes("math-display");
    const isKatex = isMathTag || isDisplayClass || classTokens.includes("katex");

    if (!isKatex && dataLatex === null) continue;

    const dataDisplay = (getAttribute(tag.attrs, "data-display") ?? "").toLowerCase();
    const displayAttr = (getAttribute(tag.attrs, "display") ?? "").toLowerCase();
    let display =
      isDisplayClass ||
      displayAttr === "block" ||
      dataDisplay === "true" ||
      dataDisplay === "block" ||
      dataDisplay === "display" ||
      tag.name === "div" ||
      tag.name === "p";
    if (tag.name === "math-inline") {
      display = false;
    } else if (tag.name === "math-display") {
      display = true;
    }

    return { tag, isKatex, display, dataLatex };
  }
  return null;
}

function extractAnnotationLatex(inner: string): string | null {
  const re =
    /<annotation\b[^>]*\bencoding\s*=\s*["']application\/x-tex["'][^>]*>([\s\S]*?)<\/annotation\s*>/i;
  const match = re.exec(inner);
  if (!match) return null;
  return decodeHtmlEntities(match[1] ?? "");
}

function extractClassElementText(inner: string, className: string): string | null {
  let scan = 0;
  while (scan < inner.length) {
    const tag = scanNextTag(inner, scan);
    if (!tag) return null;
    scan = tag.end;
    if (tag.isClosing || tag.name === "!--" || tag.name === "!") continue;
    if (!getClassTokens(tag.attrs).includes(className)) continue;
    if (tag.isSelfClosing) return "";
    const endInfo = findElementEnd(inner, tag.name, tag.end);
    if (!endInfo) return null;
    return extractPlainText(inner.slice(tag.end, endInfo.contentEnd)).trim();
  }
  return null;
}

function containsKatexWrapper(inner: string): boolean {
  let scan = 0;
  while (scan < inner.length) {
    const tag = scanNextTag(inner, scan);
    if (!tag) return false;
    scan = tag.end;
    if (tag.isClosing || tag.name === "!--" || tag.name === "!") continue;
    if (tag.name === "math") return true;
    const tokens = getClassTokens(tag.attrs);
    if (
      tokens.includes("katex") ||
      tokens.includes("katex-html") ||
      tokens.includes("katex-mathml")
    ) {
      return true;
    }
  }
  return false;
}

function extractKatex(html: string): { html: string; hasMath: boolean } {
  const out: string[] = [];
  let pos = 0;
  let hasMath = false;

  while (pos < html.length) {
    const candidate = findKatexCandidate(html, pos);
    if (!candidate) {
      out.push(html.slice(pos));
      break;
    }

    const { tag } = candidate;
    const endInfo = tag.isSelfClosing
      ? { contentEnd: tag.end, elementEnd: tag.end }
      : findElementEnd(html, tag.name, tag.end);

    if (!endInfo) {
      out.push(html.slice(pos, tag.end));
      pos = tag.end;
      continue;
    }

    const inner = html.slice(tag.end, endInfo.contentEnd);
    let latex: string | null = extractAnnotationLatex(inner);
    if (latex === null && candidate.dataLatex !== null) {
      latex = decodeHtmlEntities(candidate.dataLatex);
    }
    if (latex === null) {
      latex = extractClassElementText(inner, "math-src");
    }
    if (
      latex === null &&
      (tag.name === "math-inline" || tag.name === "math-display") &&
      !containsKatexWrapper(inner)
    ) {
      latex = extractPlainText(inner);
    }

    out.push(html.slice(pos, tag.start));

    const cleaned =
      latex === null ? "" : latex.replace(/\r\n?/g, "\n").replace(/\s+/g, " ").trim();

    if (cleaned.length > 0) {
      const escaped = escapeHtmlText(cleaned);
      out.push(
        candidate.display
          ? `<pre class="math">$$${escaped}$$</pre>`
          : `<span class="math">$${escaped}$</span>`
      );
      hasMath = true;
    }
    // If no LaTeX could be recovered, drop the rendered KaTeX wrapper entirely
    // instead of keeping duplicated MathML/HTML glyph noise.

    pos = endInfo.elementEnd;
  }

  return { html: out.join(""), hasMath };
}

function sanitizeTagsAndAttrs(html: string): string {
  const out: string[] = [];
  const stack: Array<{ name: string; emitted: boolean }> = [];
  let cursor = 0;
  let scan = 0;

  while (true) {
    const tag = scanNextTag(html, scan);
    if (!tag) {
      if (cursor < html.length) {
        out.push(escapeHtmlText(decodeHtmlEntities(html.slice(cursor))));
      }
      break;
    }
    scan = tag.end;

    if (tag.start > cursor) {
      out.push(escapeHtmlText(decodeHtmlEntities(html.slice(cursor, tag.start))));
    }
    cursor = tag.end;

    if (tag.name === "!--" || tag.name === "!") continue;

    if (tag.isClosing) {
      if (!ALLOWED_TAGS.has(tag.name) || VOID_TAGS.has(tag.name)) continue;
      let matchIndex = -1;
      for (let k = stack.length - 1; k >= 0; k--) {
        const entry = stack[k];
        if (entry && entry.name === tag.name) {
          matchIndex = k;
          break;
        }
      }
      if (matchIndex === -1) continue;
      const removed = stack.splice(matchIndex);
      const matching = removed[0];
      if (matching && matching.emitted) {
        out.push(`</${tag.name}>`);
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag.name)) {
      // Unwrap unsupported tags: drop the tag, keep its text content.
      continue;
    }

    if (VOID_TAGS.has(tag.name)) {
      out.push(`<${tag.name}>`);
      continue;
    }

    if (tag.name === "a") {
      const rawHref = getAttribute(tag.attrs, "href");
      const decodedHref = rawHref === null ? null : decodeHtmlEntities(rawHref).trim();
      if (decodedHref !== null && isSafeUrl(decodedHref)) {
        if (tag.isSelfClosing) {
          out.push(`<a href="${escapeHtmlAttr(decodedHref)}"></a>`);
        } else {
          out.push(`<a href="${escapeHtmlAttr(decodedHref)}">`);
          stack.push({ name: "a", emitted: true });
        }
      } else if (!tag.isSelfClosing) {
        stack.push({ name: "a", emitted: false });
      }
      continue;
    }

    if (tag.name === "span" || tag.name === "pre") {
      const rawClass = getAttribute(tag.attrs, "class");
      const hasMathClass =
        rawClass !== null &&
        decodeHtmlEntities(rawClass)
          .toLowerCase()
          .split(/\s+/)
          .includes("math");
      const openTag = hasMathClass ? `<${tag.name} class="math">` : `<${tag.name}>`;
      if (tag.isSelfClosing) {
        out.push(`${openTag}</${tag.name}>`);
      } else {
        out.push(openTag);
        stack.push({ name: tag.name, emitted: true });
      }
      continue;
    }

    if (tag.isSelfClosing) {
      out.push(`<${tag.name}></${tag.name}>`);
      continue;
    }

    out.push(`<${tag.name}>`);
    stack.push({ name: tag.name, emitted: true });
  }

  return out.join("");
}

/* -------------------------------------------------------------------------- */
/* Math detection                                                             */
/* -------------------------------------------------------------------------- */

function isEscapedAt(text: string, index: number): boolean {
  let slashCount = 0;
  for (let i = index - 1; i >= 0 && text.charAt(i) === "\\"; i--) {
    slashCount++;
  }
  return slashCount % 2 === 1;
}

function isLikelyCurrencyExpression(
  content: string,
  charAfterClose: string | undefined
): boolean {
  const trimmed = content.trim();
  if (trimmed.length === 0) return true;
  if (/^[\d.,]+$/.test(trimmed)) return true;
  if (/^\d[\d.,]*\s*(?:usd|eur|gbp|cny|rmb|dollars?|euros?|yuan|元)$/i.test(trimmed)) {
    return true;
  }
  const startsWithDigit = /^\d/.test(trimmed);
  if (startsWithDigit && charAfterClose !== undefined && /\d/.test(charAfterClose)) {
    return true;
  }
  return false;
}

interface InlineMathMatch {
  latex: string;
  start: number;
  end: number;
}

function matchInlineDollarMath(text: string, start: number): InlineMathMatch | null {
  if (text.charAt(start) !== "$" || text.charAt(start + 1) === "$") return null;
  if (isEscapedAt(text, start)) return null;

  const first = text.charAt(start + 1);
  if (first === "" || first === "$" || /\s/.test(first)) return null;

  for (let j = start + 2; j < text.length; j++) {
    const ch = text.charAt(j);
    if (ch === "\n" || ch === "\r") return null;
    if (ch === "\\") {
      j++;
      continue;
    }
    if (ch !== "$") continue;

    const prev = text.charAt(j - 1);
    if (prev === "" || /\s/.test(prev)) continue;

    const content = text.slice(start + 1, j);
    if (content.includes("$")) return null;

    const after = text.charAt(j + 1);
    if (isLikelyCurrencyExpression(content, after === "" ? undefined : after)) {
      return null;
    }
    return { latex: content, start, end: j + 1 };
  }
  return null;
}

function findClosingDoubleDollar(text: string, from: number): number {
  for (let i = from; i < text.length - 1; i++) {
    if (
      text.charAt(i) === "$" &&
      text.charAt(i + 1) === "$" &&
      !isEscapedAt(text, i)
    ) {
      return i;
    }
  }
  return -1;
}

function textContainsValidMath(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) !== "$" || isEscapedAt(text, i)) continue;
    if (text.charAt(i + 1) === "$") {
      const close = findClosingDoubleDollar(text, i + 2);
      if (close !== -1) {
        const content = text.slice(i + 2, close).trim();
        if (content.length > 0) return true;
        i = close + 1;
      }
      continue;
    }
    if (matchInlineDollarMath(text, i)) return true;
  }
  return false;
}

function findClosingBackslashDelimiter(
  text: string,
  from: number,
  closeChar: string
): number {
  for (let i = from; i < text.length - 1; i++) {
    if (
      text.charAt(i) === "\\" &&
      text.charAt(i + 1) === closeChar &&
      !isEscapedAt(text, i)
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Returns the escaped LaTeX body when `text` consists solely of one display
 * math expression (`$$...$$` or `\[...\]`), or null otherwise.
 */
function matchWholeDisplayMath(text: string): string | null {
  if (text.startsWith("$$") && !isEscapedAt(text, 0)) {
    const close = findClosingDoubleDollar(text, 2);
    if (close !== -1 && close === text.length - 2) {
      const latex = text.slice(2, close).trim();
      return latex.length > 0 ? latex : null;
    }
  }
  if (text.startsWith("\\[") && !isEscapedAt(text, 0)) {
    const close = findClosingBackslashDelimiter(text, 2, "]");
    if (close !== -1 && close === text.length - 2) {
      const latex = text.slice(2, close).trim();
      return latex.length > 0 ? latex : null;
    }
  }
  return null;
}

function normalizeStandaloneDisplayMathParagraphs(html: string): string {
  return html.replace(
    /<p>([\s\S]*?)<\/p>/gi,
    (whole: string, inner: string): string => {
      const trimmed = inner.trim();
      if (trimmed.length === 0) return whole;
      const latex = matchWholeDisplayMath(trimmed);
      if (latex === null) return whole;
      return `<pre class="math">$$${latex}$$</pre>`;
    }
  );
}

const PARAGRAPH_LIKE_TAGS = new Set<string>([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

const INLINE_FORMAT_TAGS = new Set<string>([
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "a",
  "span",
]);

function isStandaloneMatch(text: string, start: number, end: number): boolean {
  return text.slice(0, start).trim().length === 0 && text.slice(end).trim().length === 0;
}

function transformMathText(
  rawText: string,
  context: { insideParagraph: boolean; insideInline: boolean }
): { html: string; hasMath: boolean } {
  const text = decodeHtmlEntities(rawText);
  const out: string[] = [];
  let plainStart = 0;
  let i = 0;
  let hasMath = false;

  const flushPlain = (end: number): void => {
    if (end > plainStart) {
      out.push(escapeHtmlText(text.slice(plainStart, end)));
    }
  };

  const pushDisplay = (latex: string, start: number, end: number): void => {
    const inline =
      context.insideParagraph || context.insideInline || !isStandaloneMatch(text, start, end);
    const escaped = escapeHtmlText(latex);
    if (inline) {
      out.push(`<span class="math">$${escaped}$</span>`);
    } else {
      out.push(`<pre class="math">$$${escaped}$$</pre>`);
    }
    hasMath = true;
  };

  while (i < text.length) {
    const ch = text.charAt(i);

    if (ch === "\\") {
      if (isEscapedAt(text, i)) {
        i++;
        continue;
      }
      const next = text.charAt(i + 1);
      if (next === "(" || next === "[") {
        const closeChar = next === "(" ? ")" : "]";
        const closeIndex = findClosingBackslashDelimiter(text, i + 2, closeChar);
        if (closeIndex !== -1) {
          const latex = text.slice(i + 2, closeIndex).trim();
          if (latex.length > 0) {
            flushPlain(i);
            if (next === "(") {
              out.push(`<span class="math">$${escapeHtmlText(latex)}$</span>`);
              hasMath = true;
            } else {
              pushDisplay(latex, i, closeIndex + 2);
            }
            i = closeIndex + 2;
            plainStart = i;
            continue;
          }
        }
      }
      i++;
      continue;
    }

    if (ch === "$") {
      if (text.charAt(i + 1) === "$" && !isEscapedAt(text, i)) {
        const close = findClosingDoubleDollar(text, i + 2);
        if (close !== -1) {
          const latex = text.slice(i + 2, close).trim();
          if (latex.length > 0) {
            flushPlain(i);
            pushDisplay(latex, i, close + 2);
            i = close + 2;
            plainStart = i;
            continue;
          }
        }
        i += 2;
        continue;
      }

      if (!isEscapedAt(text, i)) {
        const inlineMatch = matchInlineDollarMath(text, i);
        if (inlineMatch) {
          flushPlain(i);
          out.push(`<span class="math">$${escapeHtmlText(inlineMatch.latex)}$</span>`);
          hasMath = true;
          i = inlineMatch.end;
          plainStart = i;
          continue;
        }
      }
      i++;
      continue;
    }

    i++;
  }

  flushPlain(text.length);
  return { html: out.join(""), hasMath };
}

function upgradeRawMathInHtml(html: string): { html: string; hasMath: boolean } {
  const source = normalizeStandaloneDisplayMathParagraphs(html);
  const out: string[] = [];
  const stack: Array<{ name: string; protects: boolean }> = [];
  let protectedDepth = 0;
  let cursor = 0;
  let scan = 0;
  let hasMath = false;

  const appendText = (raw: string): void => {
    if (protectedDepth > 0) {
      out.push(raw);
      return;
    }
    let insideParagraph = false;
    let insideInline = false;
    for (const entry of stack) {
      if (PARAGRAPH_LIKE_TAGS.has(entry.name)) insideParagraph = true;
      if (INLINE_FORMAT_TAGS.has(entry.name)) insideInline = true;
    }
    const result = transformMathText(raw, { insideParagraph, insideInline });
    if (result.hasMath) hasMath = true;
    out.push(result.html);
  };

  while (true) {
    const tag = scanNextTag(source, scan);
    if (!tag) {
      if (cursor < source.length) {
        appendText(source.slice(cursor));
      }
      break;
    }
    scan = tag.end;

    if (tag.start > cursor) {
      appendText(source.slice(cursor, tag.start));
    }
    cursor = tag.end;

    if (tag.name === "!--" || tag.name === "!") continue;

    if (tag.isClosing) {
      let matchIndex = -1;
      for (let k = stack.length - 1; k >= 0; k--) {
        const entry = stack[k];
        if (entry && entry.name === tag.name) {
          matchIndex = k;
          break;
        }
      }
      if (matchIndex !== -1) {
        const removed = stack.splice(matchIndex);
        for (const entry of removed) {
          if (entry.protects) protectedDepth = Math.max(0, protectedDepth - 1);
        }
      }
      out.push(source.slice(tag.start, tag.end));
      continue;
    }

    if (VOID_TAGS.has(tag.name)) {
      out.push(source.slice(tag.start, tag.end));
      continue;
    }

    const mathClass = getClassTokens(tag.attrs).includes("math");
    const protects =
      tag.name === "code" || tag.name === "pre" || (tag.name === "span" && mathClass);
    if (!tag.isSelfClosing) {
      stack.push({ name: tag.name, protects });
      if (protects) protectedDepth++;
    }
    out.push(source.slice(tag.start, tag.end));
  }

  return { html: out.join(""), hasMath };
}

interface HtmlTextNode {
  type: "text";
  value: string;
}

interface HtmlElementNode {
  type: "element";
  name: string;
  mathClass: boolean;
  href: string | null;
  children: HtmlNode[];
}

type HtmlNode = HtmlTextNode | HtmlElementNode;

function isWhitespaceTextNode(node: HtmlNode): boolean {
  return node.type === "text" && node.value.trim().length === 0;
}

function parseSanitizedHtml(html: string): HtmlNode[] {
  const root: HtmlElementNode = {
    type: "element",
    name: "#root",
    mathClass: false,
    href: null,
    children: [],
  };
  const stack: HtmlElementNode[] = [root];
  let cursor = 0;
  let scan = 0;

  while (true) {
    const tag = scanNextTag(html, scan);
    const parent = stack[stack.length - 1];
    if (!tag) {
      if (cursor < html.length && parent) {
        parent.children.push({ type: "text", value: html.slice(cursor) });
      }
      break;
    }
    scan = tag.end;

    if (tag.start > cursor && parent) {
      parent.children.push({ type: "text", value: html.slice(cursor, tag.start) });
    }
    cursor = tag.end;

    if (tag.name === "!--" || tag.name === "!") continue;

    if (tag.isClosing) {
      let matchIndex = -1;
      for (let k = stack.length - 1; k > 0; k--) {
        const entry = stack[k];
        if (entry && entry.name === tag.name) {
          matchIndex = k;
          break;
        }
      }
      if (matchIndex !== -1) {
        stack.length = matchIndex;
      }
      continue;
    }

    const currentParent = stack[stack.length - 1];
    if (!currentParent) continue;

    if (VOID_TAGS.has(tag.name)) {
      currentParent.children.push({
        type: "element",
        name: tag.name,
        mathClass: false,
        href: null,
        children: [],
      });
      continue;
    }

    const rawHref = tag.name === "a" ? getAttribute(tag.attrs, "href") : null;
    const node: HtmlElementNode = {
      type: "element",
      name: tag.name,
      mathClass: getClassTokens(tag.attrs).includes("math"),
      href: rawHref,
      children: [],
    };
    currentParent.children.push(node);
    if (!tag.isSelfClosing) {
      stack.push(node);
    }
  }

  return root.children;
}

function serializeHtmlNodes(nodes: HtmlNode[]): string {
  const out: string[] = [];
  const visit = (node: HtmlNode): void => {
    if (node.type === "text") {
      out.push(node.value);
      return;
    }
    if (node.name === "br" || node.name === "hr") {
      out.push(`<${node.name}>`);
      return;
    }
    let openTag = `<${node.name}`;
    if (node.name === "a" && node.href !== null) {
      openTag += ` href="${node.href}"`;
    }
    if (node.mathClass) {
      openTag += ' class="math"';
    }
    out.push(openTag + ">");
    for (const child of node.children) {
      visit(child);
    }
    out.push(`</${node.name}>`);
  };
  for (const node of nodes) {
    visit(node);
  }
  return out.join("");
}

function isEmptyWrapperNode(node: HtmlElementNode): boolean {
  if (node.name !== "p" && node.name !== "span") return false;
  for (const child of node.children) {
    if (child.type === "element") return false;
    if (child.value.trim().length > 0) return false;
  }
  return true;
}

function wrapSiblingRuns(
  children: HtmlNode[],
  matches: (node: HtmlNode) => boolean,
  wrap: (group: HtmlNode[]) => HtmlNode
): HtmlNode[] {
  const out: HtmlNode[] = [];
  let i = 0;

  while (i < children.length) {
    const first = children[i];
    if (!first || !matches(first)) {
      if (first) out.push(first);
      i++;
      continue;
    }

    const group: HtmlNode[] = [first];
    i++;
    while (i < children.length) {
      const next = children[i];
      if (!next) break;
      if (matches(next)) {
        group.push(next);
        i++;
        continue;
      }
      if (isWhitespaceTextNode(next)) {
        let lookahead = i + 1;
        while (lookahead < children.length) {
          const candidate = children[lookahead];
          if (!candidate || !isWhitespaceTextNode(candidate)) break;
          lookahead++;
        }
        const following = children[lookahead];
        if (following && matches(following)) {
          for (let k = i; k < lookahead; k++) {
            const whitespace = children[k];
            if (whitespace) group.push(whitespace);
          }
          i = lookahead;
          continue;
        }
      }
      break;
    }
    out.push(wrap(group));
  }

  return out;
}

function isNodeNamed(node: HtmlNode, names: Set<string>): boolean {
  return node.type === "element" && names.has(node.name);
}

const CELL_TAGS = new Set<string>(["td", "th"]);

function makeTableWrapper(children: HtmlNode[]): HtmlNode {
  return {
    type: "element",
    name: "table",
    mathClass: false,
    href: null,
    children: [
      {
        type: "element",
        name: "tbody",
        mathClass: false,
        href: null,
        children,
      },
    ],
  };
}

function transformHtmlTree(children: HtmlNode[], parentName: string): HtmlNode[] {
  let nodes: HtmlNode[] = [];

  for (const child of children) {
    if (child.type === "text") {
      nodes.push(child);
      continue;
    }
    const transformedChildren = transformHtmlTree(child.children, child.name);
    const transformedNode: HtmlElementNode = {
      type: "element",
      name: child.name,
      mathClass: child.mathClass,
      href: child.href,
      children: transformedChildren,
    };
    if (isEmptyWrapperNode(transformedNode)) continue;
    nodes.push(transformedNode);
  }

  if (parentName !== "tr") {
    nodes = wrapSiblingRuns(
      nodes,
      (node) => isNodeNamed(node, CELL_TAGS),
      (group) => ({
        type: "element",
        name: "table",
        mathClass: false,
        href: null,
        children: [
          {
            type: "element",
            name: "tbody",
            mathClass: false,
            href: null,
            children: [
              {
                type: "element",
                name: "tr",
                mathClass: false,
                href: null,
                children: group,
              },
            ],
          },
        ],
      })
    );
  }

  if (parentName !== "table" && parentName !== "thead" && parentName !== "tbody") {
    nodes = wrapSiblingRuns(
      nodes,
      (node) => node.type === "element" && node.name === "tr",
      (group) => makeTableWrapper(group)
    );
  }

  if (parentName !== "ul" && parentName !== "ol") {
    nodes = wrapSiblingRuns(
      nodes,
      (node) => node.type === "element" && node.name === "li",
      (group) => ({
        type: "element",
        name: "ul",
        mathClass: false,
        href: null,
        children: group,
      })
    );
  }

  return nodes;
}

function repairHtmlFragments(html: string): string {
  if (html.trim().length === 0) return html;
  const nodes = parseSanitizedHtml(html);
  const repaired = transformHtmlTree(nodes, "#root");
  return serializeHtmlNodes(repaired);
}

function htmlContainsValidMath(html: string): boolean {
  let text = "";
  let cursor = 0;
  let scan = 0;
  const preSkipStack: boolean[] = [];
  let skipDepth = 0;

  while (true) {
    const tag = scanNextTag(html, scan);
    if (!tag) {
      if (cursor < html.length && skipDepth === 0) {
        text += decodeHtmlEntities(html.slice(cursor));
      }
      break;
    }
    scan = tag.end;

    if (skipDepth === 0 && tag.start > cursor) {
      text += decodeHtmlEntities(html.slice(cursor, tag.start));
    }
    cursor = tag.end;

    if (tag.name === "!--" || tag.name === "!") continue;
    if (tag.name === "code" || tag.name === "pre") {
      if (tag.isClosing) {
        const skipped = preSkipStack.pop();
        if (skipped) skipDepth = Math.max(0, skipDepth - 1);
      } else if (!tag.isSelfClosing) {
        const skip =
          tag.name === "code" || !getClassTokens(tag.attrs).includes("math");
        preSkipStack.push(skip);
        if (skip) skipDepth++;
      }
    }
  }

  return textContainsValidMath(text);
}

/* -------------------------------------------------------------------------- */
/* Public: hashing                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Deterministic non-cryptographic fingerprint (dual 32-bit FNV-1a) computed
 * after collapsing all whitespace. Returns a 16-char lowercase hex string.
 */
export function computeContentHash(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  let hashA = 0x811c9dc5;
  let hashB = 0x9747b28c;
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    hashA ^= code;
    hashA = Math.imul(hashA, 0x01000193);
    hashB ^= code;
    hashB = Math.imul(hashB, 0x85ebca6b);
  }
  const toHex = (value: number): string => (value >>> 0).toString(16).padStart(8, "0");
  return toHex(hashA) + toHex(hashB);
}

/* -------------------------------------------------------------------------- */
/* Public: HTML sanitizer                                                     */
/* -------------------------------------------------------------------------- */

export function sanitizeHtmlForZotero(rawHtml: string): {
  html: string;
  hasMath: boolean;
} {
  if (typeof rawHtml !== "string" || rawHtml.trim().length === 0) {
    return { html: "", hasMath: false };
  }

  let html = rawHtml.replace(/\r\n?/g, "\n");
  html = html.replace(/<!--[\s\S]*?-->/g, "");
  html = removeRawTextElement(html, "script");
  html = removeRawTextElement(html, "style");
  html = removeElements(html, REMOVE_WITH_CONTENT, true);
  html = removeElements(html, REMOVE_TAG_ONLY, false);
  html = removeNoiseElements(html, NOISE_CLASS_PATTERN);

  const extracted = extractKatex(html);
  const sanitized = sanitizeTagsAndAttrs(extracted.html).trim();
  const upgraded = upgradeRawMathInHtml(sanitized);
  html = repairHtmlFragments(upgraded.html).trim();

  const hasMath =
    extracted.hasMath || upgraded.hasMath || htmlContainsValidMath(html);
  return { html, hasMath };
}

/* -------------------------------------------------------------------------- */
/* Public: clean selected text with accurate math                             */
/* -------------------------------------------------------------------------- */

function renderCleanTextFromHtml(html: string): string {
  const out: string[] = [];
  let cursor = 0;
  let scan = 0;

  while (true) {
    const tag = scanNextTag(html, scan);
    if (!tag) {
      if (cursor < html.length) {
        out.push(decodeHtmlEntities(html.slice(cursor)));
      }
      break;
    }
    scan = tag.end;

    if (tag.start > cursor) {
      out.push(decodeHtmlEntities(html.slice(cursor, tag.start)));
    }
    cursor = tag.end;

    if (tag.name === "!--" || tag.name === "!") continue;

    const isMathClass = getClassTokens(tag.attrs).includes("math");

    if (!tag.isClosing) {
      if (tag.name === "pre" && isMathClass) {
        const endInfo = tag.isSelfClosing
          ? { contentEnd: tag.end, elementEnd: tag.end }
          : findElementEnd(html, "pre", tag.end);
        if (endInfo) {
          const mathContent = extractPlainText(
            html.slice(tag.end, endInfo.contentEnd)
          ).trim();
          if (mathContent.length > 0) {
            out.push(`\n${mathContent}\n`);
          }
          cursor = endInfo.elementEnd;
          scan = cursor;
          continue;
        }
      }

      if (tag.name === "span" && isMathClass) {
        const endInfo = tag.isSelfClosing
          ? { contentEnd: tag.end, elementEnd: tag.end }
          : findElementEnd(html, "span", tag.end);
        if (endInfo) {
          const mathContent = extractPlainText(
            html.slice(tag.end, endInfo.contentEnd)
          ).trim();
          if (mathContent.length > 0) {
            out.push(mathContent);
          }
          cursor = endInfo.elementEnd;
          scan = cursor;
          continue;
        }
      }

      if (tag.name === "pre") {
        const endInfo = tag.isSelfClosing
          ? { contentEnd: tag.end, elementEnd: tag.end }
          : findElementEnd(html, "pre", tag.end);
        if (endInfo) {
          const codeText = extractPlainText(
            html.slice(tag.end, endInfo.contentEnd)
          ).replace(/\r\n?/g, "\n");
          out.push("\n```\n" + codeText + "\n```\n");
          cursor = endInfo.elementEnd;
          scan = cursor;
          continue;
        }
      }

      if (tag.name === "br") {
        out.push("\n");
        continue;
      }
      if (tag.name === "hr") {
        out.push("\n---\n");
        continue;
      }
      if (tag.name === "li") {
        out.push("\n- ");
        continue;
      }
      continue;
    }

    if (
      tag.name === "p" ||
      tag.name === "div" ||
      tag.name === "blockquote" ||
      /^h[1-6]$/.test(tag.name) ||
      tag.name === "ul" ||
      tag.name === "ol" ||
      tag.name === "table" ||
      tag.name === "tr"
    ) {
      out.push("\n");
      continue;
    }

    if (tag.name === "td" || tag.name === "th") {
      out.push(" ");
      continue;
    }
  }

  return out.join("");
}

function normalizeCleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractCleanTextWithMath(
  rawHtml: string,
  fallbackText?: string
): string {
  const fallback = typeof fallbackText === "string" ? fallbackText.trim() : "";
  if (typeof rawHtml !== "string" || rawHtml.trim().length === 0) {
    return fallback;
  }

  let html = rawHtml.replace(/\r\n?/g, "\n");
  html = html.replace(/<!--[\s\S]*?-->/g, "");
  html = removeRawTextElement(html, "script");
  html = removeRawTextElement(html, "style");
  html = removeElements(html, REMOVE_WITH_CONTENT, true);
  html = removeElements(html, REMOVE_TAG_ONLY, false);
  html = removeNoiseElements(html, NOISE_CLASS_PATTERN);
  html = removeNoiseElements(html, /katex-html/i);

  const extracted = extractKatex(html);
  const text = normalizeCleanText(renderCleanTextFromHtml(extracted.html));
  return text.length > 0 ? text : fallback;
}

/* -------------------------------------------------------------------------- */
/* Public: Markdown -> clean note HTML                                        */
/* -------------------------------------------------------------------------- */

interface InlineContext {
  hasMath: boolean;
}

function findClosingMarker(text: string, from: number, marker: string): number {
  let i = from;
  while (i < text.length) {
    if (text.charAt(i) === "\\") {
      i += 2;
      continue;
    }
    if (text.startsWith(marker, i)) {
      return i > from ? i : -1;
    }
    i++;
  }
  return -1;
}

interface MarkdownLinkMatch {
  text: string;
  url: string;
  end: number;
}

function matchMarkdownLink(text: string, start: number): MarkdownLinkMatch | null {
  let depth = 0;
  let closeBracket = -1;
  for (let i = start; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "[") {
      depth++;
    } else if (c === "]") {
      depth--;
      if (depth === 0) {
        closeBracket = i;
        break;
      }
    }
  }
  if (closeBracket === -1 || text.charAt(closeBracket + 1) !== "(") return null;

  let parenDepth = 1;
  let closeParen = -1;
  for (let j = closeBracket + 2; j < text.length; j++) {
    const c = text.charAt(j);
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "(") {
      parenDepth++;
    } else if (c === ")") {
      parenDepth--;
      if (parenDepth === 0) {
        closeParen = j;
        break;
      }
    }
  }
  if (closeParen === -1) return null;

  let url = text.slice(closeBracket + 2, closeParen).trim();
  if (url.startsWith("<") && url.endsWith(">")) {
    url = url.slice(1, -1).trim();
  }
  const titleMatch = /^(\S+)\s+(?:"[^"]*"|'[^']*')$/.exec(url);
  if (titleMatch) {
    url = titleMatch[1] ?? url;
  }

  return {
    text: text.slice(start + 1, closeBracket),
    url,
    end: closeParen + 1,
  };
}

function renderInline(text: string, ctx: InlineContext): string {
  const out: string[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text.charAt(i);

    if (ch === "\n") {
      out.push("<br>");
      i++;
      continue;
    }

    if (
      ch === "\\" &&
      i + 1 < text.length &&
      /[\\`*_{}[\]()#+\-.!~$>|]/.test(text.charAt(i + 1))
    ) {
      out.push(escapeHtmlText(text.charAt(i + 1)));
      i += 2;
      continue;
    }

    if (ch === "`") {
      let run = 1;
      while (text.charAt(i + run) === "`") run++;
      const fence = "`".repeat(run);
      const close = text.indexOf(fence, i + run);
      if (close !== -1) {
        let codeContent = text.slice(i + run, close);
        if (
          codeContent.length >= 2 &&
          codeContent.startsWith(" ") &&
          codeContent.endsWith(" ") &&
          codeContent.trim().length > 0
        ) {
          codeContent = codeContent.slice(1, -1);
        }
        out.push(`<code>${escapeHtmlText(codeContent)}</code>`);
        i = close + run;
      } else {
        out.push(escapeHtmlText(fence));
        i += run;
      }
      continue;
    }

    if (ch === "$") {
      if (text.charAt(i + 1) === "$") {
        if (!isEscapedAt(text, i)) {
          const close = findClosingDoubleDollar(text, i + 2);
          if (close !== -1) {
            const content = text.slice(i + 2, close);
            if (content.trim().length > 0) {
              ctx.hasMath = true;
              out.push(`<span class="math">$${escapeHtmlText(content.trim())}$</span>`);
              i = close + 2;
              continue;
            }
          }
        }
        out.push("$$");
        i += 2;
        continue;
      }

      const math = matchInlineDollarMath(text, i);
      if (math) {
        ctx.hasMath = true;
        out.push(`<span class="math">$${escapeHtmlText(math.latex)}$</span>`);
        i = math.end;
        continue;
      }
    }

    if (ch === "[") {
      const link = matchMarkdownLink(text, i);
      if (link) {
        const inner = renderInline(link.text, ctx);
        if (link.url.length > 0 && isSafeUrl(link.url)) {
          out.push(`<a href="${escapeHtmlAttr(link.url)}">${inner}</a>`);
        } else {
          out.push(inner);
        }
        i = link.end;
        continue;
      }
    }

    if (ch === "*" && text.charAt(i + 1) === "*") {
      const close = findClosingMarker(text, i + 2, "**");
      if (close !== -1) {
        const innerText = text.slice(i + 2, close);
        if (innerText.length > 0) {
          out.push(`<strong>${renderInline(innerText, ctx)}</strong>`);
          i = close + 2;
          continue;
        }
      }
    }

    if (ch === "~" && text.charAt(i + 1) === "~") {
      const close = findClosingMarker(text, i + 2, "~~");
      if (close !== -1) {
        const innerText = text.slice(i + 2, close);
        if (innerText.length > 0) {
          out.push(`<del>${renderInline(innerText, ctx)}</del>`);
          i = close + 2;
          continue;
        }
      }
    }

    if (
      ch === "*" &&
      text.charAt(i + 1) !== "*" &&
      text.charAt(i + 1) !== "" &&
      !/\s/.test(text.charAt(i + 1))
    ) {
      let close = -1;
      for (let j = i + 1; j < text.length; j++) {
        const c = text.charAt(j);
        if (c === "\\") {
          j++;
          continue;
        }
        if (
          c === "*" &&
          text.charAt(j + 1) !== "*" &&
          text.charAt(j - 1) !== "*"
        ) {
          const before = text.charAt(j - 1);
          if (before !== "" && !/\s/.test(before)) {
            close = j;
            break;
          }
        }
      }
      if (close !== -1) {
        const innerText = text.slice(i + 1, close);
        if (innerText.length > 0) {
          out.push(`<em>${renderInline(innerText, ctx)}</em>`);
          i = close + 1;
          continue;
        }
      }
    }

    out.push(escapeHtmlText(ch));
    i++;
  }

  return out.join("");
}

const FENCE_RE = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)\s*$/;

function isClosingFence(line: string, fenceChar: string, minLength: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < minLength) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed.charAt(i) !== fenceChar) return false;
  }
  return true;
}

function isHorizontalRuleLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
  if (/^(?:-\s*){3,}$/.test(trimmed)) return true;
  if (/^(?:\*\s*){3,}$/.test(trimmed)) return true;
  if (/^(?:_\s*){3,}$/.test(trimmed)) return true;
  return false;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparatorCells(cells: string[]): boolean {
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index];
  const next = lines[index + 1];
  if (line === undefined || next === undefined) return false;
  if (!line.includes("|") || !next.includes("|")) return false;
  const headerCells = splitTableRow(line);
  const separatorCells = splitTableRow(next);
  if (headerCells.length === 0) return false;
  if (separatorCells.length !== headerCells.length) return false;
  return isTableSeparatorCells(separatorCells);
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  if (line === undefined) return false;
  if (line.trim() === "") return true;
  if (FENCE_RE.test(line)) return true;
  if (line.trimStart().startsWith("$$")) return true;
  if (/^\s{0,3}#{1,6}\s+/.test(line)) return true;
  if (isHorizontalRuleLine(line)) return true;
  if (/^\s{0,3}>\s?/.test(line)) return true;
  if (/^\s{0,3}[-*+]\s+/.test(line)) return true;
  if (/^\s{0,3}\d+[.)]\s+/.test(line)) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

function renderBlocks(text: string, ctx: InlineContext): string {
  const lines = text.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (line.trim() === "") {
      i++;
      continue;
    }

    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const fence = fenceMatch[1] ?? "```";
      const fenceChar = fence.charAt(0);
      const fenceLength = fence.length;
      i++;
      const codeLines: string[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? "";
        if (isClosingFence(current, fenceChar, fenceLength)) {
          i++;
          break;
        }
        codeLines.push(current);
        i++;
      }
      blocks.push(`<pre><code>${escapeHtmlText(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    if (line.trimStart().startsWith("$$")) {
      const trimmedLine = line.trim();
      const rest = trimmedLine.slice(2);
      const sameLineClose = rest.indexOf("$$");

      if (sameLineClose !== -1) {
        const latex = rest.slice(0, sameLineClose).trim();
        if (latex.length > 0) {
          ctx.hasMath = true;
          blocks.push(`<pre class="math">$$${escapeHtmlText(latex)}$$</pre>`);
          i++;
          continue;
        }
      } else {
        let j = i + 1;
        const collected: string[] = [];
        let closingPrefix = "";
        let found = false;
        while (j < lines.length) {
          const current = lines[j] ?? "";
          const closeIndex = current.indexOf("$$");
          if (closeIndex !== -1) {
            closingPrefix = current.slice(0, closeIndex);
            found = true;
            break;
          }
          collected.push(current);
          j++;
        }
        if (found) {
          const contentParts = [rest, ...collected];
          if (closingPrefix.trim().length > 0) {
            contentParts.push(closingPrefix);
          }
          const latex = contentParts.join("\n").trim();
          if (latex.length > 0) {
            ctx.hasMath = true;
            blocks.push(`<pre class="math">$$${escapeHtmlText(latex)}$$</pre>`);
          }
          i = j + 1;
          continue;
        }
      }
    }

    const headingMatch = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      const level = (headingMatch[1] ?? "#").length;
      const content = headingMatch[2] ?? "";
      blocks.push(`<h${level}>${renderInline(content, ctx)}</h${level}>`);
      i++;
      continue;
    }

    if (isHorizontalRuleLine(line)) {
      blocks.push("<hr/>");
      i++;
      continue;
    }

    if (/^\s{0,3}>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i] ?? "")) {
        quoteLines.push((lines[i] ?? "").replace(/^\s{0,3}>\s?/, ""));
        i++;
      }
      const inner = renderBlocks(quoteLines.join("\n"), ctx);
      blocks.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const headerCells = splitTableRow(line);
      i += 2;
      const bodyRows: string[] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (rowLine.trim() === "" || !rowLine.includes("|")) break;
        const cells = splitTableRow(rowLine);
        const normalized = headerCells.map((_, index) => cells[index] ?? "");
        bodyRows.push(
          `<tr>${normalized
            .map((cell) => `<td>${renderInline(cell, ctx)}</td>`)
            .join("")}</tr>`
        );
        i++;
      }
      const headerRow = `<tr>${headerCells
        .map((cell) => `<th>${renderInline(cell, ctx)}</th>`)
        .join("")}</tr>`;
      blocks.push(
        `<table><thead>${headerRow}</thead><tbody>${bodyRows.join("")}</tbody></table>`
      );
      continue;
    }

    if (/^\s{0,3}[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemMatch = /^\s{0,3}[-*+]\s+(.*)$/.exec(lines[i] ?? "");
        if (!itemMatch) break;
        items.push(itemMatch[1] ?? "");
        i++;
      }
      blocks.push(
        `<ul>${items.map((item) => `<li>${renderInline(item, ctx)}</li>`).join("")}</ul>`
      );
      continue;
    }

    if (/^\s{0,3}\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemMatch = /^\s{0,3}\d+[.)]\s+(.*)$/.exec(lines[i] ?? "");
        if (!itemMatch) break;
        items.push(itemMatch[1] ?? "");
        i++;
      }
      blocks.push(
        `<ol>${items.map((item) => `<li>${renderInline(item, ctx)}</li>`).join("")}</ol>`
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? "";
      if (current.trim() === "") break;
      if (paragraphLines.length > 0 && isBlockStart(lines, i)) break;
      paragraphLines.push(current);
      i++;
    }
    if (paragraphLines.length > 0) {
      blocks.push(`<p>${renderInline(paragraphLines.join("\n"), ctx)}</p>`);
    }
  }

  return blocks.join("\n");
}

export function markdownToNoteHtml(markdown: string): {
  html: string;
  hasMath: boolean;
} {
  const source = typeof markdown === "string" ? markdown : "";
  const normalized = source.replace(/\r\n?/g, "\n");
  const ctx: InlineContext = { hasMath: false };
  const html = renderBlocks(normalized, ctx).trim();
  return { html, hasMath: ctx.hasMath };
}

/* -------------------------------------------------------------------------- */
/* Public: payload conversion                                                 */
/* -------------------------------------------------------------------------- */

function htmlToPlainText(html: string): string {
  const withoutTags = html.replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
}

function closeOpenTagsForPrefix(prefix: string): string {
  const stack: string[] = [];
  let scan = 0;
  while (scan < prefix.length) {
    const tag = scanNextTag(prefix, scan);
    if (!tag) break;
    scan = tag.end;
    if (tag.name === "!--" || tag.name === "!") continue;
    if (tag.isClosing) {
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k] === tag.name) {
          stack.splice(k, 1);
          break;
        }
      }
    } else if (!tag.isSelfClosing && !VOID_TAGS.has(tag.name)) {
      stack.push(tag.name);
    }
  }
  let closers = "";
  for (let i = stack.length - 1; i >= 0; i--) {
    closers += `</${stack[i]}>`;
  }
  return closers;
}

function adjustHtmlCut(html: string, cut: number): number {
  let safeCut = Math.max(0, Math.min(cut, html.length));

  if (safeCut > 0 && safeCut < html.length) {
    const code = html.charCodeAt(safeCut - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      safeCut--;
    }
  }

  const lastOpenBracket = html.lastIndexOf("<", safeCut - 1);
  const lastCloseBracket = html.lastIndexOf(">", safeCut - 1);
  if (lastOpenBracket > lastCloseBracket) {
    safeCut = lastOpenBracket;
  }

  const lastAmp = html.lastIndexOf("&", safeCut - 1);
  if (lastAmp !== -1) {
    const lastSemicolon = html.lastIndexOf(";", safeCut - 1);
    if (lastAmp > lastSemicolon) {
      const segment = html.slice(lastAmp, safeCut);
      if (/^&[#a-zA-Z0-9]{0,10}$/.test(segment)) {
        safeCut = lastAmp;
      }
    }
  }

  return Math.max(0, safeCut);
}

function truncateHtmlSafely(html: string, limit: number) {
  if (html.length <= limit) return { html, truncated: false };
  let cut = limit;
  for (let attempt = 0; attempt < 100 && cut > 0; attempt++) {
    const safeCut = adjustHtmlCut(html, cut);
    const prefix = html.slice(0, safeCut);
    const closers = closeOpenTagsForPrefix(prefix);
    const result = prefix + closers;
    if (result.length <= limit) return { html: result, truncated: true };
    cut = limit - closers.length;
  }

  // Keep only the leading text if no balanced fragment fits within the budget.
  const textEnd = html.indexOf("<");
  const end = textEnd < 0 ? limit : Math.min(limit, textEnd);
  return { html: html.slice(0, adjustHtmlCut(html, end)), truncated: true };
}

export function convertToNoteHtml(
  payload: CapturePayload,
  options: ConvertOptions = {}
): ConvertedContent {
  const rawHtml = typeof payload.rawHtml === "string" ? payload.rawHtml : "";
  const rawMarkdown = typeof payload.rawMarkdown === "string" ? payload.rawMarkdown : "";

  let converted: { html: string; hasMath: boolean };
  if (rawHtml.trim().length > 0) {
    converted = sanitizeHtmlForZotero(rawHtml);
  } else if (rawMarkdown.trim().length > 0) {
    converted = markdownToNoteHtml(rawMarkdown);
  } else {
    converted = { html: "", hasMath: false };
  }

  let html = converted.html;

  if (options.includeSourceHeader) {
    const rawLabel = options.sourceLabel ?? payload.sourceLabel ?? "Awesome GPT";
    const label = rawLabel.trim().length > 0 ? rawLabel.trim() : "Awesome GPT";
    const timestamp = options.timestamp === undefined ? "" : options.timestamp.trim();
    const meta =
      timestamp.length > 0
        ? `${escapeHtmlText(label)} · ${escapeHtmlText(timestamp)}`
        : escapeHtmlText(label);
    html = `<p><strong>[AI 摘录 · ${meta}]</strong></p>` + html;
  }

  const requestedMax =
    options.maxLength === undefined ? DEFAULT_MAX_LENGTH : options.maxLength;
  const maxLength = Number.isFinite(requestedMax)
    ? Math.max(0, Math.floor(requestedMax))
    : DEFAULT_MAX_LENGTH;
  const capped = truncateHtmlSafely(html, maxLength);
  html = capped.html;

  const previewText = htmlToPlainText(html).slice(0, PREVIEW_MAX_LENGTH).trim();
  const contentHash = computeContentHash(html);

  return {
    html,
    previewText,
    contentHash,
    hasMath: converted.hasMath,
    ...(capped.truncated && { truncated: true }),
  };
}
