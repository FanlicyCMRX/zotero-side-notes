import type { CleanupManager } from "../lifecycle/cleanupManager";
import { getEditorView, locateImageNode, resolveClickedImage } from "./imageNodeInteraction";

const modes = ["inline", "wrap-left", "wrap-right", "block-left", "block-center", "block-right"] as const;
export type ImageLayoutMode = typeof modes[number];
const directions = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type ResizeHandleDir = typeof directions[number];

export function parseImageLayoutFromTitle(title: string | null | undefined):
    { layout: ImageLayoutMode; cleanTitle: string } {
  let layout: ImageLayoutMode = "block-center";
  // Strip the separator we add, leaving spacing in the user's own title intact.
  const cleanTitle = (title ?? "").replace(/(?:^\[zsn:layout=([^\]]*)\] ?| ?\[zsn:layout=([^\]]*)\])/g, (_, prefix, suffix) => {
    const value = prefix ?? suffix;
    if (modes.includes(value)) layout = value;
    return "";
  });
  return { layout, cleanTitle };
}

export function formatTitleWithImageLayout(existingTitle: string | null | undefined,
    layout: ImageLayoutMode): string | null {
  const { cleanTitle } = parseImageLayoutFromTitle(existingTitle);
  if (layout === "block-center") return cleanTitle || null;
  return (cleanTitle ? cleanTitle + " " : "") + `[zsn:layout=${layout}]`;
}

interface Size { width: number; height: number }
interface ResizeInput {
  dir: ResizeHandleDir;
  startWidth: number;
  startHeight: number;
  dx: number;
  dy: number;
  editorWidth: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function dimensions(width: number, aspect: number, max = 2400): Size {
  width = Math.max(36, Math.min(Math.floor(max), Math.round(width)));
  return { width, height: Math.max(20, Math.round(width * aspect)) };
}

export function computeResizedDimensions(input: ResizeInput): Size {
  const { dir, startWidth, startHeight, dx, dy, editorWidth, naturalWidth, naturalHeight } = input;
  const aspect = positive(naturalWidth) && positive(naturalHeight) ? naturalHeight / naturalWidth :
    positive(startWidth) && positive(startHeight) ? startHeight / startWidth : 1;
  const horizontal = dir.includes("w") ? -dx : dir.includes("e") ? dx : 0;
  const vertical = (dir.includes("n") ? -dy : dir.includes("s") ? dy : 0) / aspect;
  const delta = Math.abs(horizontal) >= Math.abs(vertical) ? horizontal : vertical;
  const max = Math.min(2400, Math.max(editorWidth || 600, naturalWidth || 1600, 1200));
  return dimensions(startWidth + delta, aspect, max);
}

const wrapperSelector = ".regular-image, .external-image";
const originalWidths = new WeakMap<HTMLElement, string>();

function setWidth(el: HTMLElement, width: string) {
  if (el.style.width !== width) el.style.width = width;
}

function restoreExternalWidth(wrapper: Element) {
  const inner = wrapper.querySelector<HTMLElement>(".resized-wrapper");
  if (inner && originalWidths.has(inner)) {
    setWidth(inner, originalWidths.get(inner)!);
    originalWidths.delete(inner);
  }
}

function mirrorLayout(wrapper: HTMLElement, attrs: any) {
  const { layout } = parseImageLayoutFromTitle(attrs.title);
  if (wrapper.getAttribute("data-zsn-layout") !== layout) wrapper.setAttribute("data-zsn-layout", layout);
  if (!positive(attrs.width)) {
    wrapper.removeAttribute("data-zsn-has-width");
    if (wrapper.classList.contains("external-image")) restoreExternalWidth(wrapper);
    return;
  }
  if (wrapper.getAttribute("data-zsn-has-width") !== "true") wrapper.setAttribute("data-zsn-has-width", "true");
  if (wrapper.classList.contains("external-image")) {
    const inner = wrapper.querySelector<HTMLElement>(".resized-wrapper");
    if (!inner) return;
    if (!originalWidths.has(inner)) originalWidths.set(inner, inner.style.width);
    setWidth(inner, Math.round(attrs.width) + "px");
  }
}

function nodeWrapper(view: any, pos: number): HTMLElement | undefined {
  try {
    const dom = view.nodeDOM?.(pos);
    if (dom?.classList?.contains("regular-image") || dom?.classList?.contains("external-image")) return dom;
    return dom?.closest?.(wrapperSelector) ?? dom?.querySelector?.(wrapperSelector);
  } catch { return undefined; }
}

export function syncImageLayoutsInDom(iframeDoc: Document, view: any): void {
  let fallback: NodeListOf<HTMLElement> | undefined;
  let index = 0;
  view?.state?.doc?.descendants?.((node: any, pos: number) => {
    if (node.type.name !== "image") return;
    let wrapper = nodeWrapper(view, pos);
    if (!wrapper) {
      fallback ??= iframeDoc.querySelectorAll<HTMLElement>(".ProseMirror .regular-image, .ProseMirror .external-image");
      wrapper = fallback[index];
    }
    if (wrapper) mirrorLayout(wrapper, node.attrs);
    index++;
  });
}

interface Options {
  iframeWin: Window;
  iframeDoc: Document;
  scope: CleanupManager;
  getInstance: () => any;
  getNote: () => any;
  isReadOnly: () => boolean;
  onRequestEditImage?: (img: HTMLImageElement) => void;
}

const layoutGroups: [string, [ImageLayoutMode, string][]][] = [
  ["嵌入型", [["inline", "嵌入行内"]]],
  ["文字环绕", [["wrap-left", "左浮环绕"], ["wrap-right", "右浮环绕"]]],
  ["独立成行", [["block-left", "左对齐"], ["block-center", "居中"], ["block-right", "右对齐"]]],
];

// Draw the image and the surrounding text in a common 24 × 20 viewBox.
function layoutIcon(doc: Document, parent: HTMLElement, mode: ImageLayoutMode) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 20");
  svg.setAttribute("aria-hidden", "true");
  const x = mode === "wrap-left" || mode === "block-left" ? 1 : mode.endsWith("right") ? 13 : 7;
  const lines = mode === "inline" ? "M1 13h4m14 0h4" :
    mode === "wrap-left" ? "M14 6h9m-9 4h9m-9 4h9" :
    mode === "wrap-right" ? "M1 6h9m-9 4h9m-9 4h9" : "";
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", `M1 2h22M1 18h22 ${lines} M${x} 6h10v8h-10z m1 7 3-4 2 3 1-1 2 2`);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-linecap", "round");
  svg.appendChild(path);
  parent.appendChild(svg);
}

function createOverlay({ iframeDoc: doc, scope, onRequestEditImage }: Options) {
  function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls: string, text?: string) {
    const el = doc.createElement(tag);
    el.className = "zsn-img-" + cls;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  function button(parent: HTMLElement, cls: string, text?: string) {
    const el = add(parent, "button", cls, text);
    el.type = "button";
    return el;
  }
  const root = add(doc.body, "div", "overlay");
  scope.addDom(root);
  root.hidden = true;
  const box = add(root, "div", "box");
  const handles = directions.map(dir => {
    const el = add(root, "div", "handle");
    el.setAttribute("data-dir", dir);
    return { dir, el };
  });
  const badge = add(root, "div", "size-badge");
  badge.hidden = true;
  const trigger = button(root, "layout-trigger");
  trigger.title = "图片布局与大小";
  trigger.setAttribute("aria-expanded", "false");
  layoutIcon(doc, trigger, "wrap-left");
  const pop = add(root, "div", "popover");
  pop.hidden = true;
  pop.style.maxHeight = "calc(100vh - 16px)";
  pop.style.overflow = "auto";
  const head = add(pop, "div", "pop-head");
  add(head, "span", "pop-title", "布局与大小");
  const close = button(head, "pop-close", "×");
  close.setAttribute("aria-label", "关闭");
  function section(label: string) {
    const el = add(pop, "div", "pop-section");
    add(el, "div", "pop-label", label);
    return el;
  }
  const buttons = layoutGroups.flatMap(([label, layouts]) => {
    const grid = add(section(label), "div", "mode-grid zsn-img-mode-grid-" + layouts.length);
    return layouts.map(([mode, text]) => {
      const el = button(grid, "mode-btn");
      el.setAttribute("data-layout", mode);
      el.setAttribute("aria-pressed", "false");
      layoutIcon(doc, add(el, "span", "mode-ico"), mode);
      add(el, "span", "mode-txt", text);
      return { el, mode };
    });
  });
  const sizes = add(pop, "div", "pop-section");
  const sizeHead = add(sizes, "div", "section-head");
  add(sizeHead, "span", "pop-label", "大小缩放");
  const sizeMeta = add(sizeHead, "span", "size-meta");
  const presets = add(sizes, "div", "size-presets");
  const chips = ([25, 40, 60, 100, "natural"] as const).map(value => {
    const el = button(presets, "size-chip", value === "natural" ? "原图" : value + "%");
    el.setAttribute("data-size-preset", String(value));
    return { el, value };
  });
  const foot = add(pop, "div", "pop-foot");
  const edit = onRequestEditImage && button(foot, "foot-btn", "标注编辑");
  edit?.setAttribute("data-action", "edit");
  const reset = button(foot, "foot-btn", "恢复默认");
  reset.setAttribute("data-action", "reset");
  return { root, box, handles, badge, trigger, pop, close, buttons, chips, sizeMeta, edit, reset };
}

interface Selection {
  img: HTMLImageElement;
  editor: HTMLElement;
  inst: any;
  note: any;
  view: any;
  pos: number;
  node: any;
}

function editorWidth(win: Window, editor: HTMLElement) {
  const style = win.getComputedStyle?.(editor);
  const width = editor.clientWidth || editor.getBoundingClientRect().width;
  const inner = width - (parseFloat(style?.paddingLeft) || 0) - (parseFloat(style?.paddingRight) || 0);
  return inner > 0 ? inner : 600;
}

function imageSize({ img, node }: Selection) {
  const rect = img.getBoundingClientRect();
  const width = rect.width || node.attrs.width || img.naturalWidth || 36;
  const height = rect.height || node.attrs.height || img.naturalHeight || width;
  const aspect = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : height / width;
  return { width, height, aspect };
}

function place(el: HTMLElement, x: number, y: number) {
  el.style.left = x + "px";
  el.style.top = y + "px";
}

function positionOverlay(ui: ReturnType<typeof createOverlay>, win: Window, rect: DOMRect,
    minTop: number, maxBottom: number) {
  const { left, top, width, height, right, bottom } = rect;
  const { box, trigger, pop, badge } = ui;
  place(box, left, top);
  box.style.width = width + "px";
  box.style.height = height + "px";
  for (const { dir, el } of ui.handles) {
    place(el, dir.includes("w") ? left : dir.includes("e") ? right : left + width / 2,
      dir.includes("n") ? top : dir.includes("s") ? bottom : top + height / 2);
  }
  const clampX = (x: number, w: number) => Math.max(8, Math.min(x, win.innerWidth - w - 8));
  const safeTop = Math.max(8, minTop + 4);
  const clampY = (y: number, h: number) => Math.max(safeTop, Math.min(y, maxBottom - h - 8));
  const x = right + 46 <= win.innerWidth ? right + 10 : right - 36;
  place(trigger, clampX(x, 28), clampY(top + 8, 28));
  if (!badge.hidden) place(badge, clampX(right + 10, badge.offsetWidth), clampY(bottom + 10, badge.offsetHeight));
  if (pop.hidden) return;
  pop.style.maxHeight = `calc(100vh - ${safeTop + 8}px)`;
  const { width: w, height: h } = pop.getBoundingClientRect();
  const beside = win.innerWidth - right >= w + 54 ? right + 46 : left >= w + 20 ? left - w - 12 : null;
  const y = beside !== null ? top : bottom + h + 20 <= maxBottom ? bottom + 12 :
    top >= safeTop + h + 12 ? top - h - 12 : top + 44;
  place(pop, clampX(beside ?? right - w, w), clampY(y, h));
}

interface Drag {
  inner: HTMLElement;
  wrapper: HTMLElement;
  originalWidth: string;
  hadWidth: boolean;
  start: Omit<ResizeInput, "dx" | "dy">;
  x: number;
  y: number;
  preview?: Size;
  appliedWidth?: string;
}

export function attachImageLayoutController(opts: Options): { dismiss: () => void; syncLayouts: () => void } {
  const { iframeDoc: doc, iframeWin: win, scope } = opts;
  const editor = doc.querySelector?.<HTMLElement>(".ProseMirror");
  if (!editor || !doc.body || !doc.createElementNS) return { dismiss() {}, syncLayouts() {} };
  const ui = createOverlay(opts);
  const { root, trigger, pop, badge } = ui;
  let selected: Selection | undefined;
  let justHandledMouseDownImg: HTMLImageElement | undefined;
  let drag: Drag | undefined;
  let frame: number | undefined;
  let disposed = false;
  let resize: ResizeObserver | undefined;
  let needsSync = false;
  let pressingOverlay = false;

  function current(): Selection | undefined {
    if (!selected || disposed) return;
    const { img, inst, note, view, pos, node } = selected;
    if (img.isConnected === false || opts.isReadOnly() || inst !== opts.getInstance() || inst._destroyed ||
        note?.id !== opts.getNote()?.id || getEditorView(inst) !== view || view.editable === false) return;
    try {
      if (view.state.doc.nodeAt(pos) === node) return selected;
    } catch { /* The document may now be shorter than pos. */ }
  }

  function endPreview() {
    if (!drag) return;
    const { inner, wrapper, originalWidth, hadWidth, appliedWidth } = drag;
    if (inner.style.width === appliedWidth) setWidth(inner, originalWidth);
    if (!hadWidth) wrapper.removeAttribute("data-zsn-has-width");
    badge.hidden = true;
    drag = undefined;
  }

  function togglePopover(open: boolean) {
    pop.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  }

  function dismiss() {
    justHandledMouseDownImg = undefined;
    pressingOverlay = false;
    if (!selected) return;
    endPreview();
    resize?.unobserve(selected.img);
    selected = undefined;
    togglePopover(false);
    root.hidden = true;
  }

  function refreshControls(s: Selection, rect: DOMRect) {
    const { attrs } = s.node;
    const width = drag?.preview?.width ?? Math.round(positive(attrs.width) ? attrs.width : rect.width);
    const contentWidth = editorWidth(win, s.editor);
    const meta = `${width} px · ${Math.round(100 * width / contentWidth)}%`;
    if (ui.sizeMeta.textContent !== meta) ui.sizeMeta.textContent = meta;
    if (pop.hidden) return;
    const { layout } = parseImageLayoutFromTitle(attrs.title);
    for (const { el, mode } of ui.buttons) el.setAttribute("aria-pressed", String(mode === layout));
    for (const { el, value } of ui.chips) {
      const size = value === "natural" ? s.img.naturalWidth : Math.round(contentWidth * value / 100);
      el.setAttribute("aria-pressed", String(width === size));
      el.disabled = value === "natural" && !(s.img.naturalWidth && s.img.naturalHeight);
    }
  }

  function paint() {
    if (!selected) return;
    const s = current();
    if (!s) return dismiss();
    if (drag?.preview) {
      const { width, height } = drag.preview;
      drag.wrapper.setAttribute("data-zsn-has-width", "true");
      drag.appliedWidth = width + "px";
      setWidth(drag.inner, drag.appliedWidth);
      badge.textContent = width + " × " + height + " px";
      badge.hidden = false;
    }
    const rect = s.img.getBoundingClientRect();
    const toolbar = doc.querySelector(".toolbar, .editor-toolbar");
    const minTop = Math.max(0, toolbar?.getBoundingClientRect?.().bottom ?? 0);
    const maxBottom = win.innerHeight || doc.documentElement?.clientHeight || 0;
    root.hidden = rect.width <= 0 || rect.height <= 0 || rect.bottom <= minTop + 2 ||
      (maxBottom > 0 && rect.top >= maxBottom - 2) || rect.right < 0 || rect.left > win.innerWidth;
    if (root.hidden) return;
    // Clip fixed descendants, including handles, without moving the image's resize anchors.
    root.style.clipPath = minTop > 0 ? `inset(${minTop}px 0 0)` : "";
    refreshControls(s, rect);
    positionOverlay(ui, win, rect, minTop, maxBottom);
  }

  function syncLayouts() {
    if (disposed) return;
    if (selected && !current()) dismiss();
    if (!drag) {
      syncImageLayoutsInDom(doc, getEditorView(opts.getInstance()));
      needsSync = false;
    }
    paint();
  }

  function schedule() {
    if (disposed || frame !== undefined || (!selected && !needsSync)) return;
    const update = () => {
      frame = undefined;
      if (needsSync) syncLayouts();
      else paint();
    };
    if (typeof win.requestAnimationFrame !== "function") return update();
    frame = win.requestAnimationFrame(update);
  }
  function scheduleSync() {
    needsSync = true;
    schedule();
  }

  function commit(changes: { title?: string | null; width?: number | null; height?: number | null }) {
    const s = current();
    if (!s) return dismiss();
    const { node, view, pos } = s;
    if (Object.entries(changes).some(([name, value]) => (node.attrs[name] ?? null) !== value)) {
      const attrs = { ...node.attrs, ...changes };
      const cu = (globalThis as any).Components?.utils;
      const cloned = cu?.cloneInto ? cu.cloneInto(attrs, (win as any).wrappedJSObject) : attrs;
      const tr = view.state.tr.setNodeMarkup(pos, undefined, cloned, node.marks);
      view.dispatch(tr);
      const next = view.state.doc.nodeAt(pos);
      if (next?.type.name !== "image" || selected !== s) return dismiss();
      s.node = next;
    }
    syncLayouts();
    // Layout changes can move the NodeView after the transaction's synchronous update.
    schedule();
  }

  function setLayout(mode: ImageLayoutMode) {
    const s = current();
    if (!s) return dismiss();
    const { attrs } = s.node;
    const title = formatTitleWithImageLayout(attrs.title, mode);
    const width = editorWidth(win, s.editor);
    const size = imageSize(s);
    if (mode.startsWith("wrap-") && (!positive(attrs.width) || attrs.width > width * .72 || size.width > width * .72)) {
      commit({ title, ...dimensions(width * .45, size.aspect) });
    } else commit({ title });
  }

  scope.addListener(trigger, "click", () => {
    if (!current()) return dismiss();
    togglePopover(pop.hidden);
    paint();
  });
  scope.addListener(ui.close, "click", () => togglePopover(false));
  for (const { el, mode } of ui.buttons) scope.addListener(el, "click", () => setLayout(mode));
  for (const { el, value } of ui.chips) scope.addListener(el, "click", () => {
    const s = current();
    if (!s) return dismiss();
    if (value === "natural") {
      const { naturalWidth: width, naturalHeight: height } = s.img;
      if (width && height) commit({ width, height });
    } else commit(dimensions(editorWidth(win, s.editor) * value / 100, imageSize(s).aspect));
  });
  scope.addListener(ui.reset, "click", () => {
    const s = current();
    if (!s) return dismiss();
    commit({ title: formatTitleWithImageLayout(s.node.attrs.title, "block-center"), width: null, height: null });
  });
  if (ui.edit) scope.addListener(ui.edit, "click", () => {
    const s = current();
    dismiss();
    if (s) opts.onRequestEditImage?.(s.img);
  });

  for (const { el, dir } of ui.handles) scope.addListener(el, "mousedown", event => {
    const e = event as MouseEvent;
    if (e.button !== 0) return;
    const s = current();
    if (!s) return dismiss();
    e.preventDefault();
    e.stopPropagation();
    const inner = s.img.closest<HTMLElement>(".resized-wrapper");
    const wrapper = s.img.closest<HTMLElement>(wrapperSelector);
    if (!inner || !wrapper) return;
    const { width, height } = imageSize(s);
    drag = {
      inner, wrapper, originalWidth: inner.style.width, hadWidth: wrapper.hasAttribute("data-zsn-has-width"),
      x: e.clientX, y: e.clientY,
      start: { dir, startWidth: width, startHeight: height, editorWidth: editorWidth(win, s.editor),
        naturalWidth: s.img.naturalWidth, naturalHeight: s.img.naturalHeight },
    };
  });
  function updateDrag(e: MouseEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (dx || dy || drag.preview) drag.preview = computeResizedDimensions({ ...drag.start, dx, dy });
  }
  scope.addListener(win, "mousemove", event => {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    updateDrag(event as MouseEvent);
    schedule();
  }, true);
  scope.addListener(win, "mouseup", event => {
    pressingOverlay = false;
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    updateDrag(event as MouseEvent);
    const size = drag.preview;
    endPreview();
    if (size) commit(size);
    else paint();
  }, true);

  function imageHit(e: MouseEvent) {
    if (opts.isReadOnly()) return null;
    const hit = resolveClickedImage(doc, e);
    if (!hit) return null;
    const view = getEditorView(opts.getInstance());
    if (!view || view.editable === false) return null;
    const mode = hit.wrapper?.getAttribute("data-zsn-layout");
    if (!hit.direct || mode === "wrap-left" || mode === "wrap-right") {
      e.preventDefault();
      e.stopPropagation();
    }
    return hit.img;
  }

  const selectImage = (img: HTMLImageElement) => {
    if (selected?.img === img && current()) return paint();
    dismiss();
    const inst = opts.getInstance(), note = opts.getNote(), view = getEditorView(inst);
    if (!view || view.editable === false) return;
    const match = locateImageNode(view, img, img.getAttribute("data-attachment-key"));
    if (!match) return;
    selected = { ...match, img, editor, inst, note, view };
    resize?.observe(img);
    paint();
  };

  scope.addListener(win, "mousedown", event => {
    const e = event as MouseEvent;
    justHandledMouseDownImg = undefined;
    pressingOverlay = root.contains(e.target as Node);
    if (pressingOverlay) {
      e.preventDefault();
      // Let the handle's own mousedown listener consume the press and start resizing.
      if (e.button === 0 && ui.handles.some(({ el }) => el === e.target)) return;
      e.stopPropagation();
      return;
    }
    if (e.button !== 0) return;
    const img = imageHit(e);
    if (!img || e.detail >= 2) return dismiss();
    selectImage(img);
    justHandledMouseDownImg = selected?.img;
  }, true);
  scope.addListener(win, "click", event => {
    const e = event as MouseEvent;
    const target = e.target as Element;
    const pressed = justHandledMouseDownImg;
    justHandledMouseDownImg = undefined;
    if (root.contains(target)) return;
    const img = e.detail > 1 ? null : imageHit(e);
    if (img) {
      if (img !== pressed || !current()) selectImage(img);
      return;
    }
    dismiss();
    if (target.closest?.(".toolbar, .editor-toolbar")) scheduleSync();
  }, true);
  scope.addListener(win, "dblclick", event => {
    if (!root.contains(event.target as Node)) dismiss();
  }, true);
  scope.addListener(win, "keydown", event => {
    const e = event as KeyboardEvent;
    if (selected && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
      return;
    }
    if (e.target !== win && root.contains(e.target as Node)) return;
    if (e.key !== "Shift" && e.key !== "Control" && e.key !== "Meta" && e.key !== "Alt") dismiss();
    // A title-only undo/redo may leave the native NodeView entirely unchanged.
    if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) scheduleSync();
  }, true);
  scope.addListener(win, "scroll", schedule, true);
  scope.addListener(win, "resize", schedule);
  scope.addListener(editor, "load", event => {
    if ((event.target as Element)?.localName === "img") scheduleSync();
  }, true);
  scope.addListener(win, "beforeinput", event => {
    if (/^history(Undo|Redo)$/.test((event as InputEvent).inputType)) scheduleSync();
  }, true);
  scope.addListener(win, "blur", () => {
    if (drag || pressingOverlay || doc.hasFocus?.() !== false || root.contains(doc.activeElement)) return;
    dismiss();
  });

  const env = globalThis as any;
  const host = env.Zotero?.getMainWindow?.();
  // Chrome constructors can receive privileged callbacks across Gecko compartments.
  const Mutation = host?.MutationObserver || env.MutationObserver || (win as any).MutationObserver;
  const Resize = host?.ResizeObserver || env.ResizeObserver || (win as any).ResizeObserver;
  let observing = false;
  try {
    if (Mutation) {
      const observer: MutationObserver = new Mutation(scheduleSync);
      scope.addObserver(observer);
      observer.observe(editor, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "src"] });
      observing = true;
    }
  } catch { /* Gecko may deny cross-compartment observation. */ }
  if (!observing) scope.addListener(win, "input", scheduleSync, true);
  try {
    if (Resize) {
      const observer: ResizeObserver = new Resize(schedule);
      scope.addObserver(observer);
      observer.observe(editor);
      resize = observer;
    }
  } catch { /* Scroll and window resize listeners still reposition the overlay. */ }
  scope.add(() => {
    disposed = true;
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    dismiss();
    for (const wrapper of editor.querySelectorAll("[data-zsn-layout]")) {
      wrapper.removeAttribute("data-zsn-layout");
      wrapper.removeAttribute("data-zsn-has-width");
      restoreExternalWidth(wrapper);
    }
  });
  syncLayouts();
  return { dismiss, syncLayouts };
}
