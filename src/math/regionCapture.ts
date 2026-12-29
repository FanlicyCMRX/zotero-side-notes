import { CleanupManager } from "../lifecycle/cleanupManager";
import { createHtml } from "../utils";

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;

export function normalizeSelectionRect(
  x1: number, y1: number, x2: number, y2: number, bounds: { width: number; height: number }
): Rect {
  const left = Math.max(0, Math.min(x1, x2, bounds.width));
  const top = Math.max(0, Math.min(y1, y2, bounds.height));
  const right = Math.max(0, Math.min(Math.max(x1, x2), bounds.width));
  const bottom = Math.max(0, Math.min(Math.max(y1, y2), bounds.height));
  return { left, top, width: right - left, height: bottom - top };
}

function intersect(a: Rect, b: Rect): Rect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

// drawImage source coordinates are native pixels. Destination coordinates are
// CSS pixels relative to the selection, scaled once for the complete composite.
export function computeCanvasIntersection(selRect: Rect, canvasRect: Rect, canvasWidth: number, canvasHeight: number) {
  const clip = intersect(selRect, canvasRect);
  if (!clip || canvasWidth <= 0 || canvasHeight <= 0) return null;
  const x = canvasWidth / canvasRect.width;
  const y = canvasHeight / canvasRect.height;
  return {
    sx: (clip.left - canvasRect.left) * x, sy: (clip.top - canvasRect.top) * y,
    sw: clip.width * x, sh: clip.height * y,
    dx: clip.left - selRect.left, dy: clip.top - selRect.top,
    dw: clip.width, dh: clip.height,
  };
}

async function selectRegion(win: Window, signal?: AbortSignal): Promise<Rect | null> {
  const doc = win.document;
  const cleanup = new CleanupManager();
  const overlay = createHtml(doc, "div", "zsn-snip-overlay");
  const bands = ["top", "bottom", "left", "right"].map(name => {
    const band = createHtml(doc, "div", "zsn-snip-dim");
    band.setAttribute("data-band", name);
    return band;
  });
  const rect = createHtml(doc, "div", "zsn-snip-rect");
  const size = createHtml(doc, "div", "zsn-snip-size");
  const hint = createHtml(doc, "div", "zsn-snip-hint");
  hint.textContent = "框选公式区域松手自动识别 · 右键或 Esc 取消";
  rect.hidden = size.hidden = true;
  overlay.append(...bands, rect, size, hint);
  const bounds = { width: win.innerWidth, height: win.innerHeight };
  function place(el: HTMLElement, x: number, y: number, w: number, h: number) {
    Object.assign(el.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
  }
  place(bands[0], 0, 0, bounds.width, bounds.height);
  let frame: number | undefined;
  let start: MouseEvent | undefined;
  let selection: Rect;
  function update() {
    frame = undefined;
    const { left, top, width, height } = selection;
    const bottom = top + height, right = left + width;
    place(bands[0], 0, 0, bounds.width, top);
    place(bands[1], 0, bottom, bounds.width, bounds.height - bottom);
    place(bands[2], 0, top, left, height);
    place(bands[3], right, top, bounds.width - right, height);
    place(rect, left, top, width, height);
    rect.hidden = size.hidden = false;
    hint.hidden = true;
    size.style.left = Math.max(0, Math.min(left, bounds.width - 110)) + "px";
    size.style.top = (top > 28 ? top - 26 : top + 4) + "px";
    size.textContent = Math.round(width) + " × " + Math.round(height);
  }
  function drag(e: MouseEvent) {
    if (!start) return;
    selection = normalizeSelectionRect(start.clientX, start.clientY, e.clientX, e.clientY, bounds);
    if (frame === undefined) frame = win.requestAnimationFrame(update);
  }
  try {
    (doc.body || doc.documentElement).appendChild(overlay);
    cleanup.addDom(overlay);
    return await new Promise<Rect | null>(resolve => {
      const cancel = () => resolve(null);
      const suppress = (e: Event) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      cleanup.addListener(win, "mousedown", event => {
        const e = event as MouseEvent;
        suppress(e);
        if (e.button === 2) return cancel();
        if (e.button !== 0) return;
        start = e;
        drag(e);
      }, true);
      cleanup.addListener(win, "mousemove", event => drag(event as MouseEvent), true);
      cleanup.addListener(win, "mouseup", event => {
        const e = event as MouseEvent;
        suppress(e);
        if (e.button === 2) return cancel();
        if (!start || e.button !== 0) return;
        drag(e);
        resolve(selection.width < 8 || selection.height < 8 ? null : selection);
      }, true);
      cleanup.addListener(win, "contextmenu", e => { suppress(e); cancel(); }, true);
      cleanup.addListener(win, "keydown", e => {
        if ((e as KeyboardEvent).key === "Escape") { suppress(e); cancel(); }
      }, true);
      cleanup.addListener(win, "blur", cancel);
      if (signal) cleanup.addListener(signal, "abort", cancel);
    });
  } finally {
    cleanup.runAll();
    if (frame !== undefined) win.cancelAnimationFrame(frame);
  }
}

function readerLayers(doc: Document, selection: Rect) {
  type Crop = NonNullable<ReturnType<typeof computeCanvasIntersection>>;
  const layers: { canvas: HTMLCanvasElement; crop: Crop }[] = [];
  function visit(doc: Document, clip: Rect, x: number, y: number, scaleX: number, scaleY: number) {
    if (doc.hidden) return;
    const screenRect = (el: HTMLElement): Rect => {
      const r = el.getBoundingClientRect();
      return { left: x + r.left * scaleX, top: y + r.top * scaleY,
        width: r.width * scaleX, height: r.height * scaleY };
    };
    function visible(el: HTMLElement) {
      const style = doc.defaultView?.getComputedStyle(el);
      return !el.hidden && style?.visibility !== "hidden" && style?.opacity !== "0";
    }
    for (const canvas of doc.querySelectorAll<HTMLCanvasElement>(".pdfViewer canvas, .canvasWrapper canvas, .page[data-page-number] canvas")) {
      const crop = computeCanvasIntersection(clip, screenRect(canvas), canvas.width, canvas.height);
      if (!crop || !visible(canvas)) continue;
      crop.dx += clip.left - selection.left;
      crop.dy += clip.top - selection.top;
      layers.push({ canvas, crop });
    }
    for (const frame of doc.querySelectorAll<HTMLIFrameElement>("browser, iframe")) {
      try {
        const r = screenRect(frame);
        if (!intersect(clip, r) || !visible(frame)) continue;
        const child = frame.contentDocument ?? frame.contentWindow?.document;
        if (!child) continue;
        const sx = frame.offsetWidth ? r.width / frame.offsetWidth : scaleX;
        const sy = frame.offsetHeight ? r.height / frame.offsetHeight : scaleY;
        const viewport = {
          left: r.left + (frame.clientLeft || 0) * sx, top: r.top + (frame.clientTop || 0) * sy,
          width: frame.clientWidth ? frame.clientWidth * sx : r.width,
          height: frame.clientHeight ? frame.clientHeight * sy : r.height,
        };
        const overlap = intersect(clip, viewport);
        if (overlap) visit(child, overlap, viewport.left, viewport.top, sx, sy);
      } catch { /* Cross-origin or detached browser. */ }
    }
  }
  visit(doc, selection, 0, 0, 1, 1);
  return layers;
}

function capturePixels(win: any, rect: Rect) {
  const layers = readerLayers(win.document, rect);
  function render(pdf: boolean) {
    const scale = pdf
      ? Math.max(...layers.map(({ crop }) => Math.max(crop.sw / crop.dw, crop.sh / crop.dh)))
      : win.devicePixelRatio || 1;
    const canvas = createHtml(win.document, "canvas");
    canvas.width = Math.ceil(rect.width * scale);
    canvas.height = Math.ceil(rect.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法创建截图画布");
    ctx.scale(canvas.width / rect.width, canvas.height / rect.height);
    if (pdf) {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, rect.width, rect.height);
      for (const { canvas: layer, crop } of layers) {
        const { sx, sy, sw, sh, dx, dy, dw, dh } = crop;
        ctx.drawImage(layer, sx, sy, sw, sh, dx, dy, dw, dh);
      }
    } else {
      if (typeof (ctx as any).drawWindow !== "function") throw Error("当前窗口不支持截图，请粘贴公式图片");
      (ctx as any).drawWindow(win, rect.left + win.scrollX, rect.top + win.scrollY,
        rect.width, rect.height, "rgb(255,255,255)");
    }
    const encoded = canvas.toDataURL("image/png").split(",")[1];
    if (!encoded) throw Error("截图编码失败，请缩小选区");
    const binary: string = win.atob(encoded);
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    return { bytes, mime: "image/png", width: canvas.width, height: canvas.height };
  }
  if (layers.length) {
    try { return render(true); } catch { /* A protected canvas may block extraction. */ }
  }
  return render(false);
}

export async function captureWindowRegion(
  win: any, opts: { hideElements?: HTMLElement[]; signal?: AbortSignal } = {}
) {
  if (opts.signal?.aborted) return null;
  const cleanup = new CleanupManager();
  try {
    for (const { style } of opts.hideElements ?? []) {
      for (const [name, value] of [["visibility", "hidden"], ["pointer-events", "none"]]) {
        const previous = style.getPropertyValue(name);
        const priority = style.getPropertyPriority(name);
        cleanup.add(() => style.setProperty(name, previous, priority));
        style.setProperty(name, value, "important");
      }
    }
    const rect = await selectRegion(win, opts.signal);
    if (!rect || opts.signal?.aborted) return null;
    // selectRegion has already detached the dimming overlay. Keep only the palette hidden.
    return capturePixels(win, rect);
  } finally {
    cleanup.runAll();
  }
}
