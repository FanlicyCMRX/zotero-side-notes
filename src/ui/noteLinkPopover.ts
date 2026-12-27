/**
 * Apple-frosted Floating Action Popover (`#zsn-note-link-popover`).
 * Serves three unified workflows in one lightweight chrome overlay:
 *  1. Single-note selection -> Link to PDF / PDF Selection (`show`)
 *  2. Dual-note selection -> Bidirectional / Directional Note-to-Note Linking (`showActions`)
 *  3. Click on a Note-to-Note link -> `[ ↗ 转至目标位置 | 断开链接 ]` (`showActions`)
 * 100% lossless cleanup via CleanupManager.
 */

import type {
  NoteLinkPopoverHandle,
  PdfLinkTarget,
  PopoverAction,
  SelectionViewportRect,
} from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml, createSvgIcon } from "../utils";

const ICON_PATHS: Record<NonNullable<PopoverAction["icon"]>, string[]> = {
  link: [
    "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
    "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  ],
  bidirectional: [
    "M7 16 3 12l4-4",
    "M3 12h18",
    "M17 8l4 4-4 4",
  ],
  jump: [
    "M7 17 17 7",
    "M9 7h8v8",
  ],
  unlink: [
    "M18.84 12.25 20.56 10.53a5 5 0 0 0-7.07-7.07l-1.72 1.71",
    "M5.16 11.75 3.44 13.47a5 5 0 0 0 7.07 7.07l1.71-1.71",
    "M4 4l16 16",
  ],
};

export function createNoteLinkPopover(win: any): NoteLinkPopoverHandle {
  const doc: Document = win.document;
  const cleanup = new CleanupManager();

  const popover = createHtml(doc, "div", "zsn-note-link-popover");
  popover.id = "zsn-note-link-popover";
  popover.hidden = true;
  popover.setAttribute("role", "toolbar");
  popover.setAttribute("aria-label", "笔记链接操作");
  cleanup.addDom(popover);

  (doc.body || doc.documentElement).appendChild(popover);

  let busy = false;
  let showToken = 0;

  const hide = () => {
    showToken++;
    popover.hidden = true;
    popover.replaceChildren();
  };
  cleanup.add(hide);

  const positionAt = (rect: SelectionViewportRect) => {
    const vw = win.innerWidth || doc.documentElement?.clientWidth || 1200;
    const vh = win.innerHeight || doc.documentElement?.clientHeight || 800;
    const deckTop = Math.round(doc.getElementById("tabs-deck")?.getBoundingClientRect?.().top ?? 0);
    const minTop = Math.max(8, Math.min(deckTop, Math.floor(vh * 0.3)));
    const popRect = popover.getBoundingClientRect();
    const w = popRect.width || 180;
    const h = popRect.height || 32;

    const centerX = (rect.left + rect.right) / 2 - w / 2;
    const left = Math.max(8, Math.min(centerX, Math.max(8, vw - w - 8)));
    const aboveTop = rect.top - h - 8;
    const belowTop = rect.bottom + 8;
    const top =
      aboveTop >= minTop
        ? aboveTop
        : Math.max(minTop, Math.min(belowTop, Math.max(minTop, vh - h - 8)));

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  };

  const renderActions = (rect: SelectionViewportRect, actions: PopoverAction[]) => {
    if (!actions.length) {
      hide();
      return;
    }
    const token = ++showToken;
    popover.replaceChildren();

    actions.forEach((act, idx) => {
      if (idx > 0) {
        popover.appendChild(createHtml(doc, "span", "zsn-note-link-sep"));
      }
      const btn = createHtml(doc, "button", "zsn-note-link-btn");
      btn.type = "button";
      btn.dataset.zsnAction = act.id;
      if (act.variant === "primary") btn.classList.add("zsn-link-selection");
      else if (act.variant === "danger") btn.classList.add("zsn-link-danger");
      if (act.title) btn.title = act.title;

      const iconWrap = createHtml(doc, "span", "zsn-note-link-icon");
      iconWrap.appendChild(createSvgIcon(doc, ICON_PATHS[act.icon || "link"], 13, "2"));
      const labelEl = createHtml(doc, "span", "zsn-note-link-label");
      labelEl.textContent = act.label;
      btn.append(iconWrap, labelEl);

      // Preserve <note-editor> ProseMirror selection when clicking the action pill!
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (busy) return;
        busy = true;
        const buttons = Array.from(popover.querySelectorAll<HTMLButtonElement>("button"));
        for (const b of buttons) b.disabled = true;
        try {
          await act.onClick();
        } finally {
          busy = false;
          for (const b of buttons) b.disabled = false;
          if (token === showToken) hide();
        }
      });

      popover.appendChild(btn);
    });

    popover.hidden = false;
    positionAt(rect);
  };

  cleanup.addListener(
    doc,
    "mousedown",
    (e) => {
      if (!popover.hidden && !popover.contains(e.target as Node)) hide();
    },
    true
  );
  cleanup.addListener(
    doc,
    "keydown",
    (e) => {
      if (!popover.hidden && (e as KeyboardEvent).key === "Escape") hide();
    },
    true
  );
  cleanup.addListener(win, "resize", hide);
  cleanup.addListener(win, "blur", hide);

  return {
    show(rect: SelectionViewportRect, target: PdfLinkTarget, onLink: () => Promise<void>) {
      renderActions(rect, [
        {
          id: "pdf-link",
          label: target.label,
          icon: "link",
          variant: target.mode === "selection" ? "primary" : "default",
          title:
            target.mode === "selection"
              ? "将笔记中选中的总结文字链接到右侧 PDF 中当前选中的原文段落"
              : "将笔记中选中的总结文字链接到当前阅读的 PDF 页面",
          onClick: onLink,
        },
      ]);
    },
    showActions: renderActions,
    hide,
    destroy() {
      cleanup.runAll();
    },
  };
}
