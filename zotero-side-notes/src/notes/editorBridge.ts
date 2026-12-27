import { highlightCodeToZoteroNoteHtml } from "../code/syntaxEngine";
import { getPref, rememberCodeLang } from "../prefs";
import { attachWordMathClipboard } from "./wordMathClipboard";
import { attachCodeNodeInteraction, replaceCodeBlockInDom } from "./codeNodeInteraction";
import type { EditorBridgeHandle, EditorMountOptions, InsertResult, NoteSelectionOptions, PdfLinkAnnotation } from "../types";
import { buildLinkedNoteSpanHtml } from "./pdfLinkResolver";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { IdempotencyGuard, makeStableKey } from "./bindingPolicy";
import { lookupNote, validNote } from "./noteResolver";
import { sanitizeHtmlForZotero } from "../capture/contentConverter";
import { attachNoteSelectionSync, linkableNoteSegments } from "../capture/noteToAiBridge";
import { buildMathNoteHtml } from "../ui/mathCatalog";
import { attachMathNodeInteraction, canChangeMathDisplayMode, readMathLatex, replaceMathNodeInDom } from "./mathNodeInteraction";
import { SVG_NS } from "../utils";
import { attachImageNodeInteraction, replaceNoteImage, type ImageTarget } from "./imageNodeInteraction";
import { attachImageLayoutController } from "./imageLayout";
import { IMAGE_LAYOUT_CSS } from "./imageLayoutStyles";
import type { NoteAnchor, NoteSelectionSnapshot, PaneId, SelectionViewportRect, StableItemKey } from "../types";
import { applyNoteLinkToEditor, attachNoteLinkClickInterceptor, captureEditorSelectionSnapshot,
  createStagedHighlightController, removeNoteLinkFromEditor, revealAnchorInEditor } from "./editorLinkAdapter";

const guard = new IdempotencyGuard(1800);
const pending = new Set<string>();
const env = globalThis as any;
let codeTokenSequence = 0;
function saveCodeLanguage(key: string, block: ReturnType<typeof highlightCodeToZoteroNoteHtml>) {
  // Preference failures must not make a completed write appear retryable.
  try { rememberCodeLang(key, block.codeHash, block.language); }
  catch (error) { env.Zotero?.logError?.(error); }
}
let mathTokenSequence = 0;
let imageTokenSequence = 0;

const VOID_HTML_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

const NON_P_BLOCK_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6",
  "pre", "blockquote", "ul", "ol", "li",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "hr", "section", "article", "header", "footer", "aside", "nav",
  "figure", "figcaption", "dl", "dt", "dd",
]);

interface SimpleHtmlNode {
  kind: "text" | "element";
  tag?: string;
  children?: SimpleHtmlNode[];
}

function parseTopHtmlStructure(html: string): SimpleHtmlNode[] {
  const root: SimpleHtmlNode = { kind: "element", tag: "#root", children: [] };
  const stack: SimpleHtmlNode[] = [root];
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf("<", i);
    const parent = stack[stack.length - 1]!;
    if (lt === -1) {
      if (html.slice(i).trim()) parent.children!.push({ kind: "text" });
      break;
    }
    if (lt > i && html.slice(i, lt).trim()) {
      parent.children!.push({ kind: "text" });
    }
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt));
    if (!match) {
      parent.children!.push({ kind: "text" });
      i = lt + 1;
      continue;
    }
    let gt = lt + match[0].length;
    let quote: string | null = null;
    while (gt < html.length) {
      const ch = html[gt]!;
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      gt++;
    }
    if (gt >= html.length) {
      parent.children!.push({ kind: "text" });
      break;
    }
    const isClosing = Boolean(match[1]);
    const tag = match[2]!.toLowerCase();
    const selfClosing = html[gt - 1] === "/" || VOID_HTML_TAGS.has(tag);
    if (isClosing) {
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]!.tag === tag) {
          stack.length = k;
          break;
        }
      }
    } else {
      const node: SimpleHtmlNode = { kind: "element", tag, children: [] };
      parent.children!.push(node);
      if (!selfClosing) stack.push(node);
    }
    i = gt + 1;
  }

  return root.children!;
}

function flattenTransparentDivs(nodes: SimpleHtmlNode[]): SimpleHtmlNode[] {
  const out: SimpleHtmlNode[] = [];
  for (const node of nodes) {
    if (node.kind === "element" && node.tag === "div") {
      out.push(...flattenTransparentDivs(node.children || []));
    } else {
      out.push(node);
    }
  }
  return out;
}

/**
 * Ensures HTML sent to Zotero's `insertHTML` (without `pos`) has openable `<p>` edges.
 * When `pos` is omitted, Zotero parses the fragment and builds `Slice(nodes, 1, 1)` to
 * insert at the last ProseMirror caret; non-`<p>` boundary blocks (headings, lists, tables,
 * display math, code blocks, blockquotes, `<hr>`) would otherwise be sliced open or fail.
 */
export function prepareCaretInsertHtml(html: string): string {
  const trimmed = html.trim();
  if (!trimmed) return "";
  const top = parseTopHtmlStructure(trimmed);
  if (!top.length) return trimmed;
  const hasBlockOrDiv = top.some(
    (node) =>
      node.kind === "element" &&
      (node.tag === "p" || node.tag === "div" || NON_P_BLOCK_TAGS.has(node.tag!))
  );
  if (!hasBlockOrDiv) return `<p>${trimmed}</p>`;
  const effective = flattenTransparentDivs(top);
  if (!effective.length) return trimmed;
  const first = effective[0]!;
  const last = effective[effective.length - 1]!;
  const needsLeadingP = first.kind === "element" && NON_P_BLOCK_TAGS.has(first.tag!);
  const needsTrailingP = last.kind === "element" && NON_P_BLOCK_TAGS.has(last.tag!);
  return `${needsLeadingP ? "<p></p>" : ""}${trimmed}${needsTrailingP ? "<p></p>" : ""}`;
}

export class EditorBridge implements EditorBridgeHandle {
  constructor(private readonly onEditorScroll?: () => void) {}

  private editor: any = null;
  private item: any = null;
  private readOnly = false;
  private applyingLink = false;
  private iframeCleanup: CleanupManager | null = null;
  private enhancedIframeWin: Window | null = null;
  private enhancedIframeDoc: Document | null = null;
  private enhancedCallback: EditorMountOptions["onNoteSelectionChange"] | undefined;
  private onOpenCodePalette?: EditorMountOptions["onOpenCodePalette"];
  private onEditCodeBlock?: EditorMountOptions["onEditCodeBlock"];
  private enhancedCodeCallback?: EditorMountOptions["onOpenCodePalette"];
  private activeCodeEdit?: {
    token: string;
    generation: number;
    noteKey: string;
    document: Document;
    root: HTMLElement;
    element: Element;
    original: string;
  };
  private enhancedMathCallback?: EditorMountOptions["onOpenMathPalette"];
  private syncToolbarMathBtn?: () => void;
  private editorGeneration = 0;
  private mountGeneration = 0;
  private lastMountOptions?: EditorMountOptions;
  private recoveryAttempt = 0;
  private isRecovering = false;
  private onClickNoteLink?: EditorMountOptions["onClickNoteLink"];
  private onFocusPane?: EditorMountOptions["onFocusPane"];
  private stagedHighlight?: ReturnType<typeof createStagedHighlightController>;
  private readyInstance: any = null;
  private waiters = new Set<(ready: boolean) => void>();

  getGeneration() { return this.mountGeneration; }
  hasFocus() { return Boolean(this.enhancedIframeDoc?.hasFocus?.()); }

  private completeReady(inst: any) {
    this.readyInstance = inst;
    for (const finish of this.waiters) finish(Boolean(inst));
  }

  private resetMount() {
    this.mountGeneration++;
    this.applyingLink = false;
    this.completeReady(null);
    this.stagedHighlight?.(null);
    this.iframeCleanup?.runAll();
    this.iframeCleanup = null;
    this.stagedHighlight = undefined;
  }

  whenReady(expectedKey?: StableItemKey, signal?: AbortSignal): Promise<boolean> {
    if (!this.editor || signal?.aborted || (expectedKey && expectedKey !== this.getActiveNoteStableKey()))
      return Promise.resolve(false);
    if (this.linkFrame()) return Promise.resolve(true);
    return new Promise(resolve => {
      const abort = () => finish(false);
      const finish = (ready: boolean) => {
        this.waiters.delete(finish);
        signal?.removeEventListener("abort", abort);
        env.clearTimeout(timer);
        resolve(ready);
      };
      const timer = env.setTimeout(abort, 5000);
      this.waiters.add(finish);
      signal?.addEventListener("abort", abort);
    });
  }

  private linkFrame() {
    try {
      const inst = this.readyInstance;
      const iframeWin = this.enhancedIframeWin, iframeDoc = this.enhancedIframeDoc;
      if (inst && !inst._destroyed && inst === this.editor?.getCurrentInstance?.() &&
          iframeWin && iframeDoc && iframeWin.document === iframeDoc) return { inst, iframeWin, iframeDoc };
    } catch { /* Frame replaced. */ }
    return null;
  }

  captureSelectionSnapshot(pane: PaneId, viewportRect: SelectionViewportRect, fallbackText?: string, fallbackRawText?: string) {
    const frame = this.linkFrame(), noteKey = this.getActiveNoteStableKey();
    return frame && noteKey ? captureEditorSelectionSnapshot({ ...frame, pane, noteKey,
      generation: this.mountGeneration, viewportRect, fallbackText, fallbackRawText }) : null;
  }

  private async writeLink(href: string, snapshot?: NoteSelectionSnapshot, linkEl?: Element): Promise<InsertResult> {
    const key = this.getActiveNoteStableKey(), frame = this.linkFrame();
    const fail = (message: string): InsertResult => ({ ok: false, method: "failed", message });
    if (!frame || !key || this.readOnly || this.item.deleted || !this.item.isEditable() ||
        (snapshot && (snapshot.noteKey !== key || snapshot.generation !== this.mountGeneration)))
      return fail("笔记不可编辑或选段已失效");
    if (pending.has(key)) return fail("笔记正在写入，请稍后重试");
    pending.add(key);
    this.applyingLink = true;
    const generation = this.mountGeneration;
    const isCurrent = () => generation === this.mountGeneration && this.linkFrame()?.inst === frame.inst && !this.readOnly;
    try {
      const result = snapshot ? await applyNoteLinkToEditor({ ...frame, snapshot, href, isCurrent })
        : await removeNoteLinkFromEditor({ ...frame, href, linkEl });
      return { ...result, noteStableKey: key };
    } finally {
      pending.delete(key);
      if (generation === this.mountGeneration) this.applyingLink = false;
    }
  }

  applyNoteLink(snapshot: NoteSelectionSnapshot, href: string) { return this.writeLink(href, snapshot); }
  unlinkNoteLink(href: string, linkEl?: Element) { return this.writeLink(href, undefined, linkEl); }
  revealAnchor(anchor: NoteAnchor, signal?: AbortSignal) {
    const frame = this.linkFrame();
    return frame ? revealAnchorInEditor({ ...frame, anchor, signal }) : Promise.resolve(false);
  }
  setStagedHighlight(snapshot: NoteSelectionSnapshot | null) {
    this.stagedHighlight?.(snapshot?.generation === this.mountGeneration &&
      snapshot.noteKey === this.getActiveNoteStableKey() ? snapshot : null);
  }
  private onEditImage?: EditorMountOptions["onEditImage"];
  private activeImageEdit?: {
    token: string;
    generation: number;
    noteKey: string;
    target: ImageTarget;
  };
  private onEditMathFormula?: EditorMountOptions["onEditMathFormula"];
  private activeMathEdit?: {
    token: string;
    generation: number;
    noteKey: string;
    document: Document;
    root: HTMLElement;
    element: Element;
    originalLatex: string;
    originalDisplayMode: boolean;
  };

  private hideLinksContainer(editor: any) {
    const linksContainer = editor?.querySelector?.("#links-container") as HTMLElement | null;
    if (linksContainer) {
      linksContainer.hidden = true;
      linksContainer.style?.setProperty?.("display", "none", "important");
    }
  }

  setTabID(tabID: string) {
    if (!this.editor) return;
    this.editor.tabID = tabID;
    const inst = this.editor.getCurrentInstance?.();
    if (inst && !inst._destroyed) inst._tabID = tabID;
  }

  isHealthy(): boolean {
    const editor = this.editor;
    if (!editor || !this.item || editor._destroyed || editor.isConnected === false) return false;
    const frame = editor._iframe;
    if (!frame) return true;
    if (frame.isConnected === false || !frame.contentWindow) return false;
    const inst = editor.getCurrentInstance?.();
    if (!inst) return true;
    if (inst._destroyed || (inst._iframeWindow && inst._iframeWindow !== frame.contentWindow)) return false;
    if (this.readyInstance === inst) {
      const doc = inst._iframeWindow?.document;
      if (typeof doc?.querySelector === "function" && !doc.querySelector(".ProseMirror")) return false;
    }
    return true;
  }

  private canReuseEditor(existing: any, hostEl: HTMLElement): boolean {
    if (!existing || existing.parentElement !== hostEl || existing._destroyed || existing.isConnected === false) return false;
    const frame = existing._iframe;
    if (!frame) return true;
    if (frame.isConnected === false || !frame.contentWindow) return false;
    const inst = existing.getCurrentInstance?.();
    return !inst || !(inst._destroyed || (inst._iframeWindow && inst._iframeWindow !== frame.contentWindow));
  }

  async mountNote(options: EditorMountOptions) {
    const {
      doc, hostEl, noteItem, tabID, readOnly, forceRemount, onNoteSelectionChange,
      onOpenMathPalette, onEditMathFormula, onOpenCodePalette, onEditCodeBlock,
      onEditImage, onClickNoteLink, onFocusPane,
    } = options;
    const savedOptions = { ...options, forceRemount: undefined };
    this.lastMountOptions = savedOptions;
    if (!this.isRecovering) this.recoveryAttempt = 0;
    const nextReadOnly = !!readOnly || !noteItem.isEditable();
    const existing = this.editor;
    // Reuse the live <note-editor> in place so Zotero swaps the ProseMirror doc
    // inside the already-loaded iframe without reloading editor.html (zero flicker).
    const sameNote = Boolean(this.item?.id && this.item.id === noteItem.id);
    const canReuse = !forceRemount && this.canReuseEditor(existing, hostEl);

    if (canReuse) {
      this.onClickNoteLink = onClickNoteLink;
      this.onFocusPane = onFocusPane;
      this.onEditImage = onEditImage;
      this.onEditMathFormula = onEditMathFormula;
      this.onOpenCodePalette = onOpenCodePalette;
      this.onEditCodeBlock = onEditCodeBlock;
      if (sameNote && this.readOnly === nextReadOnly) {
        this.item = noteItem;
        this.setTabID(tabID);
        void this.enhanceEditorIframe(existing, onNoteSelectionChange, onOpenMathPalette, noteItem.id);
        return;
      }
      this.cancelMathEdit();
      this.cancelCodeEdit();
      this.cancelImageEdit();
      this.editorGeneration++;
      if (!sameNote) this.resetMount();
      this.saveSync();
      const previousInst = existing.getCurrentInstance?.() ?? null;
      this.item = noteItem;
      this.readOnly = nextReadOnly;
      try {
        const targetMode = this.readOnly ? "view" : "edit";
        if (existing.mode !== targetMode) existing.mode = targetMode;
        // Zotero's `set mode(val)` resets #links-container.hidden, so keep it hidden.
        this.hideLinksContainer(existing);
        existing.tabID = tabID;
        existing.item = noteItem;
        this.syncToolbarMathBtn?.();
        void this.enhanceEditorIframe(existing, onNoteSelectionChange, onOpenMathPalette, noteItem.id,
          sameNote ? undefined : previousInst);
        return;
      } catch {
        // Fall back to a fresh mount if in-place reuse throws.
      }
    }

    const attempt = this.recoveryAttempt;
    this.unmount();
    this.lastMountOptions = savedOptions;
    this.recoveryAttempt = attempt;
    const registry = doc.defaultView?.customElements;
    if (registry?.whenDefined && !registry.get?.("note-editor")) {
      let timer: any;
      try {
        await Promise.race([
          registry.whenDefined("note-editor"),
          new Promise(resolve => { timer = env.setTimeout(resolve, 2000); }),
        ]);
      } finally {
        env.clearTimeout(timer);
      }
      if (this.lastMountOptions !== savedOptions) return;
    }
    this.onClickNoteLink = onClickNoteLink;
    this.onFocusPane = onFocusPane;
    this.onEditImage = onEditImage;
    this.onEditMathFormula = onEditMathFormula;
    this.onOpenCodePalette = onOpenCodePalette;
    this.onEditCodeBlock = onEditCodeBlock;
    const editor = (doc as any).createXULElement("note-editor");
    this.editor = editor;
    this.item = noteItem;
    this.readOnly = nextReadOnly;
    try {
      editor.setAttribute("flex", "1");
      hostEl.appendChild(editor);
      editor.mode = this.readOnly ? "view" : "edit";
      editor.viewMode = "context";
      editor.tabID = tabID;
      editor.item = noteItem;
      this.hideLinksContainer(editor);
      void this.enhanceEditorIframe(editor, onNoteSelectionChange, onOpenMathPalette, noteItem.id, null);
    } catch (error) {
      this.unmount();
      throw error;
    }
  }

  private tryAutoRecoverBlankEditor(generation: number, editor: any) {
    if (editor !== this.editor || generation !== this.mountGeneration || !editor._iframe ||
        this.recoveryAttempt >= 1 || !this.lastMountOptions) return;
    const { hostEl } = this.lastMountOptions;
    if (hostEl.isConnected === false) return;
    if (typeof hostEl.closest === "function" && hostEl.closest('[hidden="true"], [collapsed="true"]')) return;
    if (typeof hostEl.getBoundingClientRect === "function") {
      const rect = hostEl.getBoundingClientRect();
      if (rect && (rect.width === 0 || rect.height === 0)) return;
    }
    this.recoveryAttempt++;
    this.isRecovering = true;
    void this.mountNote({ ...this.lastMountOptions, forceRemount: true })
      .catch(error => env.Zotero?.logError?.(error))
      .finally(() => { this.isRecovering = false; });
  }

  private async enhanceEditorIframe(
    editor: any,
    onSelectionChange?: EditorMountOptions["onNoteSelectionChange"],
    onOpenMathPalette?: EditorMountOptions["onOpenMathPalette"],
    expectedItemID?: number,
    previousInst?: any
  ) {
    const generation = this.mountGeneration;
    try {
      if (!editor.getCurrentInstance) return;
      let inst: any;
      for (let i = 0; i < 120 && editor === this.editor && generation === this.mountGeneration; i++) {
        const candidate = editor.getCurrentInstance?.();
        const switched =
          Boolean(candidate) &&
          (candidate !== previousInst ||
            (Boolean(expectedItemID) && candidate._item?.id === expectedItemID));
        if (
          switched &&
          (!expectedItemID || !candidate._item?.id || candidate._item.id === expectedItemID)
        ) {
          inst = candidate;
          break;
        }
        await new Promise((resolve) => env.setTimeout(resolve, 50));
      }
      if (!inst) return this.tryAutoRecoverBlankEditor(generation, editor);
      if (editor !== this.editor || generation !== this.mountGeneration) return;
      try {
        if (inst._initPromise) await inst._initPromise;
      } catch {
        return this.tryAutoRecoverBlankEditor(generation, editor);
      }
      if (generation !== this.mountGeneration || editor !== this.editor || editor.getCurrentInstance() !== inst) return;
      if (editor._iframe && editor._iframe.contentWindow !== inst._iframeWindow)
        return this.tryAutoRecoverBlankEditor(generation, editor);
      if (inst._destroyed) return;
      const iframeWin: Window | undefined = inst._iframeWindow;
      const iframeDoc: Document | undefined = iframeWin?.document;
      if (!iframeWin || !iframeDoc) return;
      if (editor._iframe && typeof iframeDoc.querySelector === "function" && iframeDoc.readyState === "complete") {
        for (let i = 0; !iframeDoc.querySelector(".ProseMirror"); i++) {
          if (i === 8) return this.tryAutoRecoverBlankEditor(generation, editor);
          await new Promise(resolve => env.setTimeout(resolve, 50));
          if (generation !== this.mountGeneration || editor !== this.editor || editor.getCurrentInstance() !== inst) return;
          if (editor._iframe?.contentWindow !== iframeWin || iframeWin.document !== iframeDoc)
            return this.tryAutoRecoverBlankEditor(generation, editor);
          if (inst._destroyed) return;
        }
      }
      // A WindowProxy may survive a document replacement.
      if (
        this.iframeCleanup &&
        this.enhancedIframeWin === iframeWin &&
        this.enhancedIframeDoc === iframeDoc &&
        this.enhancedCallback === onSelectionChange &&
        this.enhancedCodeCallback === this.onOpenCodePalette &&
        this.enhancedMathCallback === onOpenMathPalette
      ) {
        this.syncToolbarMathBtn?.();
        this.completeReady(inst);
        return;
      }
      this.iframeCleanup?.runAll();
      const scope = new CleanupManager();
      this.iframeCleanup = scope;
      this.enhancedIframeWin = iframeWin;
      this.enhancedIframeDoc = iframeDoc;
      this.enhancedCallback = onSelectionChange;
      this.enhancedMathCallback = onOpenMathPalette;
      this.enhancedCodeCallback = this.onOpenCodePalette;

      // The iframe-local rule covers both existing and subsequently recreated buttons,
      // and adds a subtle lossless indicator for linked note summaries.
      const style = iframeDoc.createElement("style");
      style.setAttribute("data-zsn-hide-bn-toggle", "true");
      style.textContent =
        `
        .popup-container .popup:has(a[href*="#zsn-note="]),
        .popup-container .link-popup:has(a[href*="#zsn-note="]),
        .popup-container .popup[data-zsn-hidden="true"],
        .link-popup[data-zsn-hidden="true"] {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
        ` +
        ".bn-toggle-left-pane { display: none !important; }" +
        ".ProseMirror img:not(.ProseMirror-separator) { cursor: zoom-in; transition: box-shadow 120ms ease; }" +
        ".ProseMirror img:not(.ProseMirror-separator):hover { box-shadow: 0 0 0 2px rgba(63, 63, 70, 0.28); }" +
        "math-inline:not(.ProseMirror-selectednode), math-display:not(.ProseMirror-selectednode) { cursor: pointer; border-radius: 4px; transition: background-color 120ms ease; }" +
        "math-inline:not(.ProseMirror-selectednode):hover, math-display:not(.ProseMirror-selectednode):hover { background-color: rgba(63, 63, 70, 0.08); }" +
        `
        span.underline[data-annotation],
        .ProseMirror a[href*="#zsn-note="],
        a[href*="#zsn-note="] {
          color: inherit !important;
          text-decoration: underline dotted rgba(63, 63, 70, 0.52) !important;
          text-decoration-thickness: 1.5px !important;
          text-underline-offset: 3px !important;
          border-bottom: none !important;
          background-color: transparent;
          border-radius: 3px;
          cursor: pointer;
          transition: background-color 120ms ease;
        }
        span.underline[data-annotation]:hover,
        .ProseMirror a[href*="#zsn-note="]:hover,
        a[href*="#zsn-note="]:hover {
          color: inherit !important;
          background-color: rgba(63, 63, 70, 0.08) !important;
        }
        .zsn-staged-highlight .zsn-staged-rect {
          background: rgba(39, 39, 42, 0.095);
          border-bottom: 1.5px solid rgba(39, 39, 42, 0.46);
          border-radius: 3px;
          box-sizing: border-box;
        }
        .zsn-anchor-flash-layer .zsn-flash-rect {
          background: rgba(245, 158, 11, 0.24);
          border-bottom: 1.5px solid rgba(217, 119, 6, 0.56);
          border-radius: 3px;
          box-sizing: border-box;
        }
        @media (prefers-color-scheme: dark) {
          span.underline[data-annotation],
          .ProseMirror a[href*="#zsn-note="],
          a[href*="#zsn-note="] {
            text-decoration-color: rgba(212, 212, 216, 0.55) !important;
          }
          span.underline[data-annotation]:hover,
          .ProseMirror a[href*="#zsn-note="]:hover,
          a[href*="#zsn-note="]:hover {
            background-color: rgba(255, 255, 255, 0.10) !important;
          }
          .zsn-staged-highlight .zsn-staged-rect {
            background: rgba(228, 228, 231, 0.16);
            border-bottom-color: rgba(228, 228, 231, 0.56);
          }
          .zsn-anchor-flash-layer .zsn-flash-rect {
            background: rgba(251, 191, 36, 0.25);
            border-bottom-color: rgba(251, 191, 36, 0.65);
          }
        }
        .ProseMirror pre:not(.math) {
          background: #f6f6f7; border: 1px solid rgba(24, 24, 27, 0.10); border-radius: 6px;
          padding: 11px 14px; margin: 8px 0; color: #18181b;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.7);
          transition: border-color 140ms ease; box-sizing: border-box; max-width: 100%;
          overflow-x: auto; white-space: pre; scrollbar-width: thin;
          font-family: ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          font-size: 0.9em; line-height: 1.56; tab-size: 4;
        }
        .ProseMirror pre:not(.math):hover { border-color: rgba(24, 24, 27, 0.18); }
        .zsn-code-overlay-bar {
          position: fixed; z-index: 1000; transform: translateX(-100%); display: inline-flex;
          align-items: center; gap: 2px; padding: 2px 4px; border-radius: 6px;
          background: rgba(255, 255, 255, 0.92); color: #3f3f46; border: 1px solid rgba(24, 24, 27, 0.10);
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.04);
          backdrop-filter: blur(12px) saturate(160%);
          font: 11px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
          white-space: nowrap; user-select: none;
        }
        .zsn-code-overlay-bar span {
          max-width: 9em; overflow: hidden; text-overflow: ellipsis;
          padding: 0 6px 0 4px; margin-inline-end: 2px;
          border-inline-end: 1px solid rgba(24, 24, 27, 0.10);
          font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
          font-size: 10.5px; font-weight: 500; color: #71717a;
        }
        .zsn-code-overlay-bar button {
          appearance: none; -moz-appearance: none; background: transparent; background-image: none;
          font: inherit; font-weight: 500; color: #27272a; border: 0;
          border-radius: 4px; padding: 2px 6px; cursor: pointer;
          transition: background-color 110ms ease, color 110ms ease;
        }
        .zsn-code-overlay-bar button:hover {
          background: rgba(24, 24, 27, 0.07); color: #18181b;
        }
        .zsn-code-overlay-bar[hidden], .zsn-code-overlay-bar [hidden] { display: none !important; }
        @media (prefers-color-scheme: dark) {
          .ProseMirror pre:not(.math) {
            background: #202124; border-color: rgba(255, 255, 255, 0.11); color: #e4e4e7;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
          }
          .ProseMirror pre:not(.math):hover { border-color: rgba(255, 255, 255, 0.20); }
          .ProseMirror pre:not(.math) span[style*="color"] { filter: brightness(1.55) saturate(1.08); }
          .zsn-code-overlay-bar {
            background: rgba(36, 37, 41, 0.92); color: #e4e4e7;
            border-color: rgba(255, 255, 255, 0.12);
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.36);
          }
          .zsn-code-overlay-bar span {
            color: #a1a1aa; border-inline-end-color: rgba(255, 255, 255, 0.12);
          }
          .zsn-code-overlay-bar button { color: #e4e4e7; }
          .zsn-code-overlay-bar button:hover {
            background: rgba(255, 255, 255, 0.11); color: #ffffff;
          }
        }
        :where(.zsn-editor-math-btn), :where(.zsn-editor-code-btn) {
          background: transparent; border: 0; display: inline-flex;
          align-items: center; justify-content: center; cursor: pointer;
        }
        .zsn-editor-math-btn[hidden] { display: none !important; }
        .toolbar[role="toolbar"],
        .toolbar {
          overflow: visible !important;
        }
        .toolbar[role="toolbar"] > .middle,
        .toolbar > .middle {
          flex: 1 1 auto;
          flex-wrap: nowrap !important;
          min-width: 0;
          overflow: visible !important;
          justify-content: center;
        }
        .toolbar > .middle > * { flex-shrink: 0; }
        .toolbar > .start,
        .toolbar > .end {
          flex-shrink: 0;
        }
        .toolbar > .start > .toolbar-button svg,
        .toolbar > .middle > .toolbar-button svg,
        .toolbar > .middle > .dropdown > .toolbar-button svg,
        .toolbar > .end > .toolbar-button svg,
        .toolbar > .end > .dropdown > .toolbar-button svg {
          flex-shrink: 0;
          transform-origin: center;
        }
        @media (max-width: 380px) {
          .toolbar[role="toolbar"],
          .toolbar {
            padding-inline: 3px !important;
            gap: 2px !important;
          }
          .toolbar > .start {
            width: auto !important;
            min-width: 0 !important;
          }
          .toolbar > .start:empty {
            width: 0 !important;
            display: none !important;
          }
          .toolbar > .middle {
            gap: 2px !important;
          }
          .toolbar > .middle > :not(:first-child) {
            margin-inline-start: 0 !important;
            margin-left: 0 !important;
            margin-right: 0 !important;
          }
          .toolbar > .end {
            gap: 2px !important;
          }
          .toolbar > .start > .toolbar-button,
          .toolbar > .middle > .toolbar-button,
          .toolbar > .middle > .dropdown > .toolbar-button,
          .toolbar > .end > .toolbar-button,
          .toolbar > .end > .dropdown > .toolbar-button {
            min-width: 26px !important;
            width: 26px !important;
            padding-inline: 0 !important;
            margin-inline: 0 !important;
          }
        }
        @media (max-width: 315px) {
          .toolbar[role="toolbar"],
          .toolbar {
            padding-inline: 2px !important;
            gap: 1px !important;
          }
          .toolbar > .middle {
            gap: 1px !important;
          }
          .toolbar > .start > .toolbar-button,
          .toolbar > .middle > .toolbar-button,
          .toolbar > .middle > .dropdown > .toolbar-button,
          .toolbar > .end > .toolbar-button,
          .toolbar > .end > .dropdown > .toolbar-button {
            min-width: 24px !important;
            width: 24px !important;
          }
        }
        @media (max-width: 280px) {
          .toolbar > .middle {
            gap: 0 !important;
          }
          .toolbar > .start > .toolbar-button,
          .toolbar > .middle > .toolbar-button,
          .toolbar > .middle > .dropdown > .toolbar-button,
          .toolbar > .end > .toolbar-button,
          .toolbar > .end > .dropdown > .toolbar-button {
            min-width: 22px !important;
            width: 22px !important;
          }
          .toolbar > .start > .toolbar-button svg,
          .toolbar > .middle > .toolbar-button svg,
          .toolbar > .middle > .dropdown > .toolbar-button svg,
          .toolbar > .end > .toolbar-button svg,
          .toolbar > .end > .dropdown > .toolbar-button svg {
            transform: scale(0.9);
          }
        }
        @media (max-width: 248px) {
          .toolbar > .start > .toolbar-button,
          .toolbar > .middle > .toolbar-button,
          .toolbar > .middle > .dropdown > .toolbar-button,
          .toolbar > .end > .toolbar-button,
          .toolbar > .end > .dropdown > .toolbar-button {
            min-width: 20px !important;
            width: 20px !important;
          }
          .toolbar > .start > .toolbar-button svg,
          .toolbar > .middle > .toolbar-button svg,
          .toolbar > .middle > .dropdown > .toolbar-button svg,
          .toolbar > .end > .toolbar-button svg,
          .toolbar > .end > .dropdown > .toolbar-button svg {
            transform: scale(0.82);
          }
        }
        ` + IMAGE_LAYOUT_CSS;
      scope.addDom(style);
      (iframeDoc.head || iframeDoc.documentElement).appendChild(style);
      const getFrameRect = () => {
        const frame = editor._iframe || editor.querySelector?.("#editor-view, browser, iframe") || editor;
        return frame?.getBoundingClientRect?.() ?? null;
      };
      attachNoteLinkClickInterceptor({
        hostWin: editor?.ownerDocument?.defaultView,
        iframeWin, iframeDoc, scope, getFrameRect,
        onClickNoteLink: event => this.onClickNoteLink?.(event),
        onFocusPane: () => this.onFocusPane?.(),
      });
      this.stagedHighlight = createStagedHighlightController(
        iframeWin,
        iframeDoc,
        scope,
        editor?.ownerDocument?.defaultView
      );
      const editorReadOnly = () => {
        const current = editor.getCurrentInstance?.();
        return editor !== this.editor || this.readOnly || !this.item?.isEditable?.() ||
          current?._iframeWindow?.document !== iframeDoc || current._destroyed || current._readOnly ||
          (current._item?.id != null && current._item.id !== this.item.id);
      };
      const imageOptions = {
        iframeWin, scope,
        getInstance: () => editor.getCurrentInstance?.(),
        getNote: () => this.item,
      };
      const { openEditForImage } = attachImageNodeInteraction({
        ...imageOptions, getFrameRect,
        isReadOnly: () => !this.onEditImage || editorReadOnly(),
        onWarn: message => iframeWin.alert(message),
        onRequestEdit: (target, bytes, mime, rect) => {
          const noteKey = this.getActiveNoteStableKey();
          if (!noteKey || !this.onEditImage) return;
          const token = "image-" + ++imageTokenSequence;
          this.activeImageEdit = { token, generation: this.editorGeneration, noteKey, target };
          this.onEditImage({ token, noteKey, bytes, mime }, rect);
        },
      });
      attachImageLayoutController({
        ...imageOptions, iframeDoc, isReadOnly: editorReadOnly,
        onRequestEditImage: this.onEditImage ? openEditForImage : undefined,
      });
      attachCodeNodeInteraction({
        iframeWin, iframeDoc, scope, getFrameRect,
        getNoteKey: () => this.getActiveNoteStableKey(),
        isReadOnly: () => !this.onEditCodeBlock || editorReadOnly(),
        onRequestEdit: (element, code, language, rect) => {
          const noteKey = this.getActiveNoteStableKey();
          const root = iframeDoc.querySelector<HTMLElement>(".ProseMirror");
          if (!noteKey || !root?.contains(element) || !this.onEditCodeBlock) return;
          const token = "code-" + ++codeTokenSequence;
          this.activeCodeEdit = {
            token, generation: this.editorGeneration, noteKey, document: iframeDoc, root, element, original: code,
          };
          this.onEditCodeBlock({ token, noteKey, code, language }, rect);
        },
      });
      attachWordMathClipboard({
        iframeWin, iframeDoc, scope,
        isEnabled: () => getPref("enableWordMathCopy"),
      });
      attachMathNodeInteraction({
        iframeWin, iframeDoc, scope, getFrameRect,
        isReadOnly: () => {
          const current = editor.getCurrentInstance?.();
          return this.readOnly || !this.item?.isEditable?.() || current?._iframeWindow?.document !== iframeDoc ||
            (current._item?.id != null && current._item.id !== this.item.id);
        },
        onRequestEdit: (element, latex, displayMode, rect) => {
          const noteKey = this.getActiveNoteStableKey();
          const root = iframeDoc.querySelector<HTMLElement>(".ProseMirror");
          if (!noteKey || !root?.contains(element) || !this.onEditMathFormula) return;
          const token = "math-" + ++mathTokenSequence;
          this.activeMathEdit = {
            token, generation: this.editorGeneration, noteKey, document: iframeDoc, root,
            element, originalLatex: latex, originalDisplayMode: displayMode,
          };
          this.onEditMathFormula({
            token, noteKey, latex, displayMode, canChangeDisplayMode: canChangeMathDisplayMode(element, root),
          }, rect);
        },
      });
      const guardedSelection = onSelectionChange
        ? (text: string | null, opts?: NoteSelectionOptions) => {
            if (!this.applyingLink) onSelectionChange(text, opts);
          }
        : undefined;
      if (guardedSelection) attachNoteSelectionSync(
        iframeWin, iframeDoc, scope, guardedSelection, getFrameRect, editor?.ownerDocument?.defaultView
      );
      if (this.onEditorScroll) scope.addListener(iframeWin, "scroll", this.onEditorScroll, true);

      // Bind Ctrl+Shift+M / Alt+M inside the editor iframe for instant inline LaTeX right after text
      scope.addListener(
        iframeWin,
        "keydown",
        (ev) => {
          const e = ev as KeyboardEvent;
          if (e.repeat || e.metaKey) return;
          const key = e.key.toLowerCase();
          if (key === "k" && !e.isComposing && this.onOpenCodePalette && !editorReadOnly() &&
              ((e.ctrlKey && e.shiftKey && !e.altKey) || (e.altKey && !e.ctrlKey && !e.shiftKey))) {
            e.preventDefault();
            e.stopPropagation();
            this.onOpenCodePalette();
            return;
          }
          const isMathShortcut =
            (e.ctrlKey && e.shiftKey && !e.altKey && key === "m") ||
            (e.altKey && !e.ctrlKey && !e.shiftKey && key === "m");
          if (!isMathShortcut) return;
          e.preventDefault();
          e.stopPropagation();
          void this.insertMath();
        },
        true
      );

      if (onOpenMathPalette || this.onOpenCodePalette) {
        try {
          let codeButton: HTMLButtonElement | undefined;
          let button: HTMLButtonElement | undefined;
          let observer: MutationObserver | undefined;
          let syncingToolbar = false;
          const isVisible = (el: HTMLElement) => {
            if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
            const elStyle = iframeWin.getComputedStyle?.(el);
            return elStyle?.display !== "none" && elStyle?.visibility !== "hidden";
          };
          const bindButton = (btn: HTMLButtonElement, isCode = false) => {
            scope.addDom(btn);
            const consume = (e: Event) => {
              e.preventDefault();
              e.stopPropagation();
            };
            scope.addListener(btn, "mousedown", consume);
            scope.addListener(btn, "click", (e) => {
              consume(e);
              if (this.readOnly) return;
              const rect = btn.getBoundingClientRect();
              const frame = getFrameRect();
              const x = frame?.left ?? 0;
              const y = frame?.top ?? 0;
              const open = isCode ? this.onOpenCodePalette : onOpenMathPalette;
              if (isCode && editorReadOnly()) return;
              open?.({
                left: x + rect.left, right: x + rect.right,
                top: y + rect.top, bottom: y + rect.bottom,
                width: rect.width, height: rect.height,
              } as DOMRect);
            });
            return btn;
          };
          const createButton = (code: boolean) => {
            const btn = bindButton(iframeDoc.createElement("button"), code);
            const kind = code ? "code" : "math";
            btn.type = "button";
            btn.className = "toolbar-button zsn-editor-" + kind + "-btn";
            btn.setAttribute("data-zsn-editor-" + kind + "-btn", "true");
            btn.title = code ? "插入/编辑代码块 (Alt+K / Ctrl+Shift+K)" : "插入行内/块级 LaTeX 公式 (Alt+M / Ctrl+Shift+M)";
            btn.setAttribute("aria-label", code ? "插入代码块" : "插入公式");
            const svg = iframeDoc.createElementNS(SVG_NS, "svg");
            svg.setAttribute("width", "20");
            svg.setAttribute("height", "20");
            svg.setAttribute("viewBox", "0 0 20 20");
            svg.setAttribute("fill", "none");
            svg.setAttribute("aria-hidden", "true");
            const paths = code
              ? ["M7.5 6.2 3.4 10l4.1 3.8", "M12.5 6.2 16.6 10l-4.1 3.8", "M11.2 4.4 8.8 15.6"]
              : ["M15.2 5.2V3.2H4.8L10.6 10L4.8 16.8H15.2V14.8"];
            for (const d of paths) {
              const path = iframeDoc.createElementNS(SVG_NS, "path");
              path.setAttribute("d", d);
              path.setAttribute("stroke", "currentColor");
              path.setAttribute("stroke-width", "1.45");
              path.setAttribute("stroke-linecap", "round");
              path.setAttribute("stroke-linejoin", "round");
              svg.appendChild(path);
            }
            btn.appendChild(svg);
            return btn;
          };
          const syncToolbarMathButton = () => {
            if (syncingToolbar || this.iframeCleanup !== scope) return;
            syncingToolbar = true;
            try {
              const toolbar = iframeDoc.querySelector<HTMLElement>(
                '.toolbar[role="toolbar"], .toolbar, .editor-toolbar, [role="toolbar"]'
              );
              observer?.disconnect();
              if (!toolbar) {
                const root = iframeDoc.body || iframeDoc.documentElement;
                if (root) {
                  try { observer?.observe(root, { childList: true, subtree: true }); } catch {}
                }
                return;
              }
              const middle = toolbar.querySelector<HTMLElement>(".middle");
              // Watch only the formatting group and its containers during editing.
              for (const target of new Set([toolbar.parentElement, toolbar, middle].filter(Boolean))) {
                if (target) {
                  try { observer?.observe(target, { childList: true }); } catch {}
                }
              }
              const existing = toolbar.querySelector<HTMLButtonElement>('[data-zsn-editor-math-btn="true"]');
              if (existing && existing !== button) {
                button?.remove();
                button = bindButton(existing);
              }
              if (this.readOnly) {
                codeButton?.remove();
                if (button) button.hidden = true;
                return;
              }
              if (!button && onOpenMathPalette) button = createButton(false);
              if (button) button.hidden = false;
              if (middle) {
                if (!codeButton && this.onOpenCodePalette && !editorReadOnly()) codeButton = createButton(true);
                const children = Array.from(middle.children).filter(el =>
                  el !== button && el !== codeButton && isVisible(el as HTMLElement));
                let anchor = children.length >= 2 ? children.at(-1) : undefined;
                for (const btn of [codeButton, button]) {
                  if (!btn) continue;
                  if (anchor) {
                    if (btn.nextElementSibling !== anchor) anchor.before(btn);
                  } else if (middle.lastElementChild !== btn) middle.appendChild(btn);
                  anchor = btn;
                }
              } else if (button) {
                codeButton?.remove();
                const start = toolbar.querySelector<HTMLElement>(".start");
                if (start && isVisible(start)) {
                  if (start.lastElementChild !== button) start.appendChild(button);
                } else if (toolbar.firstElementChild !== button) {
                  toolbar.prepend(button);
                }
              }
            } finally {
              syncingToolbar = false;
            }
          };
          // Prefer the privileged chrome MutationObserver so Gecko XrayWrapper never throws
          // when passing a chrome callback into an unprivileged resource:// iframe constructor.
          const Observer =
            editor?.ownerDocument?.defaultView?.MutationObserver ||
            env.MutationObserver;
          if (typeof Observer === "function") {
            try {
              const created: MutationObserver = new Observer(syncToolbarMathButton);
              observer = created;
              scope.addObserver(created);
            } catch (error) {
              env.Zotero?.logError?.(error);
            }
          }
          this.syncToolbarMathBtn = syncToolbarMathButton;
          scope.add(() => { this.syncToolbarMathBtn = undefined; });
          syncToolbarMathButton();
        } catch (error) {
          env.Zotero?.logError?.(error);
        }
      }
      this.completeReady(inst);
    } catch {
      if (generation === this.mountGeneration) this.completeReady(null);
    }
  }

  isReadOnly(): boolean { return this.readOnly; }
  getActiveNoteItem() { return this.item; }
  getActiveNoteStableKey() {
    return this.item ? makeStableKey(this.item.libraryID, this.item.key) : null;
  }
  saveSync() { this.editor?.saveSync?.(); }
  async focus() { this.editor?.getCurrentInstance?.()?.focus?.(); }

  async insertMath(): Promise<boolean> {
    const editor = this.editor;
    if (this.readOnly || !editor?.getCurrentInstance) return false;
    try {
      let inst = editor.getCurrentInstance();
      for (let retry = 0; !inst && retry < 10; retry++) {
        await new Promise(resolve => env.setTimeout(resolve, 50));
        if (editor !== this.editor) return false;
        inst = editor.getCurrentInstance();
      }
      if (!inst) return false;
      if (inst._initPromise) await inst._initPromise;
      if (editor !== this.editor || editor.getCurrentInstance() !== inst ||
          inst._destroyed || inst._readOnly || !this.item.isEditable() ||
          typeof inst._postMessage !== "function") return false;

      if (typeof inst.focus === "function") inst.focus();
      else {
        inst._iframeWindow?.focus?.();
        inst._postMessage({ action: "focus" });
      }
      // Zotero resolves pos before dispatch. Math uses the live selection.
      inst._postMessage({ action: "contextMenuAction", ctxAction: "insertMath", pos: 0 });
      return true;
    } catch {
      return false;
    }
  }

  unmount() {
    this.lastMountOptions = undefined;
    this.recoveryAttempt = 0;
    this.resetMount();
    this.onClickNoteLink = undefined;
    this.onFocusPane = undefined;
    this.cancelImageEdit();
    this.onEditImage = undefined;
    this.cancelMathEdit();
    this.editorGeneration++;
    this.onEditMathFormula = undefined;
    this.cancelCodeEdit();
    this.onOpenCodePalette = this.enhancedCodeCallback = undefined;
    this.onEditCodeBlock = undefined;
    this.enhancedIframeWin = null;
    this.enhancedIframeDoc = null;
    this.enhancedCallback = undefined;
    this.enhancedMathCallback = undefined;
    this.syncToolbarMathBtn = undefined;
    const editor = this.editor;
    if (!editor) return;
    try { this.saveSync(); } finally {
      this.editor = this.item = null;
      try { editor.destroy?.(); } finally { editor.remove(); }
    }
  }

  cancelImageEdit(token?: string) {
    if (token === undefined || token === this.activeImageEdit?.token) this.activeImageEdit = undefined;
  }

  async replaceImage(token: string, pngBytes: Uint8Array): Promise<InsertResult> {
    const edit = this.activeImageEdit;
    if (!edit || edit.token !== token) {
      return { ok: false, method: "failed", message: "图片编辑已失效，请重新双击图片" };
    }
    const result = await replaceNoteImage({
      ...edit.target,
      isCurrent: () => edit === this.activeImageEdit && edit.generation === this.editorGeneration &&
        edit.noteKey === this.getActiveNoteStableKey() && edit.target.isCurrent(),
    }, pngBytes);
    if (result.ok) {
      this.cancelImageEdit(token);
      result.noteStableKey = edit.noteKey;
    }
    return result;
  }

  cancelCodeEdit(token?: string) {
    if (token === undefined || this.activeCodeEdit?.token === token) this.activeCodeEdit = undefined;
  }

  async insertCodeBlock(code: string, language: string, targetStableKey?: StableItemKey): Promise<InsertResult> {
    if (!code.trim()) return { ok: false, method: "failed", message: "请输入代码" };
    const block = highlightCodeToZoteroNoteHtml(code, language);
    const result = await this.writeHtml(block.html, targetStableKey, { kind: "code" });
    if (result.ok && result.noteStableKey) saveCodeLanguage(result.noteStableKey, block);
    return result;
  }

  async replaceCodeBlock(token: string, code: string, language: string): Promise<InsertResult> {
    const edit = this.activeCodeEdit;
    const stale = (): InsertResult => {
      this.cancelCodeEdit(token);
      return { ok: false, method: "failed", message: "代码块已变化，请重新双击编辑" };
    };
    if (!edit || edit.token !== token) return stale();
    if (!code.trim()) return { ok: false, method: "failed", message: "请输入代码" };
    const { document: doc, element, root, noteKey } = edit;
    const inst = this.editor?.getCurrentInstance?.();
    const win = inst?._iframeWindow;
    const valid = () => this.activeCodeEdit === edit && edit.generation === this.editorGeneration &&
      noteKey === this.getActiveNoteStableKey() && !this.readOnly && !this.item?.deleted && this.item?.isEditable?.() &&
      inst === this.editor?.getCurrentInstance?.() && !inst?._destroyed && !inst?._readOnly && win?.document === doc &&
      (inst._item?.id == null || inst._item.id === this.item.id) && element.isConnected &&
      element.ownerDocument === doc && root.contains(element) && root === doc.querySelector(".ProseMirror") &&
      element.textContent === edit.original;
    if (!valid()) return stale();
    inst.focus?.();
    root.focus();
    if (!valid()) return stale();
    const block = highlightCodeToZoteroNoteHtml(code, language);
    const result = replaceCodeBlockInDom(doc, win, root, element, block.html);
    if (!result.ok) return { ok: false, method: "failed", message: result.reason ?? "无法更新代码块" };
    this.cancelCodeEdit(token);
    saveCodeLanguage(noteKey, block);
    return { ok: true, method: "editor-postmessage", noteStableKey: noteKey, message: "已更新代码块" };
  }

  cancelMathEdit(token?: string) {
    if (token === undefined || token === this.activeMathEdit?.token) this.activeMathEdit = undefined;
  }

  async replaceMathFormula(token: string, latex: string, displayMode: boolean): Promise<InsertResult> {
    const edit = this.activeMathEdit;
    const stale = (): InsertResult => {
      this.cancelMathEdit(token);
      return { ok: false, method: "failed", message: "原公式已变化或已切换笔记，请重新双击编辑" };
    };
    if (!edit || edit.token !== token) {
      this.cancelMathEdit();
      return stale();
    }
    const { document: doc, element, root, noteKey } = edit;
    const inst = this.editor?.getCurrentInstance?.();
    const win = inst?._iframeWindow;
    const valid = () => this.activeMathEdit === edit && edit.generation === this.editorGeneration &&
      noteKey === this.getActiveNoteStableKey() && !this.readOnly && this.item?.isEditable?.() &&
      inst === this.editor?.getCurrentInstance?.() && !inst?._destroyed && win?.document === doc &&
      (inst._item?.id == null || inst._item.id === this.item.id) &&
      element.isConnected && element.ownerDocument === doc && root.contains(element) &&
      root === doc.querySelector(".ProseMirror") && (element.localName === "math-display") === edit.originalDisplayMode &&
      readMathLatex(element) === edit.originalLatex;
    if (!valid()) return stale();
    inst.focus?.();
    root.focus();
    // Focus handlers may synchronously replace the editor or its NodeViews.
    if (!valid()) return stale();
    const result = replaceMathNodeInDom(doc, win, root, element, latex, displayMode);
    if (!result.ok) return { ok: false, method: "failed", message: result.reason ?? "无法更新公式" };
    this.cancelMathEdit(token);
    return { ok: true, method: "editor-postmessage", noteStableKey: noteKey, message: "已更新公式" };
  }

  async insertHtml(html: string, hash: string, target?: string): Promise<InsertResult> {
    return this.writeHtml(html, target, { kind: "capture", hash });
  }

  async insertMathFormula(latex: string, displayMode: boolean, target?: string): Promise<InsertResult> {
    const html = buildMathNoteHtml(latex, displayMode);
    if (!html) return { ok: false, method: "failed", message: "请输入公式内容" };
    return this.writeHtml(html, target, { kind: "math", displayMode });
  }

  async linkSelectionToPdf(selectedText: string, annotation: PdfLinkAnnotation, target?: string): Promise<InsertResult> {
    const html = buildLinkedNoteSpanHtml(selectedText, annotation);
    if (!html) return { ok: false, method: "failed", message: "请先在笔记中选中要链接的文字" };
    return this.writeHtml(html, target, { kind: "link", selectedText, annotation });
  }

  private async writeHtml(
    html: string, target: string | undefined,
    source:
      | { kind: "code" }
      | { kind: "capture"; hash: string }
      | { kind: "math"; displayMode: boolean }
      | { kind: "link"; selectedText: string; annotation: PdfLinkAnnotation }
  ): Promise<InsertResult> {
    const key = target || this.getActiveNoteStableKey();
    const fail = (message: string): InsertResult => ({ ok: false, method: "failed", message });
    if (source.kind === "link" && (!key || key !== this.getActiveNoteStableKey())) return fail("编辑器暂不可用");
    if (!key || !html.trim()) return fail("请选择笔记和写入内容");
    if (pending.has(key)) return fail("笔记正在写入，请稍后重试");
    if (source.kind === "capture" && guard.isDuplicate(key, source.hash)) {
      return { ok: false, method: "duplicate-skipped", noteStableKey: key, message: "已跳过重复内容" };
    }
    pending.add(key);
    try {
      const active = key === this.getActiveNoteStableKey();
      const item = active ? this.item : lookupNote(key);
      const editor = this.editor;
      if (!validNote(item) || !item.isEditable() || (active && this.readOnly)) return fail("笔记不可编辑");
      let inst: any;
      if (active && editor?.getCurrentInstance) {
        for (let i = 0; i < 10 && editor === this.editor; i++) {
          inst = editor.getCurrentInstance();
          if (inst || source.kind === "link") break;
          await new Promise(resolve => env.setTimeout(resolve, 50));
        }
      }
      // Only the mounted editor owns the selection being replaced.
      if (!inst && source.kind === "link") return fail("编辑器暂不可用");
      if (active && editor && !inst) return fail("编辑器尚未就绪，请稍后重试");
      // Another native editor (including Better Notes) may own the latest document.
      const mounted = inst;
      const instances = env.Zotero?.Notes?._editorInstances ?? env.Zotero?._editorInstances;
      inst ??= Array.from<any>(instances?.values?.() ?? []).find(entry =>
        (entry._item?.id ?? entry.itemID) === item.id && !entry._destroyed);
      if (inst?._initPromise) await inst._initPromise;
      if (editor !== this.editor || !validNote(item) || !item.isEditable() ||
          (mounted && editor.getCurrentInstance() !== mounted) ||
          (inst?._item?.id && inst._item.id !== item.id)) return fail("目标笔记已变化");
      let method: InsertResult["method"];
      if (inst) {
        if (inst._destroyed || inst._readOnly || typeof inst._postMessage !== "function")
          return fail("编辑器暂不可用");
        if (source.kind === "link") {
          // Link each selected text node individually in reverse order via official `insertHTML`
          // so multi-bullet / multi-paragraph selections preserve every <ul>/<li>/<p>/<strong> intact.
          const iframeWin: any = inst._iframeWindow;
          const iframeDoc: Document | undefined = iframeWin?.document;
          const sel = iframeWin?.getSelection?.() || iframeDoc?.getSelection?.();
          const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
          const segments = range && iframeDoc ? linkableNoteSegments(range, iframeDoc) : null;
          if (segments && !segments.length) return fail("当前选区无可链接的普通文字");
          const single = segments?.length === 1 ? segments[0] : null;
          const exact = single && range.startContainer === single.node && range.endContainer === single.node
            && range.startOffset === single.start && range.endOffset === single.end;
          // Even one surviving segment must be isolated if the range includes protected content.
          if (segments && !exact) {
            if (!iframeDoc?.createRange || !sel?.addRange || !sel.removeAllRanges) {
              return fail("无法定位选区，请重新选中文字后重试");
            }
            this.applyingLink = true;
            try {
              const pmEl = iframeDoc.querySelector?.<HTMLElement>(".ProseMirror");
              try { pmEl?.focus?.(); } catch {}
              try { inst.focus?.(); } catch {}
              let applied = 0;
              for (let i = segments.length - 1; i >= 0; i--) {
                if (editor !== this.editor || inst._destroyed) break;
                const seg = segments[i]!;
                if (seg.node.isConnected === false) continue;
                const len = seg.node.nodeValue?.length ?? 0;
                if (seg.end > len) continue;
                const segHtml = buildLinkedNoteSpanHtml(seg.text, source.annotation);
                if (!segHtml) continue;
                const sub = iframeDoc.createRange();
                sub.setStart(seg.node, seg.start);
                sub.setEnd(seg.node, seg.end);
                sel.removeAllRanges();
                sel.addRange(sub);
                // Synchronously notify ProseMirror DOMObserver so view.state.selection matches `sub`.
                try {
                  if (typeof iframeDoc.createEvent === "function") {
                    const ev = iframeDoc.createEvent("Event");
                    ev.initEvent("selectionchange", false, false);
                    iframeDoc.dispatchEvent(ev);
                  } else if (typeof iframeWin.Event === "function") {
                    iframeDoc.dispatchEvent(new iframeWin.Event("selectionchange"));
                  }
                } catch { /* Gecko can reject cross-compartment event synthesis. */ }
                inst._postMessage({ action: "insertHTML", html: segHtml });
                applied++;
                await new Promise((resolve) => env.setTimeout(resolve, i > 0 ? 65 : 45));
              }
              if (!applied) return fail("未能应用跨段链接，请重新选中文字后重试");
            } finally {
              this.applyingLink = false;
            }
          } else {
            // Single-segment (or headless mock) fast path: 0ms in-place replace via official insertHTML.
            const singleHtml = single
              ? buildLinkedNoteSpanHtml(single.text, source.annotation) || html
              : html;
            inst._postMessage({ action: "insertHTML", html: singleHtml });
          }
        } else if (source.kind === "math") {
          // Omit `pos` so formulas insert at the exact ProseMirror caret instead of
          // jumping to paragraph end / note bottom (which `pos: null` does in Zotero 10).
          // Wrap in openable <p> edges because Zotero constructs Slice(nodes, 1, 1).
          const caretHtml = source.displayMode ? `<p></p>${html}<p></p>` : `<p>${html}</p>`;
          inst._postMessage({ action: "insertHTML", html: caretHtml });
        } else {
          // Omit `pos` so AI captures insert at the last ProseMirror caret instead of
          // jumping to the bottom of the note (which `pos: null` does in Zotero 10).
          inst._postMessage({ action: "insertHTML", html: prepareCaretInsertHtml(html) });
        }
        method = "editor-postmessage";
        try { inst.focus?.(); } catch {}
      } else {
        const old = item.getNote();
        // Formula markup is already escaped and must retain its exact TeX delimiters.
        const block = source.kind === "math" || source.kind === "code" ? html : sanitizeHtmlForZotero(html).html.trim();
        if (typeof old !== "string" || !old.trim() || old.includes("\0") ||
            /<[^>]*$/.test(old) || !block)
          return fail("无法安全追加到空白或损坏的笔记");
        const wrapped = /^\s*<div\b[^>]*data-schema-version=/i.test(old);
        if (wrapped && !/<\/div>\s*$/i.test(old)) return fail("笔记结构不完整");
        const next = wrapped ? old.replace(/<\/div>\s*$/i, end => block + end) : old + block;
        item.setNote(next);
        try { await item.saveTx(); } catch (error) {
          if (item.getNote() === next) item.setNote(old);
          throw error;
        }
        method = "item-fallback";
      }
      if (source.kind === "capture") guard.record(key, source.hash);
      const message = source.kind === "capture" ? "已写入笔记"
        : source.kind === "link" ? "已链接原文"
        : source.kind === "code" ? "已插入代码块"
        : source.displayMode ? "已插入块级公式" : "已插入行内公式";
      return { ok: true, method, noteStableKey: key, message };
    } catch (error) {
      return fail("写入失败 " + String(error));
    } finally { pending.delete(key); }
  }
}
