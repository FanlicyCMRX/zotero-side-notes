import type { ImageObjectStyle, ImageScene, ImageSceneObject, ImageShapeKind, ImageShapeObject, ImageTextObject } from "../types";
import { rasterizeFormula, type RenderedFormula } from "./formula";
import { writePngScene } from "./pngScene";

export const TEXT_FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
export const TEXT_LINE_HEIGHT = 1.35;
export const TEXT_PAD_X = 6;
export const TEXT_PAD_Y = 4;

type Point = { x: number; y: number };
type Box = Point & { w: number; h: number };
type Context = CanvasRenderingContext2D;
export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotate" | "p0" | "p1";
export interface SceneViewTransform { scale: number; tx: number; ty: number }
export interface AlignmentGuide { axis: "x" | "y"; pos: number; from: number; to: number }

export function createEmptyScene(width: number, height: number, originalMime: string): ImageScene {
  return { version: 1, width, height, originalMime, objects: [] };
}
export function cloneObject<T extends ImageSceneObject>(obj: T): T {
  const copy = { ...obj, style: { ...obj.style } };
  if (copy.kind === "shape" && copy.points) copy.points = copy.points.map(p => ({ x: p.x, y: p.y }));
  return copy;
}
export function cloneScene(scene: ImageScene): ImageScene {
  return { ...scene, objects: scene.objects.map(cloneObject) };
}
let sequence = 0;
export function createObjectId(): string { return "obj-" + Date.now().toString(36) + "-" + ++sequence; }
export function isPointShape(shape: ImageShapeKind): boolean {
  return shape === "line" || shape === "arrow" || shape === "double-arrow" || shape === "elbow-arrow";
}

function distance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function simplifyPoints(points: Point[], tolerance = 1): Point[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = tolerance, split = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distance(points[i], points[a], points[b]);
      if (d > best) { best = d; split = i; }
    }
    if (split > 0) {
      keep[split] = 1;
      stack.push([a, split], [split, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

export function getObjectBounds(obj: ImageSceneObject): Box {
  const { x, y, w, h } = obj;
  if (obj.kind !== "shape" || !obj.points?.length) return { x, y, w, h };
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const p of obj.points) {
    l = Math.min(l, p.x); t = Math.min(t, p.y);
    r = Math.max(r, p.x); b = Math.max(b, p.y);
  }
  return { x: l, y: t, w: r - l, h: b - t };
}

function pathPoints(obj: ImageShapeObject) {
  const points = obj.points ?? [{ x: obj.x, y: obj.y }, { x: obj.x + obj.w, y: obj.y + obj.h }];
  if (obj.shape !== "elbow-arrow" || points.length !== 2) return points;
  const [a, b] = points, x = (a.x + b.x) / 2;
  return [a, { x, y: a.y }, { x, y: b.y }, b];
}

const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
function rotate(p: Point, c: Point, angle: number) {
  const x = p.x - c.x, y = p.y - c.y;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos };
}

export function hitTestObject(scene: ImageScene, pt: Point, tolerancePx: number, scale: number): ImageSceneObject | null {
  for (let i = scene.objects.length - 1; i >= 0; i--) {
    const obj = scene.objects[i], b = getObjectBounds(obj);
    const p = obj.rotation ? rotate(pt, center(b), -obj.rotation) : pt;
    const margin = tolerancePx / scale + obj.style.strokeWidth / 2;
    if (obj.kind === "shape" && (isPointShape(obj.shape) || obj.shape === "freehand")) {
      const points = pathPoints(obj);
      if (points.some((q, j) => j && distance(p, points[j - 1], q) <= margin)) return obj;
    } else if (obj.kind !== "shape") {
      const radius = 12 / scale;
      if (Math.abs(p.x - b.x - b.w / 2) <= Math.max(radius, b.w / 2 + margin) &&
          Math.abs(p.y - b.y - b.h / 2) <= Math.max(radius, b.h / 2 + margin)) return obj;
    } else if (p.x >= b.x - margin && p.y >= b.y - margin &&
               p.x <= b.x + b.w + margin && p.y <= b.y + b.h + margin) return obj;
  }
  return null;
}

function handles(obj: ImageSceneObject, view: SceneViewTransform) {
  const b = getObjectBounds(obj), c = center(b);
  const result = new Map<ResizeHandle, Point>();
  function add(name: ResizeHandle, p: Point) {
    const q = rotate(p, c, obj.rotation);
    result.set(name, { x: q.x * view.scale + view.tx, y: q.y * view.scale + view.ty });
  }
  if (obj.kind === "shape" && isPointShape(obj.shape)) {
    const points = pathPoints(obj);
    if (points.length) { add("p0", points[0]); add("p1", points[points.length - 1]); }
  } else {
    for (const h of ["nw","ne","se","sw","n","e","s","w"] as const) {
      add(h, { x: h.includes("w") ? b.x : h.includes("e") ? b.x + b.w : c.x,
        y: h.includes("n") ? b.y : h.includes("s") ? b.y + b.h : c.y });
    }
    add("rotate", { x: c.x, y: b.y - 24 / view.scale });
  }
  return result;
}

export function hitTestHandle(obj: ImageSceneObject, screenPt: Point, view: SceneViewTransform, hitRadiusPx = 10): ResizeHandle | null {
  let best: ResizeHandle | null = null;
  for (const [name, p] of handles(obj, view)) {
    const d = Math.hypot(p.x - screenPt.x, p.y - screenPt.y);
    if (d <= hitRadiusPx) { best = name; hitRadiusPx = d; }
  }
  if (best || (obj.kind === "shape" && isPointShape(obj.shape))) return best;
  const b = getObjectBounds(obj), c = center(b);
  const mid = { x: c.x * view.scale + view.tx, y: c.y * view.scale + view.ty };
  const p = rotate(screenPt, mid, -obj.rotation);
  const lx = p.x - mid.x, ly = p.y - mid.y;
  const hw = b.w * view.scale / 2, hh = b.h * view.scale / 2;
  const band = Math.max(6, hitRadiusPx * 0.7);
  if (Math.abs(lx) <= hw + band) {
    if (Math.abs(ly + hh) <= band) return "n";
    if (Math.abs(ly - hh) <= band) return "s";
  }
  if (Math.abs(ly) <= hh + band) {
    if (Math.abs(lx + hw) <= band) return "w";
    if (Math.abs(lx - hw) <= band) return "e";
  }
  return null;
}

export function getHandleCursor(handle: ResizeHandle | null, rotation = 0): string {
  if (!handle) return "default";
  if (handle === "rotate") return "grab";
  if (handle === "p0" || handle === "p1") return "crosshair";
  const angle = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 }[handle];
  const degrees = ((angle + rotation * 180 / Math.PI) % 180 + 180) % 180;
  return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.round(degrees / 45) % 4];
}

export function constrainAxisMove(dx: number, dy: number): { dx: number; dy: number; axis: "x" | "y" } {
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0, axis: "x" } : { dx: 0, dy, axis: "y" };
}

export function snapLineEndpointAngle(start: Point, end: Point, stepRad = Math.PI / 12): Point {
  const dx = end.x - start.x, dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { ...end };
  const angle = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
  return { x: start.x + Math.cos(angle) * len, y: start.y + Math.sin(angle) * len };
}

export function moveObject(obj: ImageSceneObject, dx: number, dy: number): void {
  obj.x += dx; obj.y += dy;
  if (obj.kind === "shape") for (const p of obj.points ?? []) { p.x += dx; p.y += dy; }
}

export function resizeObjectByHandle(startObj: ImageSceneObject, handle: ResizeHandle, scenePt: Point, keepAspect: boolean): ImageSceneObject {
  const obj = cloneObject(startObj);
  const b = getObjectBounds(obj), c = center(b);
  if (handle === "rotate") {
    const angle = Math.atan2(scenePt.y - c.y, scenePt.x - c.x) + Math.PI / 2;
    obj.rotation = keepAspect ? Math.round(angle * 12 / Math.PI) * Math.PI / 12 : angle;
    return obj;
  }
  if (handle === "p0" || handle === "p1") {
    if (obj.kind === "shape") {
      obj.points = (obj.points ?? pathPoints(obj)).map(p => rotate(p, c, obj.rotation));
      obj.rotation = 0;
      obj.points[handle === "p0" ? 0 : obj.points.length - 1] = { ...scenePt };
      Object.assign(obj, getObjectBounds(obj));
    }
    return obj;
  }
  const p = rotate(scenePt, c, -obj.rotation);
  const sx = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  const sy = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  let w = sx ? Math.max(1, b.w / 2 + sx * (p.x - c.x)) : b.w;
  let h = sy ? Math.max(1, b.h / 2 + sy * (p.y - c.y)) : b.h;
  if (keepAspect && b.w && b.h) {
    const factor = Math.max(sx ? w / b.w : 0, sy ? h / b.h : 0);
    w = b.w * factor; h = b.h * factor;
  }
  // Keep the opposite edge fixed even when the local axes are rotated.
  const mid = rotate({ x: c.x + sx * (w - b.w) / 2, y: c.y + sy * (h - b.h) / 2 }, c, obj.rotation);
  Object.assign(obj, { x: mid.x - w / 2, y: mid.y - h / 2, w, h });
  if (obj.kind === "shape") for (const q of obj.points ?? []) {
    q.x = obj.x + (q.x - b.x) * w / (b.w || 1);
    q.y = obj.y + (q.y - b.y) * h / (b.h || 1);
  }
  return obj;
}

function anchors(b: Box) {
  return { x: [b.x, b.x + b.w / 2, b.x + b.w], y: [b.y, b.y + b.h / 2, b.y + b.h] };
}

function snapTargets(scene: ImageScene, id: string, scale: number, thresholdPx: number) {
  const tol = thresholdPx / Math.max(0.1, scale);
  const targets: AlignmentGuide[] = [];
  for (const other of scene.objects) {
    if (other.id === id) continue;
    const b = getObjectBounds(other), values = anchors(b);
    for (const pos of values.x) targets.push({ axis: "x", pos, from: b.y, to: b.y + b.h });
    for (const pos of values.y) targets.push({ axis: "y", pos, from: b.x, to: b.x + b.w });
  }
  targets.push({ axis: "x", pos: scene.width / 2, from: 0, to: scene.height },
    { axis: "y", pos: scene.height / 2, from: 0, to: scene.width });

  function offset(axis: "x" | "y", values: number[]) {
    let best = Infinity;
    for (const target of targets) {
      if (target.axis !== axis) continue;
      for (const value of values) {
        const delta = target.pos - value;
        if (Math.abs(delta) <= tol && Math.abs(delta) < Math.abs(best)) best = delta;
      }
    }
    return best === Infinity ? 0 : best;
  }

  // Use final geometry so perpendicular snaps and minimum sizes affect the spans.
  function guides(b: Box, values: ReturnType<typeof anchors>) {
    const merged = new Map<string, AlignmentGuide>();
    for (const { axis, pos, from, to } of targets) {
      if (!values[axis].some(v => Math.abs(pos - v) < 1e-7)) continue;
      const key = axis + Math.round(pos * 10);
      const guide = merged.get(key) ?? { axis, pos, from, to };
      guide.from = Math.min(guide.from, from, axis === "x" ? b.y : b.x);
      guide.to = Math.max(guide.to, to, axis === "x" ? b.y + b.h : b.x + b.w);
      merged.set(key, guide);
    }
    return [...merged.values()];
  }
  return { offset, guides };
}

export function computeMoveSnap(scene: ImageScene, movingObj: ImageSceneObject, scale: number, thresholdPx = 6,
    opts?: { lockAxis?: "x" | "y" }): { dx: number; dy: number; guides: AlignmentGuide[] } {
  const snap = snapTargets(scene, movingObj.id, scale, thresholdPx);
  const b = getObjectBounds(movingObj), values = anchors(b);
  const dx = opts?.lockAxis === "y" ? 0 : snap.offset("x", values.x);
  const dy = opts?.lockAxis === "x" ? 0 : snap.offset("y", values.y);
  b.x += dx;
  b.y += dy;
  return { dx, dy, guides: snap.guides(b, anchors(b)) };
}

export function computeResizeSnap(scene: ImageScene, resizedObj: ImageSceneObject, handle: ResizeHandle,
    scale: number, thresholdPx = 6): { obj: ImageSceneObject; guides: AlignmentGuide[] } {
  const unchanged = { obj: resizedObj, guides: [] };
  if (handle === "rotate") return unchanged;
  const endpoint = handle === "p0" || handle === "p1";
  const pointShape = resizedObj.kind === "shape" && isPointShape(resizedObj.shape);
  if (endpoint !== pointShape || (!pointShape && Math.abs(resizedObj.rotation) >= 1e-4)) return unchanged;

  const snap = snapTargets(scene, resizedObj.id, scale, thresholdPx);
  const b = getObjectBounds(resizedObj);
  if (pointShape) {
    const points = resizedObj.points ?? pathPoints(resizedObj);
    if (!points.length) return unchanged;
    const p = rotate(points[handle === "p0" ? 0 : points.length - 1], center(b), resizedObj.rotation);
    const x = p.x + snap.offset("x", [p.x]), y = p.y + snap.offset("y", [p.y]);
    const obj = resizeObjectByHandle(resizedObj, handle, { x, y }, false);
    return { obj, guides: snap.guides(getObjectBounds(obj), { x: [x], y: [y] }) };
  }

  const west = handle.includes("w"), north = handle.includes("n");
  const horizontal = west || handle.includes("e"), vertical = north || handle.includes("s");
  const right = b.x + b.w, bottom = b.y + b.h;
  const obj = { ...resizedObj };
  if (horizontal) {
    const dx = snap.offset("x", [west ? b.x : right]);
    obj.w = Math.max(8, b.w + (west ? -dx : dx));
    obj.x = west ? right - obj.w : b.x;
  }
  if (vertical) {
    const dy = snap.offset("y", [north ? b.y : bottom]);
    obj.h = Math.max(8, b.h + (north ? -dy : dy));
    obj.y = north ? bottom - obj.h : b.y;
  }
  if (obj.kind === "shape" && obj.points) {
    obj.points = obj.points.map(p => ({
      x: horizontal ? obj.x + (p.x - b.x) * obj.w / (b.w || 1) : p.x,
      y: vertical ? obj.y + (p.y - b.y) * obj.h / (b.h || 1) : p.y,
    }));
  }
  const bounds = getObjectBounds(obj);
  return { obj, guides: snap.guides(bounds, {
    x: horizontal ? [west ? bounds.x : bounds.x + bounds.w] : [],
    y: vertical ? [north ? bounds.y : bounds.y + bounds.h] : [],
  }) };
}

export function renderAlignmentGuides(ctx: CanvasRenderingContext2D, guides: AlignmentGuide[], view: SceneViewTransform): void {
  ctx.save();
  try {
    ctx.strokeStyle = "#ff3b30";
    ctx.lineWidth = 1;
    ctx.lineCap = "butt";
    const pixel = (value: number, shift: number) => Math.floor(value * view.scale + shift) + 0.5;
    for (const { axis, pos, from, to } of guides) {
      const vertical = axis === "x";
      const p = pixel(pos, vertical ? view.tx : view.ty);
      const start = pixel(from, vertical ? view.ty : view.tx);
      const end = pixel(to, vertical ? view.ty : view.tx);
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(vertical ? p : start, vertical ? start : p);
      ctx.lineTo(vertical ? p : end, vertical ? end : p);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      for (const t of [start, end]) {
        ctx.moveTo(vertical ? p - 1.5 : t, vertical ? t : p - 1.5);
        ctx.lineTo(vertical ? p + 1.5 : t, vertical ? t : p + 1.5);
      }
      ctx.stroke();
    }
  } finally {
    ctx.restore();
  }
}

function drawLine(ctx: Context, obj: ImageShapeObject) {
  const points = pathPoints(obj);
  if (points.length < 2 || !obj.style.strokeWidth) return;
  const first = points[0], last = points[points.length - 1];
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (obj.shape === "freehand") ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    else ctx.lineTo(a.x, a.y);
  }
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  function head(tip: Point, from: Point) {
    const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
    const size = Math.max(9, ctx.lineWidth * 3.5);
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    for (const a of [angle - 0.43, angle + 0.43]) ctx.lineTo(tip.x - size * Math.cos(a), tip.y - size * Math.sin(a));
    ctx.fillStyle = obj.style.stroke;
    ctx.fill();
  }
  if (obj.shape.endsWith("arrow")) {
    let i = points.length - 2;
    while (i > 0 && points[i].x === last.x && points[i].y === last.y) i--;
    head(last, points[i]);
  }
  if (obj.shape === "double-arrow") head(first, points[1]);
}

function drawBox(ctx: Context, obj: ImageSceneObject) {
  const { w, h, style } = obj;
  const shape = obj.kind === "shape" ? obj.shape : "round-rect";
  const radius = Math.min(10, w / 5, h / 5);
  function polygon(...coords: number[]) {
    ctx.moveTo(coords[0], coords[1]);
    for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
    ctx.closePath();
  }
  ctx.beginPath();
  switch (shape) {
    case "ellipse": ctx.ellipse(w/2, h/2, w/2, h/2, 0, 0, 2*Math.PI); break;
    case "triangle": polygon(w/2,0, w,h, 0,h); break;
    case "diamond": polygon(w/2,0, w,h/2, w/2,h, 0,h/2); break;
    case "block-arrow": polygon(0,h*.25, w*.6,h*.25, w*.6,0, w,h/2, w*.6,h, w*.6,h*.75, 0,h*.75); break;
    case "brace-left": case "brace-right":
      ctx.save();
      if (shape === "brace-right") { ctx.translate(w, 0); ctx.scale(-1, 1); }
      ctx.moveTo(w, 0);
      ctx.bezierCurveTo(0,0, w,h*.45, 0,h/2);
      ctx.bezierCurveTo(w,h*.55, 0,h, w,h);
      ctx.restore();
      break;
    case "callout": {
      const base = h * .8;
      ctx.moveTo(radius, 0);
      ctx.arcTo(w, 0, w, base, radius);
      ctx.arcTo(w, base, 0, base, radius);
      ctx.lineTo(w*.43, base);
      ctx.lineTo(w*.14,h);
      ctx.lineTo(w*.21, base);
      ctx.arcTo(0, base, 0, 0, radius);
      ctx.arcTo(0, 0, w, 0, radius);
      ctx.closePath();
      break;
    }
    case "round-rect": ctx.roundRect(0, 0, w, h, radius); break;
    default: ctx.rect(0, 0, w, h);
  }
  if (shape === "highlight") ctx.globalAlpha = Math.min(.5, ctx.globalAlpha);
  if ((style.fill || shape === "highlight") && !shape.startsWith("brace")) {
    ctx.fillStyle = style.fill ?? style.stroke;
    ctx.fill();
  }
  if (style.strokeWidth > 0) ctx.stroke();
}

export function buildCanvasFont(style: ImageObjectStyle, fallbackSize = 22): string {
  return `${style.italic ? "italic " : ""}${style.bold ? "bold " : ""}${style.fontSize ?? fallbackSize}px ${TEXT_FONT_FAMILY}`;
}

const textBreaks = /(\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/u;

export function measureTextBox(
  ctx: CanvasRenderingContext2D | null,
  text: string,
  style: ImageObjectStyle,
  opts?: { maxWidth?: number; minWidth?: number; autoWidth?: boolean },
): { lines: string[]; width: number; height: number } {
  const size = style.fontSize ?? 22, lineHeight = size * TEXT_LINE_HEIGHT;
  const minWidth = opts?.minWidth ?? Math.max(48, size * 2);
  if (ctx) ctx.font = buildCanvasFont(style, 22);
  function measure(s: string) {
    if (ctx && typeof ctx.measureText === "function") return ctx.measureText(s).width;
    let width = 0;
    for (const ch of s) width += ch.charCodeAt(0) > 255 ? size : size * 0.56;
    return width;
  }

  const paragraphs = text.split(/\r?\n/);
  let lines: string[];
  let width: number;
  if (opts?.autoWidth || opts?.maxWidth === undefined) {
    lines = paragraphs;
    let maxLineW = 0;
    for (const line of lines) maxLineW = Math.max(maxLineW, measure(line));
    width = Math.max(minWidth, Math.ceil(maxLineW) + TEXT_PAD_X * 2);
  } else {
    lines = [];
    width = Math.max(minWidth, Math.ceil(opts.maxWidth));
    const innerWidth = Math.max(size, opts.maxWidth - TEXT_PAD_X * 2);
    for (const paragraph of paragraphs) {
      let line = "", space = "";
      // Keep spaces between words, but drop them at a soft line break.
      for (const word of paragraph.split(textBreaks)) {
        if (!word) continue;
        if (!word.trim()) { space = word; continue; }
        const candidate = line + space + word;
        space = "";
        if (measure(candidate) <= innerWidth) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        if (candidate !== word && measure(word) <= innerWidth) {
          line = word;
          continue;
        }
        line = "";
        for (const ch of word) {
          if (line && measure(line + ch) > innerWidth) {
            lines.push(line);
            line = "";
          }
          line += ch;
        }
      }
      lines.push(line);
    }
  }
  const height = Math.ceil(Math.max(1, lines.length) * lineHeight + TEXT_PAD_Y * 2);
  return { lines, width, height };
}

function drawText(ctx: Context, obj: ImageTextObject) {
  const s = obj.style, size = s.fontSize ?? 22;
  const { lines } = measureTextBox(ctx, obj.text, s, { maxWidth: obj.w, autoWidth: false });
  const align = s.textAlign ?? "left";
  const x = align === "center" ? obj.w / 2 : align === "right" ? obj.w - TEXT_PAD_X : TEXT_PAD_X;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  lines.forEach((line, i) => ctx.fillText(line, x, TEXT_PAD_Y + i * (size * TEXT_LINE_HEIGHT)));
}

function cachedFormula(cache: Map<string, RenderedFormula>, latex: string, size: number, color: string) {
  const exact = cache.get(latex + "|" + size + "|" + color);
  if (exact) return exact;
  // LaTeX itself can contain pipes. Match the two trailing fields from the right.
  let previous: RenderedFormula | undefined;
  for (const [key, value] of cache) {
    if (key.startsWith(latex) && key.lastIndexOf("|", key.lastIndexOf("|") - 1) === latex.length) previous = value;
  }
  return previous;
}

export function renderSceneObjects(ctx: Context, objects: ImageSceneObject[], formulaCache: Map<string, RenderedFormula>, editingTextId?: string | null): void {
  for (const obj of objects) {
    if (obj.id === editingTextId) continue;
    const { style: s, w, h } = obj;
    ctx.save();
    if (obj.rotation) {
      const c = center(getObjectBounds(obj));
      ctx.translate(c.x, c.y);
      ctx.rotate(obj.rotation);
      ctx.translate(-c.x, -c.y);
    }
    ctx.globalAlpha = s.opacity;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeWidth;
    const d = Math.max(1, s.strokeWidth);
    ctx.setLineDash(s.dash === "dashed" ? [4*d, 3*d] : s.dash === "dotted" ? [0, 2.5*d] : []);
    if (obj.kind === "shape" && (isPointShape(obj.shape) || obj.shape === "freehand")) {
      drawLine(ctx, obj);
    } else {
      ctx.translate(obj.x, obj.y);
      if (obj.kind === "shape" || s.fill || s.strokeWidth > 0) drawBox(ctx, obj);
      if (obj.kind !== "shape") {
        const size = s.fontSize ?? (obj.kind === "formula" ? 26 : 22), color = s.textColor ?? "#1d1d1f";
        const formula = obj.kind === "formula" && cachedFormula(formulaCache, obj.latex, size, color);
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();
        if (formula) {
          const k = Math.min(w / formula.width, h / formula.height);
          const fw = formula.width * k, fh = formula.height * k;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(formula.canvas, (w-fw)/2, (h-fh)/2, fw, fh);
        } else {
          ctx.fillStyle = color;
          if (obj.kind === "formula") {
            const fontSize = Math.min(size, h * 0.85);
            ctx.font = (s.italic ? "italic " : "") + (s.bold ? "bold " : "") + fontSize + "px sans-serif";
            ctx.textBaseline = "top";
            ctx.fillText(obj.latex, 0, (h - fontSize) / 2, w);
          } else drawText(ctx, obj);
        }
      }
    }
    ctx.restore();
  }
}

export function renderSelectionOverlay(ctx: Context, obj: ImageSceneObject, view: SceneViewTransform): void {
  const positions = handles(obj, view);
  ctx.save();
  ctx.setLineDash([]);
  if (positions.has("rotate")) {
    ctx.beginPath();
    for (const key of ["nw","ne","se","sw"] as const) {
      const p = positions.get(key)!;
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    const n = positions.get("n")!, r = positions.get("rotate")!;
    ctx.moveTo(n.x, n.y); ctx.lineTo(r.x, r.y);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = "#27272a";
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#27272a";
  ctx.lineWidth = 1.5;
  for (const [name, p] of positions) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, name === "rotate" ? 4.5 : 4, 0, Math.PI*2);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

export async function exportSceneToPngBytes(doc: Document, baseImage: CanvasImageSource, scene: ImageScene, originalBytes: Uint8Array): Promise<Uint8Array> {
  const canvas = (doc.createElementNS?.("http://www.w3.org/1999/xhtml", "canvas") ?? doc.createElement("canvas")) as HTMLCanvasElement;
  canvas.width = scene.width;
  canvas.height = scene.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(baseImage, 0, 0, scene.width, scene.height);
  const formulas = new Map<string, RenderedFormula>();
  for (const obj of scene.objects) {
    if (obj.kind !== "formula") continue;
    const size = obj.style.fontSize ?? 26, color = obj.style.textColor ?? "#1d1d1f";
    const key = [obj.latex, size, color].join("|");
    if (!formulas.has(key)) formulas.set(key, await rasterizeFormula(doc, obj.latex, size, color, 4));
  }
  renderSceneObjects(ctx, scene.objects, formulas);
  const blob = canvas.toBlob && await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png")).catch(() => null);
  const bytes = blob?.arrayBuffer ? new Uint8Array(await blob.arrayBuffer())
    : Uint8Array.from((doc.defaultView ?? globalThis).atob(canvas.toDataURL("image/png").split(",")[1]), ch => ch.charCodeAt(0));
  return writePngScene(bytes, originalBytes, scene);
}

export class SceneHistory {
  private entries: ImageScene[] = [];
  private index = 0;
  constructor(scene: ImageScene, private readonly maxEntries = 40) { this.reset(scene); }
  get current() { return this.entries[this.index]; }
  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index + 1 < this.entries.length; }
  push(scene: ImageScene) {
    this.entries.splice(this.index + 1);
    this.entries.push(cloneScene(scene));
    if (this.entries.length > this.maxEntries) this.entries.shift();
    this.index = this.entries.length - 1;
  }
  undo() { if (!this.canUndo) return false; this.index--; return true; }
  redo() { if (!this.canRedo) return false; this.index++; return true; }
  reset(scene: ImageScene) { this.entries = [cloneScene(scene)]; this.index = 0; }
}
