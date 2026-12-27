import type { CleanupManager } from "../lifecycle/cleanupManager";
import type { InsertResult } from "../types";

const env = globalThis as any;
const base64 = (): Window => env.atob && env.btoa ? env : env.Zotero.getMainWindow();
const stale = "原图片已变化或已切换笔记，请重新双击编辑";
const unavailable = "图片附件尚未下载或无法读取，请同步附件后重试";

export interface ImageTarget {
  inst: any;
  noteItem: any;
  view: any;
  node: any;
  pos: number;
  isCurrent: () => boolean;
}

interface Options {
  iframeWin: Window;
  scope: CleanupManager;
  getInstance: () => any;
  getNote: () => any;
  getFrameRect: () => DOMRect | null;
  isReadOnly: () => boolean;
  onWarn: (message: string) => void;
  onRequestEdit: (target: ImageTarget, bytes: Uint8Array, mime: string, rect: DOMRect | null) => void;
}

export function getEditorView(inst: any) {
  try {
    return inst._iframeWindow?.wrappedJSObject?._currentEditorInstance?._editorCore?.view;
  } catch { return null; }
}

const imageWrapper = ".regular-image, .external-image";
const excludedTargets = [
  ".toolbar", ".editor-toolbar", ".popup", ".popup-container", ".zsn-img-overlay",
  ".zsn-img-popover", ".zsn-code-overlay-bar", "a[href]", "button", "input", "select", "textarea",
].join(", ");

export function resolveClickedImage(doc: Document, event: MouseEvent):
    { img: HTMLImageElement; wrapper: HTMLElement | null; direct: boolean } | null {
  const target = event.target as Element | null;
  if (!target?.closest?.(".ProseMirror")) return null;
  const wrapper = target.closest<HTMLElement>(imageWrapper) ?? null;
  const control = target.closest(excludedTargets);
  // Let an enclosing link handle its click, but keep controls within a NodeView selectable.
  if (control && control !== wrapper && !wrapper?.contains(control)) return null;
  if (target.localName === "img") {
    if (target.classList?.contains("ProseMirror-separator")) return null;
    return { img: target as HTMLImageElement, wrapper, direct: true };
  }
  const child = wrapper?.querySelector<HTMLImageElement>("img:not(.ProseMirror-separator)");
  if (child?.closest(".ProseMirror")) return { img: child, wrapper, direct: true };

  // A positioned paragraph or list item can receive the hit over a floated NodeView.
  const { clientX: x, clientY: y } = event;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const images = doc.querySelectorAll<HTMLImageElement>(".ProseMirror .regular-image img, .ProseMirror .external-image img");
  for (const img of images) {
    if (img.hidden || img.classList.contains("ProseMirror-separator")) continue;
    const rect = img.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      if (img.checkVisibility?.({ visibilityProperty: true }) === false) continue;
      return { img, wrapper: img.closest<HTMLElement>(imageWrapper), direct: false };
    }
  }
  return null;
}

export function locateImageNode(view: any, img: HTMLImageElement, key: string | null) {
  const doc = view.state.doc;
  const src = img.getAttribute("src") || img.src;
  function matches(node: any) {
    return node?.type?.name === "image" && (!key || !node.attrs.attachmentKey || node.attrs.attachmentKey === key);
  }
  function owns(pos: number) {
    try {
      const dom = view.nodeDOM?.(pos);
      return dom === img || dom?.contains?.(img);
    } catch { return false; }
  }
  try {
    const pos = view.posAtDOM(img, 0);
    const node = doc.nodeAt(pos);
    if (matches(node) && (!view.nodeDOM || owns(pos))) return { pos, node };
  } catch { /* Some image NodeViews do not expose a DOM position. */ }
  const candidates: { pos: number; node: any }[] = [];
  let exact: { pos: number; node: any } | undefined;
  doc.descendants((node: any, pos: number) => {
    if (exact || !matches(node)) return;
    if (owns(pos)) exact = { node, pos };
    else if (key ? node.attrs.attachmentKey === key : src && src === node.attrs.src) candidates.push({ node, pos });
  });
  return exact ?? (candidates.length === 1 ? candidates[0] : undefined);
}

function binaryBytes(value: string) {
  return Uint8Array.from(value, c => c.charCodeAt(0));
}

async function readFile(path: string): Promise<Uint8Array> {
  const readers = [
    () => (env.IOUtils ?? env.Zotero.getMainWindow?.()?.IOUtils)?.read(path),
    () => env.OS?.File?.read(path),
    async () => {
      const value = await env.Zotero.File?.getBinaryContentsAsync(path);
      return typeof value === "string" ? binaryBytes(value) : value;
    },
    async () => {
      const uri = env.Zotero.File?.pathToFileURI?.(path) ??
        encodeURI("file://" + (path.startsWith("/") ? "" : "/") + path.replace(/\\/g, "/")).replace(/#/g, "%23");
      const response = await fetch(uri);
      if (response.ok) return response.arrayBuffer();
    },
  ];
  for (const read of readers) {
    try {
      const data = await read();
      if (data?.byteLength) return new Uint8Array(data);
    } catch { /* Try the next available chrome file API. */ }
  }
  throw Error(unavailable);
}

async function readImage(note: any, key: string | null, sources: string[]) {
  if (key) {
    const item = await env.Zotero.Items.getByLibraryAndKey(note.libraryID, key);
    if (!item || item.libraryID !== note.libraryID || item.parentItemID !== note.id ||
        (item.isAttachment && !item.isAttachment())) throw Error(unavailable);
    const path = await item.getFilePathAsync();
    if (!path) throw Error(unavailable);
    const bytes = await readFile(path);
    const mime = item.attachmentContentType || (await env.Zotero.MIME?.getMIMETypeFromFile?.(path)) ||
      (bytes[0] === 255 ? "image/jpeg" : "image/png");
    if (!/^image\//i.test(mime)) throw Error("附件不是图片");
    return { bytes, mime };
  }
  for (const source of sources) {
    const match = /^data:(image\/[\w.+-]+)(?:;[^,;]+)*;base64,([\s\S]+)$/i.exec(source);
    if (match) return { bytes: binaryBytes(base64().atob(match[2])), mime: match[1] };
  }
  throw Error("暂不支持外部图片，请先将图片保存到笔记中");
}

function valid(target: ImageTarget) {
  const { inst, noteItem, view, node, pos } = target;
  return target.isCurrent() && !inst._destroyed && noteItem.isEditable() &&
    (inst._item?.id == null || inst._item.id === noteItem.id) && getEditorView(inst) === view &&
    view.editable !== false && view.state.doc.nodeAt(pos) === node;
}

export function attachImageNodeInteraction(opts: Options) {
  let serial = 0;
  opts.scope.add(() => { serial++; });
  function canEdit(img: HTMLImageElement) {
    return img?.localName === "img" && !img.classList?.contains("ProseMirror-separator") &&
      img.closest(".ProseMirror") && !opts.isReadOnly() && getEditorView(opts.getInstance())?.editable !== false;
  }
  async function openEditForImage(img: HTMLImageElement) {
    if (!canEdit(img)) return;
    const request = ++serial;
    const inst = opts.getInstance(), noteItem = opts.getNote();
    const isCurrent = () => request === serial && inst === opts.getInstance() &&
      noteItem.id === opts.getNote()?.id && !opts.isReadOnly();
    try {
      const view = getEditorView(inst);
      const key = img.getAttribute("data-attachment-key");
      const match = view && locateImageNode(view, img, key);
      if (!match) throw Error("无法定位笔记图片，请重新打开笔记");
      const target = { ...match, inst, noteItem, view, isCurrent };
      if (!valid(target)) throw Error(stale);
      const attrs = target.node.attrs;
      const { bytes, mime } = await readImage(noteItem, attrs.attachmentKey || key, [attrs.src, img.src]);
      if (!valid(target)) throw Error(stale);
      const rect = img.getBoundingClientRect?.();
      const frame = opts.getFrameRect();
      const x = (rect?.left ?? 0) + (frame?.left ?? 0), y = (rect?.top ?? 0) + (frame?.top ?? 0);
      opts.onRequestEdit(target, bytes, mime, rect ? {
        x, y, left: x, top: y, right: x + rect.width, bottom: y + rect.height,
        width: rect.width, height: rect.height, toJSON: () => ({ x, y, width: rect.width, height: rect.height }),
      } : null);
    } catch (error) {
      if (isCurrent()) opts.onWarn(error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : unavailable);
    }
  }
  opts.scope.addListener(opts.iframeWin, "dblclick", event => {
    if (opts.isReadOnly()) return;
    const img = resolveClickedImage(opts.iframeWin.document, event as MouseEvent)?.img;
    if (!img || !canEdit(img)) return;
    event.preventDefault();
    // Let the layout controller on the same window dismiss its selection.
    event.stopPropagation();
    void openEditForImage(img);
  }, true);
  return { openEditForImage };
}

function pngUrl(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return "data:image/png;base64," + base64().btoa(binary);
}

export async function replaceNoteImage(target: ImageTarget, pngBytes: Uint8Array): Promise<InsertResult> {
  const { inst, noteItem, view, node, pos } = target;
  const zotero = env.Zotero;
  let attachment: any;
  let dispatched = false;
  try {
    if (!valid(target)) throw Error(stale);
    const api = zotero?.Attachments;
    if (api?.importEmbeddedImage) {
      const ChromeBlob = env.Blob ?? zotero.getMainWindow().Blob;
      attachment = await api.importEmbeddedImage({
        blob: new ChromeBlob([pngBytes], { type: "image/png" }), parentItemID: noteItem.id,
        saveOptions: { notifierData: { noteEditorID: inst.instanceID } },
      });
      if (!attachment?.key) throw Error("图片附件导入失败");
    }
    if (!valid(target)) throw Error(stale);
    const attrs = {
      ...node.attrs, attachmentKey: attachment?.key ?? null,
      src: attachment ? null : pngUrl(pngBytes), tempSrc: null, originalSrc: null,
    };
    const cu = env.Components?.utils;
    const cloned = cu?.cloneInto ? cu.cloneInto(attrs, inst._iframeWindow.wrappedJSObject) : attrs;
    const tr = view.state.tr.setNodeMarkup(pos, undefined, cloned, node.marks);
    dispatched = true;
    await view.dispatch(tr);
    return { ok: true, method: "editor-postmessage", message: "已更新图片" };
  } catch (error) {
    if (attachment) {
      try {
        // A plugin may throw after applying the transaction. Never erase a referenced image.
        let used = false;
        if (dispatched) view.state.doc.descendants?.((n: any) => {
          if (n.attrs?.attachmentKey === attachment.key) used = true;
        });
        if (!used) {
          if (attachment.eraseTx) await attachment.eraseTx();
          else if (attachment.id) await zotero.Items.trashTx(attachment.id);
        }
      } catch (cleanupError) { zotero?.logError?.(cleanupError); }
    }
    return { ok: false, method: "failed", message: error instanceof Error && error.message === stale ? stale : "无法更新笔记图片，请重试" };
  }
}
