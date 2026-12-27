import type { EditorBridgeHandle, NoteLinkDirection, NoteSelectionSnapshot, PaneId, ParsedNoteLink,
  SplitMode, StableItemKey, ToastLevel } from "../types";
import { buildNoteLinkHref, createLinkGroupId, resolveNoteStableKeyFromLink } from "../notes/noteLink";

export interface NoteLinkCoordinatorHost {
  getBridge(pane: PaneId): EditorBridgeHandle;
  getPaneNoteKey(pane: PaneId): StableItemKey | null;
  getPaneNoteItem(pane: PaneId): any | null;
  getSplitMode(): SplitMode;
  openNoteInPane(pane: PaneId, noteKey: StableItemKey): Promise<boolean>;
  showToast(message: string, level?: ToastLevel): void;
}

export interface NoteLinkCoordinatorHandle {
  updateSelection(pane: PaneId, snapshot: NoteSelectionSnapshot | null): void;
  getSnapshot(pane: PaneId): NoteSelectionSnapshot | null;
  hasDualSelection(): boolean;
  getActivePane(): PaneId;
  connect(direction: NoteLinkDirection): Promise<boolean>;
  navigateFromLink(sourcePane: PaneId, parsed: ParsedNoteLink): Promise<boolean>;
  unlinkFromLink(sourcePane: PaneId, parsed: ParsedNoteLink, linkEl?: Element): Promise<boolean>;
  invalidatePane(pane: PaneId): void;
  clearAll(): void;
  destroy(): void;
}

const opposite = (pane: PaneId) => pane === "A" ? "B" : "A";

function isOverlappingSameNote(a: NoteSelectionSnapshot, b: NoteSelectionSnapshot): boolean {
  if (a.noteKey !== b.noteKey) return false;
  if (a.from != null && a.to != null && b.from != null && b.to != null &&
      a.from < b.to && b.from < a.to) return true;
  if (a.anchor.p != null && b.anchor.p != null) {
    const aEnd = a.anchor.p + (a.anchor.n ?? Array.from(a.anchor.q).length);
    const bEnd = b.anchor.p + (b.anchor.n ?? Array.from(b.anchor.q).length);
    if (a.anchor.p < bEnd && b.anchor.p < aEnd) return true;
  }
  return a.anchor.q === b.anchor.q && a.anchor.pre === b.anchor.pre && a.anchor.suf === b.anchor.suf;
}

export function createNoteLinkCoordinator(host: NoteLinkCoordinatorHost): NoteLinkCoordinatorHandle {
  const staged: Record<PaneId, NoteSelectionSnapshot | null> = { A: null, B: null };
  let active: PaneId = "A";
  let jump: AbortController | undefined;
  let busy = false, destroyed = false;

  function current(s: NoteSelectionSnapshot) {
    return host.getPaneNoteKey(s.pane) === s.noteKey &&
      host.getBridge(s.pane).getGeneration() === s.generation;
  }
  function getSnapshot(pane: PaneId) {
    const s = staged[pane];
    return s && current(s) ? s : null;
  }
  function hasDualSelection() {
    const a = getSnapshot("A"), b = getSnapshot("B");
    return Boolean(a && b && !isOverlappingSameNote(a, b));
  }
  function invalidatePane(pane: PaneId) {
    staged[pane] = null;
    host.getBridge(pane).setStagedHighlight(null);
  }
  function clearAll() {
    invalidatePane("A");
    invalidatePane("B");
  }
  function updateSelection(pane: PaneId, snapshot: NoteSelectionSnapshot | null) {
    if (destroyed) return;
    // A collapsed DOM selection on blur does not discard the staged excerpt.
    if (!snapshot) return;
    if (snapshot.pane !== pane || !current(snapshot)) return invalidatePane(pane);
    staged[pane] = snapshot;
    active = pane;
    const other = opposite(pane);
    host.getBridge(pane).setStagedHighlight(null);
    host.getBridge(other).setStagedHighlight(getSnapshot(other));
  }
  function warn(message: string) {
    if (!destroyed) host.showToast(message, "warn");
    return false;
  }
  async function connect(direction: NoteLinkDirection) {
    if (busy || destroyed) return false;
    const a = getSnapshot("A"), b = getSnapshot("B");
    if (!a || !b) return warn("请在左右两栏中分别选择文字");
    if (isOverlappingSameNote(a, b)) return warn("不能将同一段文字链接到自身");
    busy = true;
    try {
      const itemA = host.getPaneNoteItem("A"), itemB = host.getPaneNoteItem("B");
      for (const item of [itemA, itemB]) {
        if (!item || item.deleted || item.trashed || item.editable === false || item.isEditable?.() === false)
          return warn("笔记不可编辑");
      }
      const id = createLinkGroupId();
      const ab = buildNoteLinkHref(itemB, { ...b.anchor, id });
      const ba = buildNoteLinkHref(itemA, { ...a.anchor, id });
      const first = direction === "BtoA" ? b : a;
      const sameNote = a.noteKey === b.noteKey;
      const writerPane = first.pane;
      const writerBridge = host.getBridge(writerPane);
      // Resolve the other editor's excerpt by anchor in the writer's document.
      const adapt = (snap: NoteSelectionSnapshot): NoteSelectionSnapshot =>
        snap.pane === writerPane ? snap : {
          ...snap, pane: writerPane, generation: writerBridge.getGeneration(),
          from: null, to: null, range: undefined,
        };
      const firstHref = first === a ? ab : ba;
      const result = await writerBridge.applyNoteLink(adapt(first), firstHref);
      if (!result.ok) {
        if (staged[first.pane] === first && /选段已变化|无可链接/.test(result.message || ""))
          invalidatePane(first.pane);
        return warn(result.message || "建立笔记链接失败");
      }
      if (direction === "both") {
        let linked = false;
        try {
          if (!destroyed && current(a) && current(b) && staged.B === b) {
            const secondBridge = sameNote ? writerBridge : host.getBridge("B");
            linked = (await secondBridge.applyNoteLink(sameNote ? adapt(b) : b, ba)).ok;
          }
        } catch { /* Roll back only our newly generated group. */ }
        if (!linked) {
          let undone = false;
          try {
            if (current(a) && host.getBridge("A") === writerBridge)
              undone = (await writerBridge.unlinkNoteLink(firstHref)).ok;
          } catch { /* Report partial completion below. */ }
          return warn(undone ? "双向链接失败，已撤销第一处链接" : "双向链接失败，第一处链接可能仍然保留");
        }
      }
      if (destroyed) return false;
      if (sameNote) writerBridge.saveSync();
      if (staged.A === a) invalidatePane("A");
      if (staged.B === b) invalidatePane("B");
      host.showToast(direction === "both" ? "已建立笔记双向链接" : "已建立笔记链接", "success");
      return true;
    } catch { return warn("建立笔记链接失败"); }
    finally { busy = false; }
  }

  async function navigateFromLink(source: PaneId, parsed: ParsedNoteLink) {
    if (destroyed) return false;
    jump?.abort();
    const env = globalThis as any;
    const Controller = env.AbortController ?? env.Zotero.getMainWindow().AbortController;
    const controller: AbortController = new Controller();
    jump = controller;
    const { signal } = controller;
    try {
      const key = await resolveNoteStableKeyFromLink(parsed);
      if (signal.aborted) return false;
      if (!key) return warn("目标笔记不存在或已被移入回收站");
      let target: PaneId = opposite(source);
      const alreadyOpen = host.getPaneNoteKey(target) === key && (target === "A" || host.getSplitMode() === "dual");
      if (!alreadyOpen) {
        if (host.getPaneNoteKey(source) === key) target = source;
        else if (!await host.openNoteInPane(target, key))
          return signal.aborted ? false : warn("无法打开目标笔记");
      }
      if (signal.aborted) return false;
      const bridge = host.getBridge(target);
      const ready = await bridge.whenReady(key, signal);
      if (signal.aborted || host.getPaneNoteKey(target) !== key) return false;
      if (!ready) return warn("目标笔记尚未就绪");
      const found = await bridge.revealAnchor(parsed.anchor, signal);
      if (signal.aborted || host.getPaneNoteKey(target) !== key) return false;
      if (!found) host.showToast("已打开目标笔记（原选段可能已修改）", "info");
      return true;
    } catch { return signal.aborted ? false : warn("无法打开目标笔记"); }
  }

  async function unlinkFromLink(sourcePane: PaneId, parsed: ParsedNoteLink, linkEl?: Element) {
    if (destroyed) return false;
    try {
      const primaryRes = await host.getBridge(sourcePane).unlinkNoteLink(parsed.href, linkEl);
      if (!primaryRes.ok) return warn(primaryRes.message || "断开链接失败");
      let bothRemoved = false;
      if (parsed.anchor.id && !destroyed) {
        const targetKey = await resolveNoteStableKeyFromLink(parsed);
        if (destroyed) return true;
        const sourceKey = host.getPaneNoteKey(sourcePane);
        const otherPane = opposite(sourcePane);
        if (targetKey && targetKey === sourceKey) {
          // The writer already removed all marks sharing the group ID in one transaction.
          host.getBridge(sourcePane).saveSync();
          bothRemoved = true;
        } else if (targetKey && host.getSplitMode() === "dual" && host.getPaneNoteKey(otherPane) === targetKey) {
          try {
            const partnerRes = await host.getBridge(otherPane).unlinkNoteLink(parsed.href);
            bothRemoved = partnerRes.ok;
          } catch { /* The primary unlink succeeded even if the partner editor closed. */ }
        }
      }
      if (!destroyed) host.showToast(bothRemoved ? "已断开双向笔记链接" : "已断开笔记链接", "success");
      return true;
    } catch { return warn("断开链接失败"); }
  }

  return {
    updateSelection, getSnapshot, hasDualSelection, getActivePane: () => active,
    connect, navigateFromLink, unlinkFromLink, invalidatePane, clearAll,
    destroy() { destroyed = true; jump?.abort(); clearAll(); },
  };
}
