import type { BindingState, NoteSummary, PaperContext } from "../types";
import { makeStableKey, parseStableKey } from "./bindingPolicy";

const env = globalThis as any;
export function validNote(item: any) {
  if (!item?.isNote?.() || item.deleted || item.parentItem?.deleted) return false;
  return !(typeof item.inTrash === "function" ? item.inTrash() : item.inTrash);
}

export function lookupNote(key: string) {
  const parsed = parseStableKey(key);
  if (!parsed) return null;
  const item = env.Zotero.Items.getByLibraryAndKey(parsed.libraryID, parsed.itemKey);
  return validNote(item) ? item : null;
}

export async function lookupNoteAsync(key: string) {
  const parsed = parseStableKey(key);
  if (!parsed) return null;
  const z = env.Zotero;
  const item = z.Items.getByLibraryAndKeyAsync
    ? await z.Items.getByLibraryAndKeyAsync(parsed.libraryID, parsed.itemKey)
    : z.Items.getByLibraryAndKey(parsed.libraryID, parsed.itemKey);
  return validNote(item) ? item : null;
}

export async function betterNotesMain(libraryID?: number) {
  const z = env.Zotero;
  // 1. Better Notes v3.x workspace note tabs open in Zotero main window
  try {
    const mainWin = z.getMainWindow?.();
    const tabs: any[] = mainWin?.Zotero_Tabs?._tabs ?? [];
    for (const tab of tabs) {
      if (tab?.type !== "note" || !tab.data?.itemID) continue;
      const item = await z.Items.getAsync(tab.data.itemID);
      if (validNote(item) && (libraryID === undefined || item.libraryID === libraryID)) return item;
    }
  } catch { /* Optional Better Notes workspace tab probe */ }

  // 2. Legacy / plugin API fallbacks
  for (const probe of [
    () => z.BetterNotes?.data?.workspace?.mainId,
    () => z.BetterNotes?.api?.note?.getMainNote?.(),
    () => z.Prefs.get("extensions.zotero.Knowledge4Zotero.mainNoteId", true),
    () => z.Prefs.get("Knowledge4Zotero.mainNoteId")
  ]) {
    try {
      const value = await probe();
      const id = Number(value?.id ?? value?.itemID ?? value);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      const item = await z.Items.getAsync(id);
      if (validNote(item) && (libraryID === undefined || item.libraryID === libraryID)) return item;
    } catch { /* Optional integration, try the next source. */ }
  }
  return null;
}

export function readerContext(win: any): PaperContext | null {
  const z = env.Zotero;
  const main = !!win.document.getElementById("tabs-deck");
  const tabs = win.Zotero_Tabs;
  if (main && tabs?.selectedType !== "reader") return null;
  const reader = main ? z.Reader?.getByTabID?.(tabs.selectedID)
    : win.reader ?? z.Reader?._readers?.find((r: any) =>
        r._window === win || r._iframeWindow?.top === win);
  const id = (main && tabs._getTab?.(tabs.selectedID)?.tab?.data?.itemID)
    || reader?._item?.id || reader?.itemID;
  const attachment = id && z.Items.get(id);
  if (!attachment || attachment.deleted) return null;
  const target = attachment.parentItem || attachment;
  if (target.deleted) return null;
  return {
    tabID: main ? tabs.selectedID : reader?.tabID ?? reader?._tabID ?? "reader-" + id,
    windowType: main ? "main" : "reader", attachmentItemID: id,
    targetItemID: target.id, targetStableKey: makeStableKey(target.libraryID, target.key),
    libraryID: target.libraryID, paperTitle: target.getField("title") || "未命名论文",
    editable: !!target.isEditable() && !!target.isRegularItem()
  };
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/** Extract clean single-line preview snippet (second line of note body, distinct from title). */
export function extractNoteSnippet(rawHtml: string | null | undefined, title: string): string | undefined {
  if (!rawHtml) return undefined;
  const cleaned = rawHtml
    .replace(/<(?:style|script)\b[\s\S]*?<\/(?:style|script)>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|tr|pre)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    // Strip any unclosed trailing HTML tag caused by prefix slicing (e.g. long <div data-citation-items="...)
    .replace(/<[^>]*$/g, "");
  const lines = decodeBasicEntities(cleaned)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (!lines.length) return undefined;
  const normTitle = title.replace(/\s+/g, " ").trim();
  const rest =
    normTitle && lines[0] === normTitle
      ? lines.slice(1)
      : normTitle && lines[0]!.startsWith(normTitle) && lines[0]!.length <= normTitle.length + 4
        ? lines.slice(1)
        : lines;
  const joined = rest.slice(0, 2).join(" ").trim();
  if (!joined || joined === normTitle) return undefined;
  return joined.length > 140 ? joined.slice(0, 140) + "…" : joined;
}

function buildCollectionPathMap(libraryID: number): Map<number, string> {
  const z = env.Zotero;
  const rawCols: any[] = z.Collections?.getByLibrary?.(libraryID, true) ?? [];
  const byId = new Map<number, { name: string; parentID: number | null }>();
  for (const col of rawCols) {
    if (!col || col.deleted) continue;
    const id = Number(col.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const parentID = Number(col.parentID);
    byId.set(id, {
      name: String(col.name || "未命名文件夹").trim() || "未命名文件夹",
      parentID: Number.isSafeInteger(parentID) && parentID > 0 ? parentID : null,
    });
  }
  const paths = new Map<number, string>();
  const resolvePath = (id: number): string => {
    const cached = paths.get(id);
    if (cached !== undefined) return cached;
    const parts: string[] = [];
    const seen = new Set<number>();
    let cur: number | null = id;
    while (cur !== null && !seen.has(cur)) {
      seen.add(cur);
      const entry = byId.get(cur);
      if (!entry) break;
      parts.unshift(entry.name);
      cur = entry.parentID;
    }
    const full = parts.join(" / ");
    paths.set(id, full);
    return full;
  };
  for (const id of byId.keys()) resolvePath(id);
  return paths;
}

function resolveItemCollections(item: any, parentItem: any, colPaths: Map<number, string>): string[] {
  const holder = parentItem || item;
  const ids: number[] =
    typeof holder?.getCollections === "function" ? holder.getCollections() || [] : [];
  const names: string[] = [];
  for (const rawId of ids) {
    const path = colPaths.get(Number(rawId));
    if (path && !names.includes(path)) names.push(path);
  }
  return names;
}

function buildNoteSummary(
  item: any, parent: any, colPaths: Map<number, string>, libraryID: number,
  stableKey: string, kind: NoteSummary["kind"]
): NoteSummary {
  const title = item.getNoteTitle?.() || "未命名笔记";
  const parentKey = parent?.key || item.parentKey;
  return {
    itemID: Number(item.id), stableKey, libraryID, itemKey: String(item.key), title, kind,
    parentStableKey: parentKey ? makeStableKey(libraryID, parentKey) : null,
    parentTitle: String(parent?.getField?.("title") || "").trim() || undefined,
    snippet: extractNoteSnippet(String(item.getNote?.() || "").slice(0, 2400), title),
    collections: resolveItemCollections(item, parent, colPaths),
    dateModified: String(item.dateModified || ""),
    editable: Boolean(item.isEditable?.() ?? true),
  };
}

export async function listNotes(paper: PaperContext, state: BindingState) {
  const z = env.Zotero;
  const notes = new Map<string, NoteSummary>();
  const colPaths = buildCollectionPathMap(paper.libraryID);
  function add(item: any, kind: NoteSummary["kind"]) {
    if (!validNote(item)) return;
    const stableKey = makeStableKey(item.libraryID, item.key);
    if (notes.has(stableKey)) return;
    notes.set(stableKey, buildNoteSummary(item, item.parentItem, colPaths, item.libraryID, stableKey, kind));
  }
  add(await betterNotesMain(paper.libraryID), "better-notes-main");
  const parent = z.Items.get(paper.targetItemID);
  if (parent?.isRegularItem?.()) {
    for (const note of await z.Items.getAsync(parent.getNotes())) add(note, "child");
  }
  const ids = await z.DB.columnQueryAsync(
    `SELECT i.itemID FROM items i JOIN itemNotes n USING(itemID)
     LEFT JOIN deletedItems d USING(itemID)
     WHERE i.libraryID=? AND n.parentItemID IS NULL AND d.itemID IS NULL
     ORDER BY i.dateModified DESC, i.itemID DESC LIMIT 8`, [paper.libraryID]);
  for (const note of await z.Items.getAsync(ids || [])) add(note, "standalone");
  for (const key of [state.pinnedNoteStableKey, state.perPaperBindings[paper.targetStableKey]]) {
    if (key) add(await lookupNoteAsync(key), "pinned");
  }
  return [...notes.values()];
}

/**
 * Fetches ALL non-deleted notes in the current library (both standalone notes and every paper's
 * child notes) using Zotero's proven batched Items API, enriched with parent paper title, preview
 * snippet, and Zotero folder (collection) hierarchy paths.
 */
export async function listAllLibraryNotes(
  libraryID: number,
  _currentPaperStableKey?: string | null,
  betterNotesMainKey?: string | null
): Promise<NoteSummary[]> {
  const z = env.Zotero;
  const colPaths = buildCollectionPathMap(libraryID);
  const ids: number[] =
    (await z.DB.columnQueryAsync(
      `SELECT i.itemID FROM items i
       JOIN itemNotes n USING(itemID)
       LEFT JOIN deletedItems d USING(itemID)
       WHERE i.libraryID=? AND d.itemID IS NULL
       ORDER BY i.dateModified DESC, i.itemID DESC`,
      [libraryID]
    )) || [];

  if (!ids.length) return [];

  const noteItems: any[] = (await z.Items.getAsync(ids)) || [];

  // Batch-load parent items so parent titles & collection memberships are guaranteed loaded
  const parentIdSet = new Set<number>();
  for (const item of noteItems) {
    const pid = Number(item?.parentID ?? item?.parentItemID);
    if (Number.isSafeInteger(pid) && pid > 0) parentIdSet.add(pid);
  }
  const parentMap = new Map<number, any>();
  if (parentIdSet.size > 0) {
    const parents: any[] = (await z.Items.getAsync([...parentIdSet])) || [];
    for (const p of parents) {
      if (p?.id) parentMap.set(Number(p.id), p);
    }
  }

  const result: NoteSummary[] = [];
  for (const item of noteItems) {
    if (!validNote(item)) continue;
    const pid = Number(item.parentID ?? item.parentItemID);
    const parentItem =
      (Number.isSafeInteger(pid) && pid > 0 ? parentMap.get(pid) : null) || item.parentItem || null;
    if (parentItem && (parentItem.deleted || (typeof parentItem.inTrash === "function" ? parentItem.inTrash() : parentItem.inTrash))) {
      continue;
    }

    const libID = Number(item.libraryID ?? libraryID);
    const itemKey = String(item.key || "");
    if (!itemKey) continue;
    const stableKey = makeStableKey(libID, itemKey);
    const kind = stableKey === betterNotesMainKey ? "better-notes-main"
      : parentItem?.key || item.parentKey ? "child" : "standalone";
    result.push(buildNoteSummary(item, parentItem, colPaths, libID, stableKey, kind));
  }
  return result;
}
