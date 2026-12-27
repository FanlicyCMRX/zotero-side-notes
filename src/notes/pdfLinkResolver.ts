import type { PaperContext, PdfLinkAnnotation, PdfLinkTarget } from "../types";

function validPage(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function cloneRects(rects: unknown): number[][] | undefined {
  const len = (rects as any)?.length;
  if (!Number.isSafeInteger(len) || len <= 0) return;
  const result: number[][] = [];
  for (let i = 0; i < len; i++) {
    const rect = (rects as any)[i];
    if (!rect || rect.length !== 4) return;
    const copy = [rect[0], rect[1], rect[2], rect[3]];
    if (!copy.every(Number.isFinite)) return;
    result.push(copy);
  }
  return result;
}

function findById(list: any, id: unknown): any {
  const len = list?.length;
  if (typeof len !== "number") return undefined;
  for (let i = 0; i < len; i++) {
    if (list[i]?.id === id) return list[i];
  }
  return undefined;
}

export function resolvePdfLinkTarget(win: any, paper: PaperContext | null): PdfLinkTarget | null {
  try {
    if (!paper) return null;
    const z = (globalThis as any).Zotero;
    const attachment = z?.Items?.get?.(paper.attachmentItemID);
    if (!attachment) return null;
    const attachmentURI = z.URI?.getItemURI?.(attachment);
    if (!attachmentURI) return null;
    const parent = paper.targetItemID !== paper.attachmentItemID && z.Items.get(paper.targetItemID);
    const citationURI = parent && z.URI.getItemURI(parent);
    const matches = (r: any) => r?.tabID === paper.tabID || r?._tabID === paper.tabID ||
      (r?._item?.id ?? r?.itemID ?? r?._itemID) === paper.attachmentItemID;
    const tabReader = z.Reader?.getByTabID?.(paper.tabID);
    const reader = matches(tabReader) ? tabReader : matches(win?.reader) ? win.reader
      : z.Reader?._readers?.find(matches);
    if (!reader) return null;
    const internal = reader._internalReader;
    const secondary = internal?._lastViewPrimary === false && internal?._secondaryView;
    const view = secondary || internal?._primaryView;
    let selected: any;
    // 1) Zotero 10 PDFView stores live text selections in `_selectionRanges`
    try {
      if (view?._nativeTextSelection?.hasSelection?.()) view._nativeTextSelection.syncNow?.();
      const ranges = view?._selectionRanges;
      if (ranges && ranges.length > 0 && !ranges[0]?.collapsed) {
        selected = view._getAnnotationFromSelectionRanges?.(ranges, "highlight") || ranges[0];
      }
    } catch {
      // PDF view may not have an active text range.
    }
    // 2) Zotero Reader state caches the live selection popup's annotation payload
    if (!validPage(selected?.position?.pageIndex)) {
      const popup = secondary
        ? internal?._state?.secondaryViewSelectionPopup
        : internal?._state?.primaryViewSelectionPopup;
      if (validPage(popup?.annotation?.position?.pageIndex)) selected = popup.annotation;
    }
    // 3) EPUB / Snapshot HTML view live text selection
    if (!validPage(selected?.position?.pageIndex)) {
      try {
        selected = view?._getAnnotationFromTextSelection?.("highlight");
      } catch {
        // Reader may have already cleared the live text range.
      }
    }
    // 4) Currently selected existing annotation (PDF array or EPUB map)
    if (!validPage(selected?.position?.pageIndex)) {
      const id = view?._selectedAnnotationIDs?.[0] ?? internal?._state?.selectedAnnotationIDs?.[0];
      if (id != null) {
        selected = view?._annotationsByID?.get?.(id) ||
          findById(view?._annotations, id) ||
          findById(internal?._state?.annotations, id);
      }
    }

    const rects = validPage(selected?.position?.pageIndex) ? cloneRects(selected.position.rects) : undefined;
    const stats = secondary ? internal?._state?.secondaryViewStats : internal?._state?.primaryViewStats;
    const pdfPageNum = view?._iframeWindow?.PDFViewerApplication?.pdfViewer?.currentPageNumber;
    const pageIndex = rects ? selected.position.pageIndex
      : validPage(stats?.pageIndex) ? stats.pageIndex
      : validPage(view?._currentPageIndex) ? view._currentPageIndex
      : (typeof pdfPageNum === "number" && Number.isInteger(pdfPageNum) && pdfPageNum >= 1 ? pdfPageNum - 1 : undefined);
    if (!validPage(pageIndex)) return null;
    const pageLabel = String((rects ? selected : validPage(stats?.pageIndex) ? stats : undefined)?.pageLabel || "").trim() ||
      String(view?._getPageLabel?.(pageIndex, true) || "").trim() ||
      String(pageIndex + 1);
    const annotation: PdfLinkAnnotation = {
      attachmentURI,
      position: rects ? { pageIndex, rects } : { pageIndex },
      pageLabel,
      ...(citationURI ? { citationItem: { uris: [citationURI] } } : {}),
    };
    return rects
      ? { mode: "selection", label: "链接选中原文 · p." + pageLabel, pageLabel, annotation }
      : { mode: "pdf", label: "链接当前 PDF · 第 " + pageLabel + " 页", pageLabel, annotation };
  } catch {
    return null;
  }
}

const SKIP_LINK_WRAP_SELECTOR =
  "[data-annotation], [data-citation], .citation, a[href], .math, .katex, pre, code, style, script";

export interface SelectedTextSegment {
  node: Text;
  start: number;
  end: number;
  text: string;
}

/**
 * Splits a live DOM selection Range into per-text-node sub-ranges (skipping whitespace-only
 * and protected nodes like existing annotations, citations, math, and code) so multi-bullet
 * and multi-paragraph selections can be linked in reverse order without merging blocks or
 * losing inline formatting.
 */
export function collectSelectedTextSegments(range: Range, doc: Document): SelectedTextSegment[] {
  const segments: SelectedTextSegment[] = [];
  const pushNode = (tn: Text) => {
    const value = tn.nodeValue || "";
    const start = tn === range.startContainer ? range.startOffset : 0;
    const end = tn === range.endContainer ? range.endOffset : value.length;
    if (end <= start) return;
    const text = value.slice(start, end);
    if (!text.trim()) return;
    if (tn.parentElement?.closest?.(SKIP_LINK_WRAP_SELECTOR)) return;
    segments.push({ node: tn, start, end, text });
  };

  if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
    pushNode(range.startContainer as Text);
    return segments;
  }

  const root = range.commonAncestorContainer;
  if (!root) return segments;

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      let inside = true;
      try {
        if (typeof range.intersectsNode === "function") inside = range.intersectsNode(node);
      } catch {
        inside = false;
      }
      if (inside) pushNode(node as Text);
      return;
    }
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.matches?.(SKIP_LINK_WRAP_SELECTOR)) return;
    }
    for (const child of Array.from(node.childNodes || [])) visit(child);
  };

  if (typeof doc.createTreeWalker === "function" && root.nodeType === 1) {
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    let cur = walker.nextNode();
    while (cur) {
      let inside = true;
      try {
        if (typeof range.intersectsNode === "function") inside = range.intersectsNode(cur);
      } catch {
        inside = false;
      }
      if (inside) pushNode(cur as Text);
      cur = walker.nextNode();
    }
  } else {
    visit(root);
  }
  return segments;
}

export function buildLinkedNoteSpanHtml(selectedText: string, annotation: PdfLinkAnnotation): string {
  if (!selectedText.trim() || !annotation?.attachmentURI) return "";
  const cleanAnnotation = { ...annotation, color: undefined };
  const encoded = encodeURIComponent(JSON.stringify(cleanAnnotation));
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // Use Zotero's native `underline_annotation` (`span.underline[data-annotation]`):
  // - Supports Zotero's native `[Go to Page | Unlink]` popup & SQLite persistence
  // - Unlike `span.highlight`, Zotero's Fy plugin never strips it when unquoted
  // - Wrapped in <p> so insertHTML(undefined, html) opens only <p> via Slice(..., 1, 1);
  //   multi-line selections split cleanly into linked paragraphs so line structure survives.
  const lines = selectedText.split(/\r?\n/);
  if (lines.length === 1) {
    return `<p><span class="underline" data-annotation="${encoded}">${esc(lines[0]!)}</span></p>`;
  }
  return lines
    .map((line) =>
      line.trim()
        ? `<p><span class="underline" data-annotation="${encoded}">${esc(line)}</span></p>`
        : "<p></p>"
    )
    .join("");
}
