/**
 * Lightweight shared DOM, SVG, timer, and layout helpers.
 */

const env = globalThis as any;

export const HTML_NS = "http://www.w3.org/1999/xhtml";
export const SVG_NS = "http://www.w3.org/2000/svg";

export const PANE_MIN_WIDTH = 290;
export const PANE_MAX_WIDTH = 1200;
export const PANE_DEFAULT_WIDTH = 340;
export const PANE_MAX_VIEWPORT_RATIO = 0.82;
export const PANE_SPLIT_MAX_WIDTH = 1400;
export const PANE_SPLIT_MAX_VIEWPORT_RATIO = 0.82;

export function maxPaneWidth(winWidth?: number, expanded = false, maxWidthOverride?: number): number {
  if (typeof maxWidthOverride === "number" && Number.isFinite(maxWidthOverride) && maxWidthOverride > 0) {
    return Math.max(PANE_MIN_WIDTH, Math.floor(maxWidthOverride));
  }
  const cap = expanded ? PANE_SPLIT_MAX_WIDTH : PANE_MAX_WIDTH;
  const ratio = expanded ? PANE_SPLIT_MAX_VIEWPORT_RATIO : PANE_MAX_VIEWPORT_RATIO;
  return winWidth
    ? Math.max(PANE_MIN_WIDTH, Math.min(cap, Math.floor(winWidth * ratio)))
    : cap;
}

export function clampPaneWidth(
  width: number | undefined,
  winWidth?: number,
  expanded = false,
  maxWidthOverride?: number
): number {
  return Math.max(
    PANE_MIN_WIDTH,
    Math.min(maxPaneWidth(winWidth, expanded, maxWidthOverride), Math.round(width || PANE_DEFAULT_WIDTH))
  );
}

export function createHtml<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string
): HTMLElementTagNameMap[K] {
  const el = doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K];
  if (className) el.className = className;
  return el;
}

export function createSvgIcon(
  doc: Document,
  paths: string[],
  size = 14,
  strokeWidth = "1.9"
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", strokeWidth);
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

/** Chrome-safe timer wrapper avoiding Gecko XrayWrapper failures on unprivileged iframes. */
export function scheduleTimer(win: Window, fn: () => void, ms: number): number {
  const useChromeTimer = Boolean(env.Zotero) && typeof env.setTimeout === "function";
  const st = useChromeTimer ? env.setTimeout : win.setTimeout.bind(win);
  return st(fn, ms);
}

export function cancelTimer(win: Window, id: number | undefined): void {
  if (id === undefined) return;
  const useChromeTimer = Boolean(env.Zotero) && typeof env.clearTimeout === "function";
  const ct = useChromeTimer ? env.clearTimeout : win.clearTimeout.bind(win);
  ct(id);
}
