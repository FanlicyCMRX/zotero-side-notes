import type { CapturePayload } from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml } from "../utils";

export function attachAwesomeGpt(win: any, capture: (payload: CapturePayload) => Promise<boolean>) {
  const scope = new CleanupManager();
  const root: HTMLElement | null = win.document.getElementById("zotero-context-pane");
  const destroy = () => scope.runAll();
  if (!root) return { destroy };
  const injected = new Map<Element, { button: Element; remove: () => void }>();
  const selector = ".rich-output-markdown.markdown-body,.rich-output-html.markdown-body,.markdown-body:not(.streaming)";
  const excluded = "note-editor,#zsn-left-pane,.streaming";
  function scan() {
    for (const [body, { button, remove }] of injected) {
      if (!root!.contains(button) || !root!.contains(body) ||
          !body.matches(selector) || body.closest(excluded)) remove();
    }
    for (const body of root!.querySelectorAll<HTMLElement>(selector)) {
      if (body.closest(excluded) || body.dataset.zsnInjected === "true" || !body.textContent?.trim()) continue;
      const button = createHtml(body.ownerDocument, "button", "zsn-gpt-insert-btn");
      button.type = "button";
      const label = "↙ 写入左侧笔记";
      button.textContent = label;
      let toolbar =
        body.parentElement?.querySelector(":scope > .gpt-html-output-actions") ||
        body.parentElement?.querySelector(":scope > #tools") ||
        body.parentElement?.parentElement?.querySelector(":scope > #tools");
      const bar = toolbar ? null : createHtml(body.ownerDocument, "div", "zsn-gpt-floating-bar");
      if (bar) {
        body.after(bar);
        toolbar = bar;
      }
      toolbar!.append(button);
      body.dataset.zsnInjected = "true";
      let timer: number | undefined;
      button.onmousedown = (e) => {
        e.preventDefault();
      };
      button.onclick = async () => {
        if (button.disabled || body.closest(excluded)) return;
        const clone = body.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(".zsn-gpt-insert-btn,.zsn-gpt-floating-bar").forEach(el => el.remove());
        const rawOutputText = body.getAttribute("outputText")?.trim() || "";
        button.disabled = true;
        try {
          const ok = await capture({ source: "awesome-gpt", sourceLabel: "Awesome GPT",
            rawHtml: clone.innerHTML, rawMarkdown: rawOutputText || clone.textContent || "" });
          if (ok && button.isConnected) {
            button.textContent = "✓ 已写入";
            button.classList.add("zsn-inserted");
            timer = win.setTimeout(() => {
              button.textContent = label;
              button.classList.remove("zsn-inserted");
              button.disabled = false;
            }, 1600);
          } else button.disabled = false;
        } catch { button.disabled = false; }
      };
      injected.set(body, { button, remove: () => {
        win.clearTimeout(timer);
        button.onmousedown = null;
        button.onclick = null;
        button.remove();
        bar?.remove();
        delete body.dataset.zsnInjected;
        injected.delete(body);
      } });
    }
  }
  let debounce: number;
  const observer = new win.MutationObserver(() => {
    win.clearTimeout(debounce);
    debounce = win.setTimeout(scan, 180);
  });
  scope.add(() => {
    win.clearTimeout(debounce);
    for (const { remove } of injected.values()) remove();
  });
  scope.addObserver(observer);
  observer.observe(root, { childList: true, subtree: true,
    attributes: true, attributeFilter: ["class"] });
  scan();
  return { destroy };
}
