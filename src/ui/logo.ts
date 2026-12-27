/**
 * Minimalist architectural vector mark for Zotero Side Notes.
 * Designed to harmonize natively with Zotero 10 & Ethereal Style monochrome line icons:
 * - Idle: pure calm `currentColor` stroke with generous negative space.
 * - Active: soft translucent fill inside the left companion note column.
 */

import { SVG_NS } from "../utils";

function svgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Record<string, string>
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

export function createBrandLogoSvg(
  doc: Document,
  options?: { size?: number; active?: boolean }
): SVGSVGElement {
  const size = options?.size ?? 18;
  const active = options?.active ?? false;

  const svg = svgEl(doc, "svg", {
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    "aria-hidden": "true",
  });

  // Soft left-column tint only when expanded (clean macOS / Arc sidebar feel)
  if (active) {
    svg.appendChild(
      svgEl(doc, "path", {
        d: "M3.5 7.5C3.5 5.42893 5.17893 3.75 7.25 3.75H9.75V20.25H7.25C5.17893 20.25 3.5 18.5711 3.5 16.5V7.5Z",
        fill: "currentColor",
        "fill-opacity": "0.18",
      })
    );
  }

  // Clean architectural outer frame
  svg.appendChild(
    svgEl(doc, "rect", {
      x: "3.25",
      y: "3.75",
      width: "17.5",
      height: "16.5",
      rx: "3.75",
      stroke: "currentColor",
      "stroke-width": "1.6",
    })
  );

  // Spine divider separating the left note pane from the reading page
  svg.appendChild(
    svgEl(doc, "path", {
      d: "M9.75 4.25V19.75",
      stroke: "currentColor",
      "stroke-width": "1.5",
    })
  );

  // Two subtle minimal note cues inside the left column
  svg.appendChild(
    svgEl(doc, "path", {
      d: "M5.75 9.5H7.55M5.75 13H7.55",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
    })
  );

  // Quiet page rhythm cue on the right
  svg.appendChild(
    svgEl(doc, "path", {
      d: "M13 10.25H17.5M13 13.75H16",
      stroke: "currentColor",
      "stroke-width": "1.45",
      "stroke-linecap": "round",
      "stroke-opacity": active ? "0.6" : "0.45",
    })
  );

  return svg;
}
