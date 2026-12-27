import type { NoteAnchor, ParsedNoteLink, StableItemKey } from "../types";
import { makeStableKey } from "./bindingPolicy";

export const NOTE_LINK_HASH_PREFIX = "#zsn-note=";
const env = globalThis as any;
const codecs = () => env.btoa && env.TextEncoder ? env : env.Zotero.getMainWindow();

export function normalizeNoteText(raw: string): string {
  return raw.replace(/\u200b/g, "").replace(/\s+/gu, " ").trim();
}

export function createLinkGroupId(): string {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  return Array.from({ length: 8 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

function bounded(a: NoteAnchor): NoteAnchor {
  if (a.v !== 1 || typeof a.q !== "string" || !normalizeNoteText(a.q)) throw Error("无效选段");
  const result: NoteAnchor = { v: 1, q: Array.from(normalizeNoteText(a.q)).slice(0, 60).join("") };
  for (const field of ["pre", "suf"] as const) {
    const value = a[field];
    if (value === undefined) continue;
    if (typeof value !== "string") throw Error("无效上下文");
    const chars = Array.from(value);
    result[field] = (field === "pre" ? chars.slice(-24) : chars.slice(0, 24)).join("");
  }
  for (const field of ["n", "p"] as const) {
    const value = a[field];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0) throw Error("无效位置");
    result[field] = value;
  }
  if (a.id !== undefined) {
    if (typeof a.id !== "string" || !/^[\w-]{1,64}$/.test(a.id)) throw Error("无效链接编号");
    result.id = a.id;
  }
  return result;
}

export function buildNoteLinkHref(
  noteItem: { key: string; libraryID?: number } | { itemKey: string; groupID?: number | null },
  anchor: NoteAnchor
): string {
  const key = "key" in noteItem ? noteItem.key : noteItem.itemKey;
  let group = "itemKey" in noteItem ? noteItem.groupID : null;
  if ("libraryID" in noteItem && noteItem.libraryID != null) {
    const library = env.Zotero?.Libraries?.get?.(noteItem.libraryID);
    if (library?.libraryType === "group") {
      group = library.groupID ?? env.Zotero.Groups?.getGroupIDFromLibraryID?.(noteItem.libraryID);
      if (!group) throw Error("找不到群组");
    }
  }
  if (!key || !/^[a-z0-9]+$/i.test(key) || (group != null && (!Number.isSafeInteger(group) || group <= 0)))
    throw Error("无效笔记地址");
  const api = codecs();
  const bytes = new api.TextEncoder().encode(JSON.stringify(bounded(anchor)));
  const payload = api.btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const path = group ? "groups/" + group : "library";
  return "zotero://select/" + path + "/items/" + key + NOTE_LINK_HASH_PREFIX + payload;
}

export function parseNoteLinkHref(href: string | null | undefined): ParsedNoteLink | null {
  try {
    if (!href) return null;
    const match = /^zotero:\/\/select\/(?:library|groups\/(\d+))\/items\/([A-Za-z0-9]+)#zsn-note=([\w-]{1,1200})$/.exec(href);
    if (!match) return null;
    const [, id, itemKey, payload] = match;
    const groupID = id ? Number(id) : null;
    if (id && (!groupID || !Number.isSafeInteger(groupID))) return null;
    const api = codecs();
    const encoded = payload.replace(/-/g, "+").replace(/_/g, "/");
    const binary: string = api.atob(encoded + "=".repeat((4 - encoded.length % 4) % 4));
    if (api.btoa(binary).replace(/=+$/, "") !== encoded) return null;
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const anchor = bounded(JSON.parse(new api.TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    return { href, groupID, itemKey, anchor };
  } catch { return null; }
}

export async function resolveNoteStableKeyFromLink(parsed: ParsedNoteLink): Promise<StableItemKey | null> {
  try {
    const z = env.Zotero;
    const libraryID = parsed.groupID == null ? z.Libraries?.userLibraryID ?? 1
      : await z.Groups?.getLibraryIDFromGroupID?.(parsed.groupID);
    if (!Number.isSafeInteger(libraryID) || libraryID <= 0) return null;
    const items = z.Items;
    const item = await (items?.getByLibraryAndKeyAsync ?? items?.getByLibraryAndKey)?.call(items, libraryID, parsed.itemKey);
    if (!item || item.deleted || item.trashed || item.isInTrash?.() || item.isNote?.() === false) return null;
    return makeStableKey(libraryID, parsed.itemKey);
  } catch { return null; }
}

// Positions are Unicode code points. DOM boundaries remain UTF-16 offsets.
function indexText(root: Element, range?: Range) {
  const chars: string[] = [];
  const points: { node: Text; start: number; end: number }[] = [];
  let first = -1, last = -1;
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  for (let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
    if (node.parentElement?.closest(".math-src,.katex-html,style,script,.ProseMirror-separator")) continue;
    const selected = range?.intersectsNode(node);
    const lo = range?.startContainer === node ? range.startOffset : 0;
    const hi = range?.endContainer === node ? range.endOffset : node.length;
    let end = 0;
    for (const c of node.data) {
      const start = end;
      end += c.length;
      if (c === "\u200b") continue;
      const space = /\s/u.test(c);
      if (space && (!chars.length || chars.at(-1) === " ")) continue;
      if (!space && selected && start >= lo && end <= hi) {
        if (first < 0) first = chars.length;
        last = chars.length;
      }
      chars.push(space ? " " : c);
      points.push({ node, start, end });
    }
  }
  if (chars.at(-1) === " ") { chars.pop(); points.pop(); }
  return { chars, points, first, last };
}

export function buildNoteAnchorFromDom(root: Element, range: Range, linkId?: string): NoteAnchor | null {
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return null;
  const { chars, first, last } = indexText(root, range);
  if (first < 0) return null;
  return {
    v: 1, q: chars.slice(first, Math.min(first + 60, last + 1)).join("").trimEnd(),
    pre: chars.slice(Math.max(0, first - 24), first).join(""),
    suf: chars.slice(last + 1, last + 25).join(""),
    p: first, n: last - first + 1, ...(linkId ? { id: linkId } : {}),
  };
}

export function findAnchorRangeInDom(doc: Document, root: Element, anchor: NoteAnchor): Range | null {
  const q = Array.from(normalizeNoteText(anchor.q));
  if (!q.length) return null;
  const { chars, points } = indexText(root);
  const pre = Array.from(anchor.pre ?? "").reverse(), suf = Array.from(anchor.suf ?? "");
  const length = Math.max(q.length, anchor.n ?? 0);
  function best(slice: string[], shift: number, fuzzy = false) {
    let winner = -1, score = -1;
    for (let i = 0; i + slice.length <= chars.length; i++) {
      if (chars[i] !== slice[0] || !slice.every((c, j) => c === chars[i + j])) continue;
      const p = i - shift;
      if (p < 0) continue;
      let left = 0, right = 0;
      while (left < pre.length && pre[left] === chars[p - left - 1]) left++;
      while (right < suf.length && suf[right] === chars[p + length + right]) right++;
      const distance = Math.abs(p - (anchor.p ?? p));
      if (fuzzy && left + right < 2 && (anchor.p == null || distance > 3)) continue;
      const rank = left + right + 1 / (1 + distance);
      if (rank > score) { score = rank; winner = p; }
    }
    return winner;
  }
  let p = best(q, 0);
  if (p < 0 && q.length > 24) {
    p = best(q.slice(0, 24), 0, true);
    const shift = Math.floor((q.length - 24) / 2);
    if (p < 0) p = best(q.slice(shift, shift + 24), shift, true);
  }
  if (p < 0) return null;
  const start = points[p], end = points[Math.min(p + length, points.length) - 1];
  const range = doc.createRange();
  range.setStart(start.node, start.start);
  range.setEnd(end.node, end.end);
  return range;
}
