import { detectCodeLanguage, hashCodeText } from "../code/syntaxEngine";
import type { CleanupManager } from "../lifecycle/cleanupManager";
import { readCodeLang } from "../prefs";
import type { StableItemKey } from "../types";

export function replaceCodeBlockInDom(doc: Document, win: Window, root: Element, preEl: Element,
  highlightedPreHtml: string): { ok: boolean; reason?: string } {
  if (!root.contains(preEl) || preEl.localName !== "pre" || preEl.classList.contains("math"))
    return { ok: false, reason: "原代码块已失效" };
  let next: Element;
  try {
    // Only accept the engine's closed vocabulary before parsing in the editor document.
    if (!highlightedPreHtml.startsWith("<pre>") || !highlightedPreHtml.endsWith("</pre>") ||
        highlightedPreHtml.slice(5, -6).replace(/<span style="color: #[\da-f]{6}">|<\/span>|<\/?em>/gi, "").includes("<"))
      return { ok: false, reason: "代码块格式无效" };
    const holder = doc.createElement("div");
    holder.innerHTML = highlightedPreHtml;
    next = holder.querySelector("pre")!;
    if (!next) return { ok: false, reason: "无法解析代码块" };
    preEl.replaceWith(next);
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
  try {
    if (!next.nextSibling) next.after(doc.createElement("p"));
    const range = doc.createRange();
    if (next.nextElementSibling?.localName === "p") range.setStart(next.nextElementSibling, 0);
    else range.setStartAfter(next);
    range.collapse(true);
    const selection = win.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  } catch { /* The replacement succeeded even if the iframe lost focus. */ }
  return { ok: true };
}

interface InteractionOptions {
  iframeWin: Window;
  iframeDoc: Document;
  scope: CleanupManager;
  getFrameRect: () => DOMRect | null;
  getNoteKey: () => StableItemKey | null;
  isReadOnly: () => boolean;
  onRequestEdit: (preEl: Element, code: string, language: string, anchorRect: DOMRect) => void;
}

async function copyText(win: Window, doc: Document, code: string) {
  try {
    if (win.navigator.clipboard?.writeText) {
      await win.navigator.clipboard.writeText(code);
      return true;
    }
  } catch { /* Clipboard permissions vary by iframe principal. */ }
  const field = doc.createElement("textarea");
  const active = doc.activeElement as HTMLElement | null;
  const selection = win.getSelection?.();
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  try {
    field.style.cssText = "position:fixed;left:-9999px;opacity:0";
    field.value = code;
    doc.body.appendChild(field);
    field.select();
    return doc.execCommand("copy");
  } catch { return false; }
  finally {
    field.remove();
    active?.focus?.();
    if (selection && range) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
}

export function attachCodeNodeInteraction(opts: InteractionOptions) {
  const { iframeWin: win, iframeDoc: doc, scope } = opts;
  if (!doc.body) return;
  const bar = doc.createElement("div");
  bar.className = "zsn-code-overlay-bar";
  bar.hidden = true;
  const pill = bar.appendChild(doc.createElement("span"));
  const copy = bar.appendChild(doc.createElement("button"));
  const edit = bar.appendChild(doc.createElement("button"));
  copy.type = edit.type = "button";
  copy.textContent = "复制";
  edit.textContent = "编辑";
  doc.body.appendChild(bar);
  scope.addDom(bar);

  let current: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function hide() {
    current = null;
    bar.hidden = true;
    clearTimeout(timer);
    copy.textContent = "复制";
  }
  scope.add(hide);
  const find = (target: EventTarget | null) =>
    (target as Element | null)?.closest?.(".ProseMirror pre:not(.math)");
  function language(code: string) {
    return readCodeLang(opts.getNoteKey() ?? "", hashCodeText(code)) ?? detectCodeLanguage(code);
  }
  function positionBar(pre: Element) {
    const inset = 6;
    const rect = pre.getBoundingClientRect();
    const vw = win.innerWidth || doc.documentElement?.clientWidth || 0;
    const top = Math.max(inset, Math.min(Math.round(rect.top) + inset, Math.max(inset, Math.round(rect.bottom) - 28)));
    const rawRight = Math.round(rect.right) - inset;
    const left = vw > 0 ? Math.min(vw - inset, Math.max(inset, rawRight)) : rawRight;
    bar.style.top = top + "px";
    bar.style.left = left + "px";
  }
  function hover(e: Event) {
    const pre = find(e.target);
    if (!pre) return;
    if (pre === current) {
      positionBar(pre);
      edit.hidden = opts.isReadOnly();
      return;
    }
    hide();
    current = pre;
    pill.textContent = language(pre.textContent ?? "");
    edit.hidden = opts.isReadOnly();
    positionBar(pre);
    bar.hidden = false;
  }
  function request(pre: Element) {
    const rect = pre.getBoundingClientRect(), frame = opts.getFrameRect();
    const x = rect.left + (frame?.left ?? 0), y = rect.top + (frame?.top ?? 0);
    const { width, height } = rect;
    const code = pre.textContent ?? "";
    hide();
    opts.onRequestEdit(pre, code, language(code), {
      x, y, left: x, top: y, right: x + width, bottom: y + height, width, height,
      toJSON: () => ({ x, y, width, height }),
    });
  }
  scope.addListener(win, "mouseover", hover, true);
  scope.addListener(win, "mousemove", hover, true);
  scope.addListener(win, "mouseout", event => {
    if (!current) return;
    const to = (event as MouseEvent).relatedTarget as Node | null;
    if (!to?.nodeType || (!current.contains(to) && !bar.contains(to))) hide();
  }, true);
  scope.addListener(win, "scroll", hide, true);
  scope.addListener(win, "dblclick", event => {
    const pre = find(event.target);
    if (!pre || opts.isReadOnly()) return;
    event.preventDefault();
    event.stopPropagation();
    request(pre);
  }, true);
  scope.addListener(bar, "mousedown", e => e.preventDefault());
  scope.addListener(edit, "click", () => {
    if (current && !opts.isReadOnly()) request(current);
  });
  scope.addListener(copy, "click", async () => {
    const pre = current;
    if (!pre || !await copyText(win, doc, pre.textContent ?? "") || pre !== current) return;
    copy.textContent = "✓ 已复制";
    clearTimeout(timer);
    timer = setTimeout(() => { copy.textContent = "复制"; }, 1300);
  });
}
