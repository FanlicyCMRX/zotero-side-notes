/**
 * Lightweight, reusable Folder-Grouped Note Directory Browser (`createNoteBrowser`).
 * Used by the Secondary Split Pane (Pane B) to pick any library note for side-by-side
 * dual-note editing & note-to-note linking, matching the exact native visual language of
 * Zotero Side Notes' primary browser (using <div role="button"> so Gecko never collapses
 * multi-line card bodies).
 */

import type { NoteSummary, StableItemKey } from "../types";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml, createSvgIcon, SVG_NS } from "../utils";

export interface NoteBrowserOptions {
  doc: Document;
  onSelect: (noteKey: StableItemKey) => void;
  onLoadAllNotes: () => Promise<NoteSummary[]>;
  onClose?: () => void;
}

export interface NoteBrowserHandle {
  el: HTMLElement;
  update: (params: {
    paperNotes: NoteSummary[];
    libraryID: number | null;
    primaryKey: StableItemKey | null;
    secondaryKey: StableItemKey | null;
    visible: boolean;
  }) => void;
  focusSearch: () => void;
  invalidateCache: () => void;
  destroy: () => void;
}

const UNFILED_FOLDER = "未分类";

function createPaperIcon(doc: Document): SVGSVGElement {
  return createSvgIcon(
    doc,
    [
      "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z",
      "M14 2v6h6",
      "M8 13h8",
      "M8 17h6",
    ],
    14,
    "1.6"
  );
}

function createFolderIcon(doc: Document, open = false): SVGSVGElement {
  return createSvgIcon(
    doc,
    open
      ? ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3V7Z", "M3 10h18l-1.6 7.5A2 2 0 0 1 17.4 19H6.6a2 2 0 0 1-2-1.5L3 10Z"]
      : ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"],
    13.5,
    "1.7"
  );
}

function createStandaloneNoteIcon(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  const body = doc.createElementNS(SVG_NS, "path");
  body.setAttribute(
    "d",
    "M5 3.5h14a1.5 1.5 0 0 1 1.5 1.5v11.5L15.5 21H5A1.5 1.5 0 0 1 3.5 19.5V5A1.5 1.5 0 0 1 5 3.5Z"
  );
  body.setAttribute("stroke", "currentColor");
  body.setAttribute("stroke-width", "1.6");
  body.setAttribute("stroke-linejoin", "round");

  const band = doc.createElementNS(SVG_NS, "path");
  band.setAttribute("d", "M4.2 4.5C4.2 3.9 4.7 3.5 5.3 3.5h13.4c.6 0 1.1.4 1.1 1v3.3H4.2V4.5Z");
  band.setAttribute("fill", "#f5b700");

  const fold = doc.createElementNS(SVG_NS, "path");
  fold.setAttribute("d", "M15.5 21v-4.5H20");
  fold.setAttribute("stroke", "currentColor");
  fold.setAttribute("stroke-width", "1.5");
  fold.setAttribute("stroke-linejoin", "round");

  svg.append(band, body, fold);
  return svg;
}

function formatShortTime(raw?: string): string {
  if (!raw) return "";
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw.trim()) ? raw.trim().replace(" ", "T") + "Z" : raw.trim();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startTarget) / 86400000);
  if (diffDays === 0) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function createNoteBrowser(opts: NoteBrowserOptions): NoteBrowserHandle {
  const { doc } = opts;
  const cleanup = new CleanupManager();

  const root = createHtml(doc, "div", "zsn-notes-browser zsn-sec-browser");
  root.hidden = true;

  // Search Bar
  const searchBar = createHtml(doc, "div", "zsn-browser-search-bar");
  const searchBox = createHtml(doc, "div", "zsn-browser-search-box");
  const searchIcon = createHtml(doc, "span", "zsn-browser-search-icon");
  searchIcon.appendChild(
    createSvgIcon(doc, ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z", "m21 21-4.35-4.35"], 14, "1.8")
  );
  const searchInput = createHtml(doc, "input", "zsn-browser-search-input");
  searchInput.type = "text";
  searchInput.placeholder = "搜索对比笔记（标题 / 摘要 / 文件夹）";
  searchInput.setAttribute("aria-label", "搜索对比笔记");
  searchInput.autocomplete = "off";

  const clearBtn = createHtml(doc, "button", "zsn-browser-search-clear");
  clearBtn.type = "button";
  clearBtn.title = "清空搜索";
  clearBtn.hidden = true;
  clearBtn.appendChild(createSvgIcon(doc, ["M18 6 6 18", "M6 6l12 12"], 12, "2"));

  searchBox.append(searchIcon, searchInput, clearBtn);
  searchBar.appendChild(searchBox);

  const listWrap = createHtml(doc, "div", "zsn-browser-body");
  root.append(searchBar, listWrap);

  let paperNotes: NoteSummary[] = [];
  let allLibraryNotes: NoteSummary[] | null = null;
  let lastLibraryID: number | null = null;
  let primaryKey: StableItemKey | null = null;
  let secondaryKey: StableItemKey | null = null;
  let expandedFolder: string | null = null;
  let folderListHeight = 0;
  let draggingResizer = false;
  let dragStartY = 0;
  let dragStartHeight = 0;
  let dragMaxHeight = 320;
  let activeCollapsedWrap: HTMLElement | null = null;
  let activeResizerEl: HTMLElement | null = null;
  let itemSectionOpen = false;
  let loadToken = 0;

  const getMergedNotes = (): NoteSummary[] => {
    const map = new Map<string, NoteSummary>();
    if (allLibraryNotes) {
      for (const n of allLibraryNotes) map.set(n.stableKey, n);
    }
    for (const n of paperNotes) {
      const existing = map.get(n.stableKey);
      if (!existing) map.set(n.stableKey, n);
      else {
        map.set(n.stableKey, {
          ...existing,
          kind: n.kind === "better-notes-main" ? "better-notes-main" : existing.kind,
          parentTitle: existing.parentTitle || n.parentTitle,
          snippet: existing.snippet || n.snippet,
          collections: existing.collections?.length ? existing.collections : n.collections,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.dateModified || "").localeCompare(a.dateModified || "")
    );
  };

  const makeCard = (note: NoteSummary) => {
    const card = createHtml(doc, "div", "zsn-note-card");
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    const isSecondary = note.stableKey === secondaryKey;
    const isPrimary = note.stableKey === primaryKey;
    if (isSecondary) card.classList.add("zsn-selected");
    if (isPrimary) card.classList.add("zsn-in-other-pane");

    const isChild = Boolean(note.parentStableKey);
    const cardHeader = createHtml(doc, "div", "zsn-card-header");
    const iconWrap = createHtml(doc, "span", "zsn-card-icon");
    iconWrap.appendChild(isChild ? createPaperIcon(doc) : createStandaloneNoteIcon(doc));

    const headerText = createHtml(doc, "span", "zsn-card-header-text");
    const headerLabel = isChild ? note.parentTitle || "论文条目" : note.title || "未命名笔记";
    headerText.textContent = headerLabel;
    headerText.title = headerLabel;

    cardHeader.append(iconWrap, headerText);
    if (note.kind === "better-notes-main") {
      const bnBadge = createHtml(doc, "span", "zsn-card-bn-badge");
      bnBadge.textContent = "BN";
      cardHeader.appendChild(bnBadge);
    }
    if (isPrimary) {
      const badge = createHtml(doc, "span", "zsn-card-pane-badge");
      badge.textContent = "另一侧已打开";
      cardHeader.appendChild(badge);
    } else if (isSecondary) {
      const badge = createHtml(doc, "span", "zsn-card-pane-badge zsn-active");
      badge.textContent = "当前对比";
      cardHeader.appendChild(badge);
    }

    const cardBody = createHtml(doc, "div", "zsn-card-body");
    if (isChild) {
      const titleEl = createHtml(doc, "div", "zsn-card-title");
      titleEl.textContent = note.title || "未命名笔记";
      cardBody.appendChild(titleEl);
    }
    if (note.snippet) {
      const snip = createHtml(doc, "div", "zsn-card-snippet");
      snip.textContent = note.snippet;
      cardBody.appendChild(snip);
    }
    const time = formatShortTime(note.dateModified);
    if (time) {
      const timeEl = createHtml(doc, "div", "zsn-card-time");
      timeEl.textContent = time;
      cardBody.appendChild(timeEl);
    }

    card.append(cardHeader, cardBody);
    card.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      opts.onSelect(note.stableKey);
    });
    card.addEventListener("keydown", (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        opts.onSelect(note.stableKey);
      }
    });
    return card;
  };

  const makeFolderHeader = (folder: string, count: number, isOpen: boolean, onToggle: () => void) => {
    const hdr = createHtml(doc, "div", "zsn-folder-header");
    if (isOpen) hdr.classList.add("zsn-folder-open");
    hdr.setAttribute("role", "button");
    hdr.setAttribute("tabindex", "0");
    hdr.setAttribute("aria-expanded", String(isOpen));

    const icon = createHtml(doc, "span", "zsn-folder-icon");
    icon.appendChild(createFolderIcon(doc, isOpen));

    const nameEl = createHtml(doc, "span", "zsn-folder-name");
    nameEl.title = folder;
    const parts = folder.split(" / ");
    if (parts.length > 1) {
      const prefix = createHtml(doc, "span", "zsn-folder-prefix");
      prefix.textContent = parts.slice(0, -1).join(" / ") + " / ";
      const leaf = createHtml(doc, "span", "zsn-folder-leaf");
      leaf.textContent = parts[parts.length - 1]!;
      nameEl.append(prefix, leaf);
    } else {
      nameEl.textContent = folder;
    }

    const countEl = createHtml(doc, "span", "zsn-folder-count");
    countEl.textContent = String(count);

    const arrow = createHtml(doc, "span", "zsn-folder-chevron");
    arrow.classList.toggle("zsn-expanded", isOpen);
    arrow.appendChild(createSvgIcon(doc, ["m6 9 6 6 6-6"], 12.5, "1.8"));

    hdr.append(icon, nameEl, countEl, arrow);
    hdr.addEventListener("click", onToggle);
    hdr.addEventListener("keydown", (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onToggle();
      }
    });
    return hdr;
  };

  function applyFolderHeight(wrap: HTMLElement) {
    wrap.style.height = folderListHeight + "px";
    wrap.style.maxHeight = "78%";
    wrap.style.flex = "0 0 auto";
  }

  function stopResize() {
    if (!draggingResizer) return;
    draggingResizer = false;
    activeResizerEl?.classList.remove("zsn-dragging");
  }

  const dragTarget = doc.defaultView || doc;
  cleanup.addListener(dragTarget, "mousemove", (event) => {
    if (!draggingResizer || !activeCollapsedWrap) return;
    const height = dragStartHeight + (event as MouseEvent).clientY - dragStartY;
    folderListHeight = Math.max(36, Math.min(dragMaxHeight, height));
    applyFolderHeight(activeCollapsedWrap);
  }, true);
  cleanup.addListener(dragTarget, "mouseup", stopResize, true);
  cleanup.addListener(dragTarget, "blur", stopResize);

  const render = () => {
    stopResize();
    activeCollapsedWrap = null;
    activeResizerEl = null;
    listWrap.replaceChildren();
    const query = searchInput.value.trim().toLowerCase();
    clearBtn.hidden = !query;
    const allNotes = getMergedNotes();

    if (query) {
      const tokens = query.split(/\s+/).filter(Boolean);
      const matched = allNotes.filter(n => {
        const hay = `${n.title || ""} ${n.snippet || ""} ${n.parentTitle || ""} ${(n.collections || []).join(" ")}`.toLowerCase();
        return tokens.every(tok => hay.includes(tok));
      });
      const resWrap = createHtml(doc, "div", "zsn-search-results");
      if (!matched.length) {
        const empty = createHtml(doc, "div", "zsn-section-empty");
        empty.textContent = "未找到匹配的笔记";
        resWrap.appendChild(empty);
      } else {
        for (const n of matched) resWrap.appendChild(makeCard(n));
      }
      listWrap.appendChild(resWrap);
      return;
    }

    // 1. Current Paper Notes section
    const currentItemNotes = paperNotes.filter(n => n.kind === "child");
    if (currentItemNotes.length) {
      const sec = createHtml(doc, "div", "zsn-browser-section zsn-item-section");
      const hdr = createHtml(doc, "div", "zsn-section-header");
      const title = createHtml(doc, "span", "zsn-section-title");
      title.textContent = `条目笔记 (${currentItemNotes.length})`;
      const chev = createHtml(doc, "span", "zsn-section-icon-btn zsn-section-chevron");
      chev.classList.toggle("zsn-expanded", itemSectionOpen);
      chev.appendChild(createSvgIcon(doc, ["m6 9 6 6 6-6"], 14, "1.8"));
      hdr.append(title, chev);
      hdr.addEventListener("click", () => {
        itemSectionOpen = !itemSectionOpen;
        render();
      });
      sec.appendChild(hdr);
      if (itemSectionOpen) {
        const cards = createHtml(doc, "div", "zsn-section-cards");
        for (const n of currentItemNotes) cards.appendChild(makeCard(n));
        sec.appendChild(cards);
      }
      listWrap.appendChild(sec);
    }

    // 2. All Library Notes grouped by Zotero Collection Folder
    const allSec = createHtml(doc, "div", "zsn-browser-section zsn-all-section");
    const allHdr = createHtml(doc, "div", "zsn-section-header");
    const allTitle = createHtml(doc, "span", "zsn-section-title");
    allTitle.textContent = allLibraryNotes === null ? "所有笔记（加载中…）" : `所有笔记 (${allNotes.length})`;
    allHdr.appendChild(allTitle);
    allSec.appendChild(allHdr);

    const groups = new Map<string, NoteSummary[]>();
    for (const n of allNotes) {
      const folders = n.collections?.length ? n.collections : [UNFILED_FOLDER];
      for (const f of folders) {
        const arr = groups.get(f) ?? [];
        arr.push(n);
        groups.set(f, arr);
      }
    }

    const folderNames = Array.from(groups.keys()).sort((a, b) => {
      if (a === UNFILED_FOLDER) return 1;
      if (b === UNFILED_FOLDER) return -1;
      return a.localeCompare(b, "zh-CN", { numeric: true });
    });

    if (expandedFolder && !groups.has(expandedFolder)) expandedFolder = null;

    const folderList = createHtml(doc, "div", "zsn-folder-list");
    const collapsedNames = expandedFolder ? folderNames.filter(f => f !== expandedFolder) : folderNames;

    if (collapsedNames.length) {
      const collapsedWrap = createHtml(doc, "div", "zsn-collapsed-folders");
      for (const folder of collapsedNames) {
        const notes = groups.get(folder)!;
        collapsedWrap.appendChild(
          makeFolderHeader(folder, notes.length, false, () => {
            expandedFolder = folder;
            render();
          })
        );
      }
      folderList.appendChild(collapsedWrap);
      if (expandedFolder && groups.has(expandedFolder)) {
        collapsedWrap.classList.add("zsn-has-expanded");
        if (folderListHeight > 0) applyFolderHeight(collapsedWrap);
        const resizer = createHtml(doc, "div", "zsn-folder-resizer");
        resizer.setAttribute("role", "separator");
        resizer.setAttribute("aria-orientation", "horizontal");
        resizer.title = "上下拖动调节目录栏高度（双击恢复默认）";
        resizer.appendChild(createHtml(doc, "span", "zsn-folder-resizer-grip"));
        resizer.addEventListener("mousedown", (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          dragStartY = event.clientY;
          dragStartHeight = collapsedWrap.getBoundingClientRect().height;
          dragMaxHeight = Math.max(80, Math.floor((folderList.getBoundingClientRect().height || 400) * 0.78));
          draggingResizer = true;
          activeCollapsedWrap = collapsedWrap;
          activeResizerEl = resizer;
          resizer.classList.add("zsn-dragging");
        });
        resizer.addEventListener("dblclick", () => {
          folderListHeight = 0;
          render();
        });
        folderList.appendChild(resizer);
      }
    }

    if (expandedFolder && groups.has(expandedFolder)) {
      const notes = groups.get(expandedFolder)!;
      const expandedWrap = createHtml(doc, "div", "zsn-expanded-folder");
      expandedWrap.appendChild(
        makeFolderHeader(expandedFolder, notes.length, true, () => {
          expandedFolder = null;
          render();
        })
      );
      const cardsWrap = createHtml(doc, "div", "zsn-folder-cards zsn-expanded-cards");
      for (const n of notes) cardsWrap.appendChild(makeCard(n));
      expandedWrap.appendChild(cardsWrap);
      folderList.appendChild(expandedWrap);
    }

    if (!folderNames.length) {
      const empty = createHtml(doc, "div", "zsn-section-empty");
      empty.textContent = allLibraryNotes === null ? "正在加载文库笔记…" : "暂无可对比的笔记";
      folderList.appendChild(empty);
    }

    allSec.appendChild(folderList);
    listWrap.appendChild(allSec);
  };

  const refreshLibraryNotes = () => {
    const token = ++loadToken;
    void opts.onLoadAllNotes().then(notes => {
      if (token !== loadToken) return;
      allLibraryNotes = notes;
      if (!root.hidden) render();
    }).catch(() => {});
  };

  cleanup.addListener(searchInput, "input", () => render());
  cleanup.addListener(searchInput, "keydown", (ev) => {
    const e = ev as KeyboardEvent;
    if (e.key === "Escape") {
      e.preventDefault();
      if (searchInput.value) {
        searchInput.value = "";
        render();
      } else {
        opts.onClose?.();
      }
    } else if (e.key === "Enter") {
      const firstCard = listWrap.querySelector<HTMLElement>(".zsn-note-card");
      if (firstCard) {
        e.preventDefault();
        firstCard.click();
      }
    }
  });
  cleanup.addListener(clearBtn, "mousedown", (e) => e.preventDefault());
  cleanup.addListener(clearBtn, "click", (e) => {
    e.stopPropagation();
    searchInput.value = "";
    searchInput.focus();
    render();
  });

  return {
    el: root,
    update(params) {
      paperNotes = params.paperNotes;
      primaryKey = params.primaryKey;
      secondaryKey = params.secondaryKey;
      if (lastLibraryID !== params.libraryID) {
        lastLibraryID = params.libraryID;
        allLibraryNotes = null;
      }
      const wasHidden = root.hidden;
      root.hidden = !params.visible;
      if (params.visible) {
        if (wasHidden || allLibraryNotes === null) refreshLibraryNotes();
        render();
      }
    },
    focusSearch() {
      searchInput.focus();
    },
    invalidateCache() {
      allLibraryNotes = null;
    },
    destroy() {
      loadToken++;
      cleanup.runAll();
      root.remove();
    },
  };
}
