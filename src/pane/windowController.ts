import type {
  CapturePayload,
  CodeEditSession,
  CodePaletteHandle,
  FloatRect,
  ImageEditSession,
  ImageStudioHandle,
  MathEditSession,
  MathPaletteHandle,
  NoteLinkClickEvent,
  NoteLinkPopoverHandle,
  NoteSelectionOptions,
  NoteSummary,
  PaneId,
  PaneViewState,
  PaperContext,
  PopoverAction,
} from "../types";
import { attachDockOrderGuard, deferUntilFrame } from "./dockOrderGuard";
import { attachDockedResizeController, type DockedResizeHandle } from "./dockedResize";
import { attachFloatingController, type FloatingControllerHandle } from "./floatingController";
import { createNoteLinkCoordinator } from "./noteLinkCoordinator";
import { CleanupManager } from "../lifecycle/cleanupManager";
import { createPaneView } from "../ui/paneView";
import { createMathPalette } from "../ui/mathPalette";
import { createCodePalette } from "../ui/codePalette";
import { createImageStudio } from "../ui/imageStudio";
import { registerCustomGrammars } from "../code/syntaxEngine";
import { createNoteLinkPopover } from "../ui/noteLinkPopover";
import { resolvePdfLinkTarget } from "../notes/pdfLinkResolver";
import {
  getPref,
  setPref,
  readBindings,
  writeBindings,
  readFloatRect,
  writeFloatRect,
  readCustomCodeGrammars,
} from "../prefs";
import { EditorBridge } from "../notes/editorBridge";
import { listAllLibraryNotes, listNotes, lookupNoteAsync, readerContext } from "../notes/noteResolver";
import { makeStableKey, resolveTargetNote } from "../notes/bindingPolicy";
import { convertToNoteHtml } from "../capture/contentConverter";
import { attachAwesomeGpt } from "../capture/awesomeGptAdapter";
import { attachAiSelectionPopover } from "../capture/aiSelectionPopover";
import { attachNoteContextTray, type NoteContextTrayController } from "../capture/noteToAiBridge";
import { bindShortcuts, captureSelection } from "../capture/selectionCapture";
import { attachReaderToolbarButton, type ReaderToolbarController } from "./readerToolbarButton";
import { clampPaneWidth, HTML_NS } from "../utils";

export async function trashNoteByKey(win: any, key: string, actions: {
  warn: (message: string) => void;
  beforeTrash: () => void;
  isClosed: () => boolean;
}) {
  const item = await lookupNoteAsync(key);
  if (actions.isClosed()) return "cancelled";
  if (!item) return "missing";
  if (!item.isEditable?.()) {
    actions.warn("当前文库为只读，无法删除笔记");
    return "cancelled";
  }
  const title = item.getNoteTitle?.() || "未命名笔记";
  const confirmed = (globalThis as any).Services?.prompt?.confirm?.(
    win, "移入回收站", `确定将笔记「${title}」移入 Zotero 回收站吗？\n（可在 Zotero 回收站中恢复）`
  );
  if (confirmed !== true || actions.isClosed()) return "cancelled";

  actions.beforeTrash();
  const binding = readBindings();
  const pinned = binding.pinnedNoteStableKey === key;
  if (pinned) {
    binding.pinnedNoteStableKey = null;
  }
  const papers = Object.keys(binding.perPaperBindings)
    .filter(paper => binding.perPaperBindings[paper] === key);
  for (const paper of papers) delete binding.perPaperBindings[paper];
  writeBindings(binding);
  try {
    await (globalThis as any).Zotero.Items.trashTx(item.id);
  } catch (error) {
    const latest = readBindings();
    if (pinned && !latest.pinnedNoteStableKey) {
      latest.pinnedNoteStableKey = key;
    }
    for (const paper of papers) latest.perPaperBindings[paper] ??= key;
    writeBindings(latest);
    throw error;
  }
  return "trashed";
}

function summarizeNoteItem(noteItem: any, key: string): NoteSummary {
  return {
    itemID: noteItem.id,
    stableKey: key,
    libraryID: noteItem.libraryID,
    itemKey: noteItem.key,
    title: noteItem.getNoteTitle?.() || "未命名笔记",
    kind: noteItem.parentID ? "child" : "standalone",
    parentStableKey: null,
    dateModified: noteItem.dateModified || "",
    editable: noteItem.isEditable?.() !== false,
  };
}

export function createWindowController(win: any, rootURI: string) {
  const doc: Document = win.document;
  const z = (globalThis as any).Zotero;
  const anchor = doc.getElementById("tabs-deck") || doc.getElementById("zotero-reader");
  if (!anchor?.parentElement) throw Error("未找到阅读器容器");
  const cleanup = new CleanupManager();
  let noteLinkPopover: NoteLinkPopoverHandle | null = null;
  const primaryBridge = new EditorBridge(() => noteLinkPopover?.hide());
  const secondaryBridge = new EditorBridge(() => noteLinkPopover?.hide());
  const getBridge = (pane: PaneId) => (pane === "B" ? secondaryBridge : primaryBridge);

  let toolbarBtn: ReaderToolbarController | null = null;
  let noteContextTray: NoteContextTrayController | null = null;
  let readerFeaturesAttached = false;
  let dockOrderGuard: ReturnType<typeof attachDockOrderGuard>;
  let mathPalette: MathPaletteHandle | null = null;
  let codePalette: CodePaletteHandle | null = null;
  let imageStudio: ImageStudioHandle | null = null;
  let dockedResize: DockedResizeHandle | undefined;
  let floatingController: FloatingControllerHandle | undefined;
  let aiCaptureCleanup: CleanupManager | undefined;
  let enableAiCapture = getPref("enableAiCapture");
  let enableNoteToAiSync = getPref("enableNoteToAiSync");
  let enableNoteLinkPopover = getPref("enableNoteLinkPopover");
  let snapToDock = getPref("snapToDock");
  let floatRect = readFloatRect();
  let paper: PaperContext | null = null;
  let switching = false;
  let version = 0, secondaryVersion = 0, closed = false, creating = false;
  let toolbarSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelDomMoveRecovery: (() => void) | null = null;
  let mathTargetPane: PaneId = "A";
  let codeTargetPane: PaneId = "A";
  let imageTargetPane: PaneId = "A";
  registerCustomGrammars(readCustomCodeGrammars());
  let preSplitDockedWidth: number | null = null;

  const state: PaneViewState = {
    visible: false, collapsed: getPref("collapsed"), width: getPref("width"),
    floating: getPref("floating"), alwaysOnTop: getPref("alwaysOnTop"),
    paperTitle: "", paperStableKey: null, libraryID: null, editable: false, pinMode: readBindings().pinMode, notes: [], activeNoteStableKey: null,
    hasBetterNotesMain: false, betterNotesMainKey: null,
    expandedFolder: getPref("expandedFolder") || null,
    folderListHeight: getPref("folderListHeight"),
    splitMode: "single",
    splitRatio: getPref("splitRatio"),
    activePaneId: "A",
    secondaryNoteStableKey: null,
    secondaryNoteTitle: "",
    secondaryNoteEditable: false,
  };

  const isSplitOpen = () => (state.splitMode ?? "single") !== "single";
  const getPaneNoteKey = (pane: PaneId) =>
    pane === "B" ? (state.secondaryNoteStableKey ?? null) : state.activeNoteStableKey;
  const resolvePreferredPane = (): PaneId =>
    state.activePaneId === "B" && state.splitMode === "dual" && state.secondaryNoteStableKey ? "B" : "A";

  function setActivePane(pane: PaneId) {
    const next: PaneId = pane === "B" && isSplitOpen() ? "B" : "A";
    if (state.activePaneId === next) return;
    state.activePaneId = next;
    if (state.visible && !state.collapsed) view.updateState(state);
  }

  function ensureSplitWidthExpanded() {
    if (state.floating) return;
    if (state.width < 560) {
      if (preSplitDockedWidth === null) preSplitDockedWidth = state.width;
      const vw = win.innerWidth || 1280;
      const maxWidth = dockedResize?.getMaxWidth();
      state.width = clampPaneWidth(Math.max(640, Math.floor(vw * 0.48)), vw, true, maxWidth);
    }
  }

  function restoreSingleDockedWidth() {
    if (state.floating) {
      preSplitDockedWidth = null;
      return;
    }
    const vw = win.innerWidth || 1280;
    const base = preSplitDockedWidth !== null ? preSplitDockedWidth : state.width;
    preSplitDockedWidth = null;
    const maxWidth = dockedResize?.getMaxWidth();
    state.width = clampPaneWidth(base, vw, false, maxWidth);
  }

  function closeSplit(shouldRender = true) {
    secondaryVersion++;
    if (mathTargetPane === "B") {
      mathPalette?.close();
      secondaryBridge.cancelMathEdit();
    }
    if (codeTargetPane === "B") {
      codePalette?.close();
      secondaryBridge.cancelCodeEdit();
    }
    if (imageTargetPane === "B") {
      imageStudio?.close();
      secondaryBridge.cancelImageEdit();
    }
    noteLinkPopover?.hide();
    secondaryBridge.unmount();
    noteLinkCoordinator.clearAll();
    state.splitMode = "single";
    state.secondaryNoteStableKey = null;
    state.secondaryNoteTitle = "";
    state.secondaryNoteEditable = false;
    state.activePaneId = "A";
    restoreSingleDockedWidth();
    if (shouldRender) render();
  }

  async function mountIntoPane(pane: PaneId, noteItem: any, readOnly: boolean, tabID: string, forceRemount = false) {
    const bridge = getBridge(pane);
    const hostEl = pane === "B" ? view.secondaryEditorHostEl : view.editorHostEl;
    if (!hostEl) throw Error("未找到分屏编辑器容器");
    await bridge.mountNote({
      doc,
      hostEl,
      noteItem,
      tabID,
      readOnly,
      paneId: pane,
      forceRemount,
      onNoteSelectionChange: (text, opts) => onNoteSelectionChange(pane, text, opts),
      onOpenMathPalette: (rect) => onOpenMathPalette(rect, pane),
      onEditMathFormula: (session, rect) => onEditMathFormula(pane, session, rect),
      onOpenCodePalette: (rect) => onOpenCodePalette(rect, pane),
      onEditCodeBlock: (session, rect) => onEditCodeBlock(pane, session, rect),
      onEditImage: (session, rect) => onEditImage(pane, session, rect),
      onClickNoteLink: (ev) => onClickNoteLink(pane, ev),
      onFocusPane: () => setActivePane(pane),
    });
  }

  async function ensureVisibleEditorsMounted(forceRemount = false): Promise<void> {
    if (closed || !paper || !state.visible || state.collapsed) return;
    const primaryKey = state.activeNoteStableKey;
    if (
      primaryKey &&
      (forceRemount || primaryBridge.getActiveNoteStableKey() !== primaryKey || !primaryBridge.isHealthy())
    ) {
      const token = ++version;
      const noteItem = await lookupNoteAsync(primaryKey);
      if (closed || token !== version || !paper || state.collapsed || state.activeNoteStableKey !== primaryKey) {
        // Superseded or collapsed while resolving note.
      } else if (noteItem) {
        const editable = noteItem.isEditable?.() !== false;
        await mountIntoPane("A", noteItem, !editable, paper.tabID, true);
        if (!closed && token === version) {
          const activeKey = primaryBridge.getActiveNoteStableKey();
          state.activeNoteStableKey = activeKey;
          state.activeNoteEditable = Boolean(activeKey) && !primaryBridge.isReadOnly()
            && primaryBridge.getActiveNoteItem()?.isEditable?.() !== false;
          render();
        }
      }
    }
    const secondaryKey = state.splitMode === "dual" ? (state.secondaryNoteStableKey ?? null) : null;
    if (
      secondaryKey &&
      (forceRemount || secondaryBridge.getActiveNoteStableKey() !== secondaryKey || !secondaryBridge.isHealthy())
    ) {
      const secToken = ++secondaryVersion;
      const secondaryItem = await lookupNoteAsync(secondaryKey);
      if (
        closed ||
        secToken !== secondaryVersion ||
        !paper ||
        state.collapsed ||
        state.splitMode !== "dual" ||
        state.secondaryNoteStableKey !== secondaryKey
      ) {
        return;
      }
      if (secondaryItem) {
        const editable = secondaryItem.isEditable?.() !== false;
        await mountIntoPane("B", secondaryItem, !editable, paper.tabID, true);
        if (!closed && secToken === secondaryVersion) {
          state.secondaryNoteStableKey = secondaryBridge.getActiveNoteStableKey();
          state.secondaryNoteEditable = Boolean(state.secondaryNoteStableKey) && !secondaryBridge.isReadOnly()
            && secondaryBridge.getActiveNoteItem()?.isEditable?.() !== false;
          render();
        }
      }
    }
  }

  function scheduleDomMoveRecovery() {
    if (closed || !paper || !state.visible || state.collapsed) return;
    if (!primaryBridge.getActiveNoteStableKey() && !secondaryBridge.getActiveNoteStableKey()) return;
    if (cancelDomMoveRecovery) return;
    cancelDomMoveRecovery = deferUntilFrame(win, () => {
      cancelDomMoveRecovery = null;
      if (!closed) void ensureVisibleEditorsMounted(true);
    });
  }

  async function openNoteInPane(pane: PaneId, noteKey: string): Promise<boolean> {
    if (closed || !paper) return false;
    if (pane === "B") {
      if (state.splitMode === "dual" && secondaryBridge.getActiveNoteStableKey() === noteKey) {
        setActivePane("B");
        return true;
      }
      const token = ++secondaryVersion;
      const noteItem = await lookupNoteAsync(noteKey);
      if (closed || token !== secondaryVersion || !noteItem) return false;
      if (state.splitMode === "single") ensureSplitWidthExpanded();
      const editable = noteItem.isEditable?.() !== false;
      noteLinkCoordinator.invalidatePane("B");
      noteLinkPopover?.hide();
      if (mathTargetPane === "B") {
        mathPalette?.close();
        secondaryBridge.cancelMathEdit();
      }
      if (codeTargetPane === "B") {
        codePalette?.close();
        secondaryBridge.cancelCodeEdit();
      }
      if (imageTargetPane === "B") {
        imageStudio?.close();
        secondaryBridge.cancelImageEdit();
      }
      state.splitMode = "dual";
      state.secondaryNoteStableKey = noteKey;
      state.secondaryNoteTitle = noteItem.getNoteTitle?.() || "未命名笔记";
      state.secondaryNoteEditable = editable;
      state.activePaneId = "B";
      render();
      try {
        await mountIntoPane("B", noteItem, !editable, paper.tabID);
        if (closed || token !== secondaryVersion) return false;
        state.secondaryNoteStableKey = secondaryBridge.getActiveNoteStableKey();
        state.secondaryNoteEditable = Boolean(state.secondaryNoteStableKey) && !secondaryBridge.isReadOnly()
          && secondaryBridge.getActiveNoteItem()?.isEditable?.() !== false;
        render();
        return true;
      } catch (error) {
        if (token === secondaryVersion) {
          secondaryBridge.unmount();
          state.secondaryNoteStableKey = null;
          state.secondaryNoteTitle = "";
          state.secondaryNoteEditable = false;
          state.splitMode = "browser";
          render();
          warn(error);
        }
        return false;
      }
    }

    // Pane A jump (triggered when Pane B clicks a link to another note)
    if (primaryBridge.getActiveNoteStableKey() === noteKey) {
      setActivePane("A");
      return true;
    }
    const token = ++version;
    const noteItem = await lookupNoteAsync(noteKey);
    if (closed || token !== version || !noteItem) return false;
    const editable = noteItem.isEditable?.() !== false;
    noteLinkCoordinator.invalidatePane("A");
    noteLinkPopover?.hide();
    if (mathTargetPane === "A") {
      mathPalette?.close();
      primaryBridge.cancelMathEdit();
    }
    if (codeTargetPane === "A") {
      codePalette?.close();
      primaryBridge.cancelCodeEdit();
    }
    if (imageTargetPane === "A") {
      imageStudio?.close();
      primaryBridge.cancelImageEdit();
    }
    try {
      await mountIntoPane("A", noteItem, !editable, paper.tabID);
      if (closed || token !== version) return false;
      const activeKey = primaryBridge.getActiveNoteStableKey();
      state.activeNoteStableKey = activeKey;
      state.activeNoteEditable = Boolean(activeKey) && !primaryBridge.isReadOnly()
        && primaryBridge.getActiveNoteItem()?.isEditable?.() !== false;
      if (activeKey && !state.notes.some(n => n.stableKey === activeKey)) {
        state.notes = [...state.notes, summarizeNoteItem(noteItem, activeKey)];
      }
      state.activePaneId = "A";
      render();
      return true;
    } catch (error) {
      if (token === version) warn(error);
      return false;
    }
  }

  const noteLinkCoordinator = createNoteLinkCoordinator({
    getBridge,
    getPaneNoteKey,
    getPaneNoteItem: (pane) => getBridge(pane).getActiveNoteItem(),
    getSplitMode: () => state.splitMode ?? "single",
    openNoteInPane,
    showToast(message, level) {
      if (!closed) view.showToast({ message, level });
    },
  });
  cleanup.add(() => noteLinkCoordinator.destroy());

  async function onInsertFormula(latex: string, displayMode: boolean) {
    if (closed || switching) return false;
    const pane = mathTargetPane;
    const key = getPaneNoteKey(pane);
    if (!key) { warn("请先选择或新建笔记"); return false; }
    const result = await getBridge(pane).insertMathFormula(latex, displayMode, key);
    if (!result.ok) warn(result.message);
    return result.ok;
  }
  async function onReplaceFormula(token: string, latex: string, displayMode: boolean) {
    if (closed || switching) return false;
    const result = await getBridge(mathTargetPane).replaceMathFormula(token, latex, displayMode);
    if (!result.ok) warn(result.message);
    return result.ok;
  }
  function onCancelMathEdit(token: string) {
    getBridge(mathTargetPane).cancelMathEdit(token);
  }
  async function onInsertCode(code: string, language: string) {
    if (closed || switching) return false;
    const pane = codeTargetPane;
    const key = getPaneNoteKey(pane);
    if (!key) { warn("请先选择或新建笔记"); return false; }
    const result = await getBridge(pane).insertCodeBlock(code, language, key);
    if (!result.ok) warn(result.message);
    return result.ok;
  }
  async function onReplaceCode(token: string, code: string, language: string) {
    if (closed || switching) return false;
    const result = await getBridge(codeTargetPane).replaceCodeBlock(token, code, language);
    if (!result.ok) warn(result.message);
    return result.ok;
  }
  function onCancelCodeEdit(token: string) {
    getBridge(codeTargetPane).cancelCodeEdit(token);
  }
  async function onCommitImage(token: string, pngBytes: Uint8Array) {
    if (closed || switching) return false;
    const result = await getBridge(imageTargetPane).replaceImage(token, pngBytes);
    view.showToast({
      level: result.ok ? "success" : "warn",
      message: result.message,
    });
    return result.ok;
  }
  function onCancelImageEdit(token: string) {
    getBridge(imageTargetPane).cancelImageEdit(token);
  }
  async function onInsertNativeBlank() {
    if (closed || switching) return false;
    const ok = await getBridge(mathTargetPane).insertMath();
    if (!ok) warn("请先点击笔记编辑区定位光标后再插入公式");
    return ok;
  }

  let deleting = false;
  async function deleteNote(noteStableKey: string) {
    if (closed || switching || deleting) return;
    const token = version;
    deleting = true;
    try {
      const result = await trashNoteByKey(win, noteStableKey, {
        warn, isClosed: () => closed || switching || token !== version,
        beforeTrash() {
          version++;
          if (primaryBridge.getActiveNoteStableKey() === noteStableKey) {
            noteLinkPopover?.hide();
            mathPalette?.close();
            codePalette?.close();
            primaryBridge.unmount();
            noteLinkCoordinator.invalidatePane("A");
            noteContextTray?.clear();
            state.activeNoteStableKey = null;
            state.activeNoteEditable = false;
          }
          if (secondaryBridge.getActiveNoteStableKey() === noteStableKey) {
            secondaryVersion++;
            noteLinkPopover?.hide();
            if (mathTargetPane === "B") mathPalette?.close();
            if (codeTargetPane === "B") codePalette?.close();
            if (imageTargetPane === "B") imageStudio?.close();
            secondaryBridge.unmount();
            noteLinkCoordinator.invalidatePane("B");
            state.secondaryNoteStableKey = null;
            state.secondaryNoteTitle = "";
            state.secondaryNoteEditable = false;
            if (state.splitMode === "dual") state.splitMode = "browser";
          }
        },
      });
      if (result === "cancelled" || closed) return;
      if (result === "trashed") view.showToast({ level: "success", message: "已移入回收站" });
    } catch (error) {
      warn(error);
    } finally {
      deleting = false;
    }
    await refresh();
  }

  const view = createPaneView(doc, {
    onToggleFloating() { setFloating(!state.floating); },
    onToggleAlwaysOnTop() {
      state.alwaysOnTop = !state.alwaysOnTop;
      setPref("alwaysOnTop", state.alwaysOnTop);
      render();
      view.showToast({ message: state.alwaysOnTop ? "已开启浮窗置顶" : "点击外部将收起浮窗", durationMs: 1500 });
    },
    onToggleCollapse: toggle,
    onToggleSplit() {
      if (closed || switching) return;
      if (isSplitOpen()) {
        closeSplit(true);
      } else {
        ensureSplitWidthExpanded();
        state.splitMode = "browser";
        render();
      }
    },
    onCloseSplit() {
      if (closed) return;
      closeSplit(true);
    },
    onOpenSecondaryBrowser() {
      if (closed || !isSplitOpen()) return;
      if (state.splitMode === "browser" && secondaryBridge.getActiveNoteStableKey()) {
        state.splitMode = "dual";
      } else {
        state.splitMode = "browser";
      }
      render();
    },
    onSelectSecondaryNote(noteStableKey) {
      void openNoteInPane("B", noteStableKey);
    },
    onSetSplitRatio(ratio, commit) {
      noteLinkPopover?.hide();
      state.splitRatio = ratio;
      if (commit) setPref("splitRatio", ratio);
    },
    onActivatePane: setActivePane,
    onSelectNote: select,
    onCreateChildNote: () => { void createNote(true); },
    onCreateStandaloneNote: () => { void createNote(false); },
    onTogglePinMode() {
      if (switching) return;
      const binding = readBindings();
      if (!state.activeNoteStableKey && !binding.pinMode) return warn("请先选择笔记");
      binding.pinMode = !binding.pinMode;
      binding.pinnedNoteStableKey = binding.pinMode ? state.activeNoteStableKey : null;
      writeBindings(binding);
      refresh();
    },
    onDeleteNote: deleteNote,
    onInsertMath: (anchorRect) => onOpenMathPalette(anchorRect, resolvePreferredPane()),
    onInsertCode: (anchorRect) => onOpenCodePalette(anchorRect, resolvePreferredPane()),
    onCaptureSelection: captureRight,
    onSelectBetterNotesMain() { if (state.betterNotesMainKey) select(state.betterNotesMainKey); },
    onRefreshNotes: refresh,
    async onLoadAllNotes() {
      if (!paper) return state.notes;
      try {
        return await listAllLibraryNotes(
          paper.libraryID,
          paper.targetStableKey,
          state.betterNotesMainKey
        );
      } catch (error) {
        z.logError?.(error);
        return state.notes;
      }
    },
    onSetExpandedFolder(folder) {
      state.expandedFolder = folder;
      setPref("expandedFolder", folder || "");
    },
    onSetFolderListHeight(heightPx) {
      state.folderListHeight = heightPx;
      setPref("folderListHeight", heightPx);
    }
  });
  cleanup.add(view.destroy);
  cleanup.add(() => primaryBridge.unmount());
  cleanup.add(() => secondaryBridge.unmount());

  function onOpenMathPalette(anchorRect?: DOMRect | null, pane: PaneId = resolvePreferredPane()) {
    const key = getPaneNoteKey(pane);
    const bridge = getBridge(pane);
    if (!key) return warn("请先选择或新建笔记");
    if (bridge.isReadOnly() || bridge.getActiveNoteItem()?.isEditable?.() === false) {
      return warn("当前笔记为只读，无法插入公式");
    }
    mathTargetPane = pane;
    ensureMathPalette().toggle(anchorRect);
  }

  function onEditMathFormula(pane: PaneId, session: MathEditSession, anchorRect?: DOMRect | null) {
    if (closed || switching) return;
    const bridge = getBridge(pane);
    const key = getPaneNoteKey(pane);
    if (!key || key !== session.noteKey) {
      bridge.cancelMathEdit(session.token);
      return;
    }
    if (bridge.isReadOnly() || bridge.getActiveNoteItem()?.isEditable?.() === false) {
      bridge.cancelMathEdit(session.token);
      return warn("当前笔记为只读，无法编辑公式");
    }
    mathTargetPane = pane;
    ensureMathPalette().openEdit(session, anchorRect);
  }

  function ensureMathPalette() {
    if (!mathPalette) {
      mathPalette = createMathPalette(win, {
        onInsertFormula,
        onReplaceFormula,
        onCancelEdit: onCancelMathEdit,
        onInsertNativeBlank,
      });
      cleanup.add(() => mathPalette?.destroy());
      mathPalette.setDefaultDisplayMode(getPref("mathDisplayDefault"));
    }
    return mathPalette;
  }

  function ensureCodePalette() {
    if (!codePalette) {
      codePalette = createCodePalette(
        win,
        {
          onInsertCode,
          onReplaceCode,
          onCancelEdit: onCancelCodeEdit,
        },
        {
          defaultLanguage: getPref("codeDefaultLang"),
          autocomplete: getPref("enableCodeAutocomplete"),
        }
      );
      cleanup.add(() => codePalette?.destroy());
    }
    return codePalette;
  }

  function onOpenCodePalette(anchorRect?: DOMRect | null, pane: PaneId = resolvePreferredPane()) {
    const key = getPaneNoteKey(pane);
    const bridge = getBridge(pane);
    if (!key) return warn("请先选择或新建笔记");
    if (bridge.isReadOnly() || bridge.getActiveNoteItem()?.isEditable?.() === false) {
      return warn("当前笔记为只读，无法插入代码块");
    }
    codeTargetPane = pane;
    mathPalette?.close();
    ensureCodePalette().toggle(anchorRect);
  }

  function onEditCodeBlock(pane: PaneId, session: CodeEditSession, anchorRect?: DOMRect | null) {
    if (closed || switching) return;
    const bridge = getBridge(pane);
    const key = getPaneNoteKey(pane);
    if (!key || key !== session.noteKey) {
      bridge.cancelCodeEdit(session.token);
      return;
    }
    if (bridge.isReadOnly() || bridge.getActiveNoteItem()?.isEditable?.() === false) {
      bridge.cancelCodeEdit(session.token);
      return warn("当前笔记为只读，无法编辑代码块");
    }
    codeTargetPane = pane;
    mathPalette?.close();
    ensureCodePalette().openEdit(session, anchorRect);
  }

  function ensureImageStudio() {
    if (!imageStudio) {
      imageStudio = createImageStudio(win, {
        onCommit: onCommitImage,
        onCancel: onCancelImageEdit,
      });
      cleanup.add(() => imageStudio?.destroy());
    }
    return imageStudio;
  }

  function onEditImage(pane: PaneId, session: ImageEditSession, anchorRect?: DOMRect | null) {
    if (closed || switching) return;
    const bridge = getBridge(pane);
    const key = getPaneNoteKey(pane);
    if (!key || key !== session.noteKey) {
      bridge.cancelImageEdit(session.token);
      return;
    }
    if (bridge.isReadOnly() || bridge.getActiveNoteItem()?.isEditable?.() === false) {
      bridge.cancelImageEdit(session.token);
      return warn("当前笔记为只读，无法编辑图片");
    }
    imageTargetPane = pane;
    mathPalette?.close();
    codePalette?.close();
    void ensureImageStudio().open(session, anchorRect).catch((err) => {
      bridge.cancelImageEdit(session.token);
      warn(err instanceof Error ? err.message : "无法打开图片编辑器");
    });
  }

  function setFloating(floating: boolean, rect?: FloatRect) {
    state.floating = floating;
    setPref("floating", floating);
    if (rect) floatRect = rect;
    else if (!floating) floatRect = readFloatRect();
    render();
  }

  function ensureReaderFeatures() {
    if (readerFeaturesAttached) return;
    try {
      if (!noteContextTray) {
        noteContextTray = attachNoteContextTray(win);
        cleanup.add(() => noteContextTray?.destroy());
      }
      syncAiCapture();
      readerFeaturesAttached = true;
    } catch (error) {
      z.logError(error);
    }
  }

  function syncAiCapture() {
    if (!enableAiCapture) {
      aiCaptureCleanup?.runAll();
      aiCaptureCleanup = undefined;
    } else if (!aiCaptureCleanup) {
      const scope = new CleanupManager();
      try {
        scope.add(attachAwesomeGpt(win, capture).destroy);
        scope.add(attachAiSelectionPopover(win, capture).destroy);
        aiCaptureCleanup = scope;
      } catch (error) {
        scope.runAll();
        throw error;
      }
    }
  }

  function ensureNoteLinkPopover() {
    if (!noteLinkPopover) {
      noteLinkPopover = createNoteLinkPopover(win);
      cleanup.add(() => noteLinkPopover?.destroy());
    }
    return noteLinkPopover;
  }

  function onClickNoteLink(sourcePane: PaneId, ev: NoteLinkClickEvent) {
    if (closed || switching) return;
    setActivePane(sourcePane);
    if (ev.directJump) {
      noteLinkPopover?.hide();
      void noteLinkCoordinator.navigateFromLink(sourcePane, ev.parsed);
      return;
    }
    const bridge = getBridge(sourcePane);
    const canUnlink = !bridge.isReadOnly() && bridge.getActiveNoteItem()?.isEditable?.() !== false;
    const targetExcerpt = (ev.parsed.anchor.q || "").trim();
    const previewSnippet = targetExcerpt.length > 26 ? `${targetExcerpt.slice(0, 26)}…` : targetExcerpt;
    const actions: PopoverAction[] = [
      {
        id: "jump-note-link",
        label: "转至目标位置",
        icon: "jump",
        variant: "primary",
        title: previewSnippet
          ? `转至「${previewSnippet}」（Ctrl/Cmd + 点击可直达）`
          : "在另一分区打开目标笔记并高亮定位（Ctrl/Cmd + 点击可直达）",
        onClick: async () => {
          await noteLinkCoordinator.navigateFromLink(sourcePane, ev.parsed);
        },
      },
    ];
    if (canUnlink) {
      actions.push({
        id: "unlink-note-link",
        label: "断开链接",
        icon: "unlink",
        variant: "danger",
        title: ev.parsed.anchor.id
          ? "移除此处及已打开对侧笔记中的双向链接（保留原文）"
          : "移除此处笔记链接并保留原文",
        onClick: async () => {
          await noteLinkCoordinator.unlinkFromLink(sourcePane, ev.parsed, ev.linkEl);
        },
      });
    }
    ensureNoteLinkPopover().showActions?.(ev.viewportRect, actions);
  }

  function onNoteSelectionChange(pane: PaneId, selectedText: string | null, opts?: NoteSelectionOptions) {
    if (closed) return;
    if (selectedText) setActivePane(pane);
    if (enableNoteToAiSync) noteContextTray?.setLiveSelection(selectedText, opts);

    const bridge = getBridge(pane);
    const paneKey = getPaneNoteKey(pane);
    const paneEditable = Boolean(paneKey) && !bridge.isReadOnly() && bridge.getActiveNoteItem()?.isEditable?.() !== false;

    if (!selectedText && bridge.hasFocus?.()) {
      noteLinkCoordinator.invalidatePane(pane);
    } else if (selectedText && opts?.viewportRect && !opts.suppressPdfLink && paneEditable) {
      const snap = bridge.captureSelectionSnapshot(pane, opts.viewportRect, selectedText, opts.rawSelectedText);
      noteLinkCoordinator.updateSelection(pane, snap);
    }

    if (switching || opts?.suppressPdfLink || !selectedText || !paneKey ||
        !state.visible || state.collapsed || !opts?.viewportRect || !paneEditable) {
      noteLinkPopover?.hide();
      return;
    }

    // 1. Dual-Note Selection Linking takes top priority when both panes have staged excerpts
    if (state.splitMode === "dual" && noteLinkCoordinator.hasDualSelection()) {
      const snapA = noteLinkCoordinator.getSnapshot("A");
      const snapB = noteLinkCoordinator.getSnapshot("B");
      const short = (s?: string) => {
        const t = (s || "").trim();
        return t.length > 18 ? `${t.slice(0, 18)}…` : t;
      };
      const pairDesc = snapA && snapB ? `「${short(snapA.text || snapA.anchor.q)}」 ↔ 「${short(snapB.text || snapB.anchor.q)}」` : "";
      const actions: PopoverAction[] = [
        {
          id: "note-link-both",
          label: "双向链接笔记",
          icon: "bidirectional",
          variant: "primary",
          title: pairDesc ? `建立双向链接：${pairDesc}` : "在两份笔记的选中文本之间建立双向跳转链接",
          onClick: async () => {
            await noteLinkCoordinator.connect("both");
          },
        },
        {
          id: "note-link-oneway",
          label: "单向链接",
          icon: "link",
          variant: "default",
          title: pairDesc ? `仅从当前选段链接至对侧：${pairDesc}` : "仅在当前选段插入指向另一份笔记选段的链接",
          onClick: async () => {
            await noteLinkCoordinator.connect(pane === "A" ? "AtoB" : "BtoA");
          },
        },
      ];
      if (enableNoteLinkPopover && paper) {
        const pdfTarget = resolvePdfLinkTarget(win, paper);
        if (pdfTarget) {
          const token = version;
          actions.push({
            id: "pdf-link-compact",
            label: pdfTarget.mode === "selection" ? "链至原文" : "链至PDF",
            icon: "link",
            variant: "default",
            title: pdfTarget.label,
            onClick: async () => {
              if (closed || switching || token !== version || !paper) return;
              const liveTarget = resolvePdfLinkTarget(win, paper);
              const raw = opts.rawSelectedText || selectedText || "";
              const curKey = getPaneNoteKey(pane);
              if (!liveTarget || !raw.trim() || !curKey) return;
              const res = await bridge.linkSelectionToPdf(raw, liveTarget.annotation, curKey);
              if (!closed) {
                view.showToast({
                  level: res.ok ? "success" : "warn",
                  message: res.ok
                    ? (liveTarget.mode === "selection"
                        ? `已链接到选中原文 (p.${liveTarget.pageLabel})`
                        : `已链接到当前 PDF (第 ${liveTarget.pageLabel} 页)`)
                    : res.message,
                });
              }
            },
          });
        }
      }
      ensureNoteLinkPopover().showActions?.(opts.viewportRect, actions);
      return;
    }

    // 2. Single-Note Selection -> Link to PDF / PDF Selection (works identically in both Pane A & Pane B)
    if (!enableNoteLinkPopover || !paper) {
      noteLinkPopover?.hide();
      return;
    }
    const target = resolvePdfLinkTarget(win, paper);
    if (!target) {
      noteLinkPopover?.hide();
      return;
    }
    const token = version;
    ensureNoteLinkPopover().show(opts.viewportRect, target, async () => {
      if (closed || switching || token !== version || !paper) return;
      const liveTarget = resolvePdfLinkTarget(win, paper);
      if (!liveTarget) return;
      const raw = opts.rawSelectedText || selectedText || "";
      const textToWrap = raw.trim() ? raw : "";
      const key = getPaneNoteKey(pane);
      if (!textToWrap || !key) return;
      const res = await bridge.linkSelectionToPdf(textToWrap, liveTarget.annotation, key);
      if (!closed) {
        view.showToast({
          level: res.ok ? "success" : "warn",
          message: res.ok
            ? (liveTarget.mode === "selection"
                ? `已链接到选中原文 (p.${liveTarget.pageLabel})`
                : `已链接到当前 PDF (第 ${liveTarget.pageLabel} 页)`)
            : res.message,
        });
      }
    });
  }

  function syncPrefs() {
    if (closed) return;
    state.floating = getPref("floating");
    state.alwaysOnTop = getPref("alwaysOnTop");
    state.width = getPref("width");
    state.folderListHeight = getPref("folderListHeight");
    state.splitRatio = getPref("splitRatio");
    floatRect = readFloatRect();
    snapToDock = getPref("snapToDock");
    enableNoteToAiSync = getPref("enableNoteToAiSync");
    if (!enableNoteToAiSync) noteContextTray?.clear();
    enableNoteLinkPopover = getPref("enableNoteLinkPopover");
    if (!enableNoteLinkPopover) noteLinkPopover?.hide();
    enableAiCapture = getPref("enableAiCapture");
    if (readerFeaturesAttached || !enableAiCapture) syncAiCapture();
    mathPalette?.setDefaultDisplayMode(getPref("mathDisplayDefault"));
    registerCustomGrammars(readCustomCodeGrammars());
    codePalette?.syncConfig({
      defaultLanguage: getPref("codeDefaultLang"),
      autocomplete: getPref("enableCodeAutocomplete"),
    });
    const nextPinMode = readBindings().pinMode;
    const pinModeChanged = nextPinMode !== state.pinMode;
    state.pinMode = nextPinMode;
    render();
    if (pinModeChanged && paper) void refresh();
  }

  function render() {
    if (!state.visible || state.collapsed) {
      mathPalette?.close();
      codePalette?.close();
      imageStudio?.close();
      noteLinkPopover?.hide();
    }
    if (dockedResize) {
      if (state.visible && !state.collapsed && !state.floating) {
        const { width, maxWidth } = dockedResize.syncLayout();
        state.width = width;
        state.maxDockedWidth = maxWidth;
      } else if (state.floating) {
        state.maxDockedWidth = undefined;
        dockedResize.syncLayout();
      }
    }
    view.updateState(state);
    floatingController?.applyVisual();
    toolbarBtn?.sync(state.visible, !state.collapsed);
  }

  function warn(error: unknown) {
    if (!closed) view.showToast({ level: "warn", message: String(error) });
  }

  function toggle() {
    const willCollapse = !state.collapsed;
    if (willCollapse) {
      primaryBridge.saveSync();
      secondaryBridge.saveSync();
    }
    state.collapsed = willCollapse;
    setPref("collapsed", state.collapsed);
    view.splitterEl.removeAttribute("state");
    render();
    if (!state.collapsed && state.visible && paper) {
      void ensureVisibleEditorsMounted(false);
    }
  }

  function select(key: string) {
    if (!paper || switching) return;
    const binding = readBindings();
    if (binding.pinMode) binding.pinnedNoteStableKey = key;
    else binding.perPaperBindings[paper.targetStableKey] = key;
    writeBindings(binding);
    refresh();
  }

  async function createNote(asChild: boolean) {
    if (!paper || switching || creating) return;
    if (asChild && !paper.editable) return;
    creating = true;
    const original = paper;
    try {
      const item = new z.Item("note");
      item.libraryID = original.libraryID;
      if (asChild) item.parentID = original.targetItemID;
      item.setNote("<p></p>");
      await item.saveTx();
      if (!closed && paper?.targetStableKey === original.targetStableKey)
        select(makeStableKey(item.libraryID, item.key));
    } catch (error) { warn(error); } finally { creating = false; }
  }

  async function capture(payload: CapturePayload) {
    if (!paper || closed || switching) return false;
    if (state.collapsed) {
      toggle();
      await ensureVisibleEditorsMounted(false);
    }
    const pane = resolvePreferredPane();
    const key = getPaneNoteKey(pane);
    if (!key) { warn("请先选择或新建笔记"); return false; }
    try {
      const converted = convertToNoteHtml(
        { ...payload, paperTitle: paper.paperTitle, targetNoteStableKey: key },
        { includeSourceHeader: false }
      );
      const result = await getBridge(pane).insertHtml(converted.html, converted.contentHash, key);
      if (!closed) view.showToast(result.ok && converted.truncated
        ? { message: "已写入笔记（内容过长已安全截断）", level: "warn" }
        : { message: result.message, level: result.ok ? "success" : "warn" });
      return result.ok;
    } catch (error) { warn(error); return false; }
  }

  function captureRight() {
    const payload = captureSelection(doc);
    if (payload) void capture(payload);
    else {
      if (state.collapsed) toggle();
      warn("请先在右侧选择内容");
    }
  }

  function clearPaper() {
    noteLinkPopover?.hide();
    noteLinkCoordinator.clearAll();
    primaryBridge.unmount();
    secondaryBridge.unmount();
    secondaryVersion++;
    noteContextTray?.clear();
    paper = null;
    state.visible = state.editable = state.hasBetterNotesMain = false;
    state.pinMode = readBindings().pinMode;
    state.paperTitle = "";
    state.paperStableKey = state.libraryID = null;
    state.notes = [];
    state.activeNoteStableKey = state.betterNotesMainKey = null;
    state.activeNoteEditable = false;
    state.splitMode = "single";
    state.secondaryNoteStableKey = null;
    state.secondaryNoteTitle = "";
    state.secondaryNoteEditable = false;
    state.activePaneId = "A";
    restoreSingleDockedWidth();
    render();
  }

  async function refresh() {
    if (closed) return;
    const token = ++version;
    try {
      const next = readerContext(win);
      if (!next) return clearPaper();
      // Keep the previous editor mounted until the new target is resolved.
      switching ||= !paper || next.tabID !== paper.tabID ||
        next.attachmentItemID !== paper.attachmentItemID || next.targetStableKey !== paper.targetStableKey;
      if (switching) {
        noteLinkPopover?.hide();
        mathPalette?.close();
        codePalette?.close();
      }
      const binding = readBindings();
      const notes = await listNotes(next, binding);
      if (token !== version) return;
      const result = resolveTargetNote(next, notes, binding);
      if (result.staleBindingCleared || (binding.pinMode && binding.pinnedNoteStableKey &&
          !notes.some(n => n.stableKey === binding.pinnedNoteStableKey))) {
        const latest = readBindings();
        const old = latest.perPaperBindings[next.targetStableKey];
        if (old && old === binding.perPaperBindings[next.targetStableKey] &&
            !notes.some(n => n.stableKey === old)) delete latest.perPaperBindings[next.targetStableKey];
        if (latest.pinMode && latest.pinnedNoteStableKey && latest.pinnedNoteStableKey === binding.pinnedNoteStableKey &&
            !notes.some(n => n.stableKey === latest.pinnedNoteStableKey)) {
          latest.pinnedNoteStableKey = null;
        }
        writeBindings(latest);
      }
      const note = result.selectedNote;
      if (note) {
        const latest = readBindings();
        if (latest.pinMode && !latest.pinnedNoteStableKey) {
          latest.pinnedNoteStableKey = note.stableKey;
          writeBindings(latest);
        }
      }
      paper = next;
      state.paperTitle = next.paperTitle;
      state.paperStableKey = next.targetStableKey;
      state.libraryID = next.libraryID;
      state.editable = next.editable;
      state.notes = notes;
      state.pinMode = readBindings().pinMode;
      state.betterNotesMainKey = notes.find(n => n.kind === "better-notes-main")?.stableKey ?? null;
      state.hasBetterNotesMain = !!state.betterNotesMainKey;
      state.visible = true;
      state.activeNoteStableKey = note?.stableKey ?? null;
      state.activeNoteEditable = Boolean(note?.editable);
      ensureReaderFeatures();
      dockOrderGuard.repair();
      // Reveal #zsn-left-pane BEFORE mounting <note-editor> so Gecko creates the iframe docShell cleanly.
      render();

      if (state.collapsed) {
        if (!note || primaryBridge.getActiveNoteStableKey() !== note.stableKey) {
          mathPalette?.close();
          codePalette?.close();
          imageStudio?.close();
          primaryBridge.cancelMathEdit();
          primaryBridge.cancelCodeEdit();
          primaryBridge.cancelImageEdit();
          noteLinkPopover?.hide();
          noteLinkCoordinator.invalidatePane("A");
          primaryBridge.unmount();
          noteContextTray?.clear();
        }
      } else if (!note) {
        mathPalette?.close();
        codePalette?.close();
        imageStudio?.close();
        primaryBridge.cancelMathEdit();
        primaryBridge.cancelCodeEdit();
        primaryBridge.cancelImageEdit();
        noteLinkPopover?.hide();
        noteLinkCoordinator.invalidatePane("A");
        primaryBridge.unmount();
        noteContextTray?.clear();
        state.activeNoteStableKey = null;
        state.activeNoteEditable = false;
        render();
      } else if (
        primaryBridge.getActiveNoteStableKey() === note.stableKey &&
        primaryBridge.isReadOnly() === !note.editable &&
        primaryBridge.isHealthy()
      ) {
        // Same note (e.g. pinned note or shared Better Notes main note): update tabID in place.
        primaryBridge.setTabID(next.tabID);
      } else {
        const forceRemount = primaryBridge.getActiveNoteStableKey() === note.stableKey && !primaryBridge.isHealthy();
        mathPalette?.close();
        codePalette?.close();
        imageStudio?.close();
        primaryBridge.cancelMathEdit();
        primaryBridge.cancelCodeEdit();
        primaryBridge.cancelImageEdit();
        noteLinkPopover?.hide();
        noteLinkCoordinator.invalidatePane("A");
        noteContextTray?.clear();
        const noteItem = z.Items.get(note.itemID) || (await z.Items.getAsync(note.itemID));
        if (token !== version || closed || state.collapsed) return;
        if (!noteItem) throw Error("无法加载目标笔记");
        await mountIntoPane("A", noteItem, !note.editable, next.tabID, forceRemount);
        if (token !== version || closed) return;
        state.activeNoteStableKey = primaryBridge.getActiveNoteStableKey();
        state.activeNoteEditable = !!state.activeNoteStableKey && !primaryBridge.isReadOnly()
          && primaryBridge.getActiveNoteItem()?.isEditable?.() !== false;
        render();
      }
      if (token !== version) return;
      if (secondaryBridge.getActiveNoteStableKey()) {
        secondaryBridge.setTabID(next.tabID);
      }
      if (!state.collapsed && state.splitMode === "dual" && state.secondaryNoteStableKey && !secondaryBridge.isHealthy()) {
        void ensureVisibleEditorsMounted(false);
      }
      if (toolbarSyncTimer !== null) clearTimeout(toolbarSyncTimer);
      deferUntilFrame(win, () => {
        if (!closed && state.visible && !state.collapsed && !state.floating) dockedResize?.syncLayout();
      });
      toolbarSyncTimer = setTimeout(() => {
        toolbarSyncTimer = null;
        if (!closed && state.visible && !state.collapsed && !state.floating) dockedResize?.syncLayout();
      }, 250);
    } catch (error) {
      if (token !== version) return;
      clearPaper();
      z.logError(error);
      warn(error);
    } finally {
      if (token === version) switching = false;
    }
  }

  function destroy() {
    closed = true;
    version++;
    secondaryVersion++;
    if (cancelDomMoveRecovery) {
      cancelDomMoveRecovery();
      cancelDomMoveRecovery = null;
    }
    if (toolbarSyncTimer !== null) {
      clearTimeout(toolbarSyncTimer);
      toolbarSyncTimer = null;
    }
    cleanup.runAll();
  }

  try {
    const contentBase = rootURI.startsWith("chrome://") ? rootURI : rootURI + "chrome/content/";
    const link = doc.createElementNS(HTML_NS, "link");
    link.setAttribute("rel", "stylesheet");
    link.setAttribute("href", contentBase + "styles/sideNotes.css?t=" + Date.now());
    cleanup.addDom(link);
    (doc.head || doc.documentElement).append(link);
    anchor.before(view.paneEl, view.splitterEl);
    dockOrderGuard = attachDockOrderGuard(win, anchor, view.paneEl, view.splitterEl, scheduleDomMoveRecovery);
    cleanup.add(dockOrderGuard.destroy);
    floatingController = attachFloatingController(win, {
      paneEl: view.paneEl, headerEl: view.headerEl,
      getState: () => ({
        visible: state.visible, collapsed: state.collapsed, floating: state.floating,
        alwaysOnTop: state.alwaysOnTop, snapToDock, rect: floatRect,
        dockedWidth: dockedResize
          ? dockedResize.clampWidth(state.width)
          : clampPaneWidth(state.width, win.innerWidth, isSplitOpen()),
      }),
      onSetFloating: setFloating,
      onUpdateRect(rect, commit) {
        floatRect = rect;
        if (commit) writeFloatRect(rect);
      },
      onAutoHide() {
        if (!state.alwaysOnTop && state.floating && !state.collapsed) toggle();
      },
    });
    cleanup.add(floatingController.destroy);
    dockedResize = attachDockedResizeController(win, {
      paneEl: view.paneEl,
      splitterEl: view.splitterEl,
      anchorEl: anchor,
      getState: () => ({
        visible: state.visible,
        collapsed: state.collapsed,
        floating: state.floating,
        width: state.width,
        expanded: isSplitOpen(),
      }),
      onUpdateWidth(width, commit) {
        noteLinkPopover?.hide();
        state.width = width;
        state.maxDockedWidth = dockedResize?.getMaxWidth();
        if (commit && !isSplitOpen()) setPref("width", width);
      },
    });
    cleanup.add(dockedResize.destroy);
    toolbarBtn = attachReaderToolbarButton(win, toggle, state.visible && !state.collapsed);
    cleanup.add(() => toolbarBtn?.destroy());
    bindShortcuts(win, cleanup, () => state.visible, captureRight, toggle);
    cleanup.addListener(
      win,
      "keydown",
      (ev) => {
        if ((ev as KeyboardEvent).key !== "Escape") return;
        if (mathPalette?.isOpen() || codePalette?.isOpen() || imageStudio?.isOpen()) return;
        if (noteLinkCoordinator.getSnapshot("A") || noteLinkCoordinator.getSnapshot("B")) {
          noteLinkCoordinator.clearAll();
        }
      },
      true
    );
    cleanup.add(() => aiCaptureCleanup?.runAll());
    if (anchor.id === "tabs-deck") {
      const id = z.Notifier.registerObserver({
        notify(event: string, type: string) {
          if (type === "tab" && ["select", "load", "close"].includes(event)) void refresh();
        }
      }, ["tab"], "zsn-tabs");
      cleanup.add(() => z.Notifier.unregisterObserver(id));
    } else {
      const timer = win.setInterval(() => {
        if (paper) win.clearInterval(timer);
        else if (!switching) void refresh();
      }, 300);
      cleanup.add(() => win.clearInterval(timer));
    }
    cleanup.add(deferUntilFrame(win, () => {
      // A tab notification may already have started the first refresh.
      if (version === 0) void refresh();
    }));
    z.uiReadyPromise?.then?.(() => {
      if (closed) return;
      if (!paper || (state.visible && !state.collapsed && state.activeNoteStableKey && !primaryBridge.isHealthy())) {
        void refresh();
      }
    });
    return {
      saveSync() {
        primaryBridge.saveSync();
        secondaryBridge.saveSync();
      },
      syncPrefs,
      destroy,
    };
  } catch (error) { destroy(); throw error; }
}
