export const IMAGE_LAYOUT_CSS = `
/* ── Zotero Side Notes: Word-style Image Layout & Resizing ── */
.ProseMirror::after {
  content: "";
  display: table;
  clear: both;
}
.ProseMirror :is(h1, h2, h3, h4, h5, h6, hr, table, pre.math) {
  clear: both;
}
.ProseMirror .regular-image[data-zsn-has-width="true"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-has-width="true"] .resized-wrapper {
  max-width: 100% !important;
}
.ProseMirror .regular-image[data-zsn-has-width="true"] .image img,
.ProseMirror .external-image[data-zsn-has-width="true"] .image img {
  width: 100%;
  height: auto;
  display: block;
}
.ProseMirror .regular-image[data-zsn-layout="inline"],
.ProseMirror .external-image[data-zsn-layout="inline"] {
  display: inline-block !important;
  width: auto !important;
  max-width: 100%;
  vertical-align: middle;
  margin: 2px 5px;
  position: relative !important;
  z-index: 2 !important;
  cursor: pointer;
}
.ProseMirror .regular-image[data-zsn-layout="inline"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-layout="inline"] .resized-wrapper {
  margin: 0 !important;
}
.ProseMirror .regular-image[data-zsn-layout="wrap-left"],
.ProseMirror .external-image[data-zsn-layout="wrap-left"] {
  display: block !important;
  float: left !important;
  width: auto !important;
  max-width: 100%;
  margin: 4px 16px 8px 0 !important;
  position: relative !important;
  z-index: 2 !important;
  cursor: pointer;
}
.ProseMirror .regular-image[data-zsn-layout="wrap-left"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-layout="wrap-left"] .resized-wrapper {
  margin: 0 !important;
}
.ProseMirror .regular-image[data-zsn-layout="wrap-right"],
.ProseMirror .external-image[data-zsn-layout="wrap-right"] {
  display: block !important;
  float: right !important;
  width: auto !important;
  max-width: 100%;
  margin: 4px 0 8px 16px !important;
  position: relative !important;
  z-index: 2 !important;
  cursor: pointer;
}
.ProseMirror :is(p, li):has(> .regular-image[data-zsn-layout^="wrap-"]),
.ProseMirror :is(p, li):has(> .external-image[data-zsn-layout^="wrap-"]) {
  overflow: visible !important;
}
.ProseMirror .regular-image[data-zsn-layout] .image:hover {
  outline-color: rgba(39, 39, 42, 0.35);
}
.ProseMirror .regular-image[data-zsn-layout="wrap-right"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-layout="wrap-right"] .resized-wrapper {
  margin: 0 !important;
}
.ProseMirror .regular-image[data-zsn-layout="block-center"],
.ProseMirror .external-image[data-zsn-layout="block-center"] {
  display: block !important;
  width: 100% !important;
  clear: both;
  margin: 8px 0;
}
.ProseMirror .regular-image[data-zsn-layout="block-center"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-layout="block-center"] .resized-wrapper {
  margin-left: auto !important;
  margin-right: auto !important;
}
.ProseMirror .regular-image[data-zsn-layout="block-left"],
.ProseMirror .external-image[data-zsn-layout="block-left"] {
  display: block !important;
  width: 100% !important;
  clear: both;
  margin: 8px 0;
}
.ProseMirror .regular-image[data-zsn-layout="block-left"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-layout="block-left"] .resized-wrapper {
  margin-left: 0 !important;
  margin-right: auto !important;
}
.ProseMirror .regular-image[data-zsn-layout="block-right"],
.ProseMirror .external-image[data-zsn-layout="block-right"] {
  display: block !important;
  width: 100% !important;
  clear: both;
  margin: 8px 0;
}
.ProseMirror .regular-image[data-zsn-layout="block-right"] .resized-wrapper,
.ProseMirror .external-image[data-zsn-layout="block-right"] .resized-wrapper {
  margin-left: auto !important;
  margin-right: 0 !important;
}

/* Selection Overlay & 8-Handle Frame */
.zsn-img-overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 940;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
}
.zsn-img-overlay[hidden] {
  display: none !important;
}
.zsn-img-box {
  position: fixed;
  box-sizing: border-box;
  border: 1.5px solid #27272a;
  border-radius: 3px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.72);
  pointer-events: none;
}
.zsn-img-handle {
  position: fixed;
  box-sizing: border-box;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border-radius: 999px;
  background: #ffffff;
  border: 1.5px solid #27272a;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
  pointer-events: auto;
  transition: transform 90ms ease, background-color 90ms ease;
}
.zsn-img-handle:hover,
.zsn-img-handle:active {
  background: #27272a;
  transform: scale(1.18);
}
.zsn-img-handle[data-dir="nw"],
.zsn-img-handle[data-dir="se"] { cursor: nwse-resize; }
.zsn-img-handle[data-dir="ne"],
.zsn-img-handle[data-dir="sw"] { cursor: nesw-resize; }
.zsn-img-handle[data-dir="n"],
.zsn-img-handle[data-dir="s"] { cursor: ns-resize; }
.zsn-img-handle[data-dir="e"],
.zsn-img-handle[data-dir="w"] { cursor: ew-resize; }

.zsn-img-size-badge {
  position: fixed;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.88);
  color: #fafafa;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.22);
  backdrop-filter: blur(10px) saturate(140%);
  font: 500 10.5px/1.4 ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
  letter-spacing: 0.01em;
  white-space: nowrap;
  pointer-events: none;
  z-index: 945;
}
.zsn-img-size-badge[hidden] {
  display: none !important;
}

/* Word-style Layout Options Trigger */
.zsn-img-layout-trigger {
  appearance: none;
  -moz-appearance: none;
  background: rgba(255, 255, 255, 0.90) !important;
  background-image: none !important;
  position: fixed;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid rgba(24, 24, 27, 0.14);
  color: #27272a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: auto;
  box-shadow: 0 3px 10px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(15, 23, 42, 0.06);
  backdrop-filter: blur(14px) saturate(160%);
  transition: background-color 110ms ease, border-color 110ms ease, transform 90ms ease;
  z-index: 946;
}
.zsn-img-layout-trigger:hover {
  background: rgba(255, 255, 255, 0.98) !important;
  border-color: rgba(24, 24, 27, 0.26);
  transform: translateY(-1px);
}
.zsn-img-layout-trigger[aria-expanded="true"] {
  background: #27272a !important;
  color: #ffffff;
  border-color: #27272a;
}
.zsn-img-layout-trigger svg {
  width: 16px;
  height: 16px;
  display: block;
}

/* Frosted Monochrome Graphite Layout Popover */
.zsn-img-popover {
  position: fixed;
  box-sizing: border-box;
  width: 244px;
  max-width: calc(100vw - 16px);
  padding: 10px 11px;
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.92), rgba(246, 246, 247, 0.88));
  color: #18181b;
  border: 1px solid rgba(24, 24, 27, 0.12);
  box-shadow:
    0 14px 36px rgba(15, 23, 42, 0.16),
    0 3px 10px rgba(15, 23, 42, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(20px) saturate(170%);
  pointer-events: auto;
  user-select: none;
  z-index: 960;
  font-size: 12px;
  line-height: 1.4;
}
.zsn-img-popover[hidden] {
  display: none !important;
}
.zsn-img-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.zsn-img-pop-title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: #18181b;
}
.zsn-img-pop-close {
  appearance: none;
  -moz-appearance: none;
  background: transparent !important;
  background-image: none !important;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  cursor: pointer;
  transition: background-color 110ms ease, color 110ms ease;
}
.zsn-img-pop-close:hover {
  background: rgba(24, 24, 27, 0.08) !important;
  color: #18181b;
}
.zsn-img-pop-section {
  padding-top: 7px;
  margin-top: 7px;
  border-top: 1px solid rgba(24, 24, 27, 0.08);
}
.zsn-img-pop-section:first-of-type {
  padding-top: 0;
  margin-top: 0;
  border-top: 0;
}
.zsn-img-pop-label {
  font-size: 10.5px;
  font-weight: 600;
  color: #71717a;
  margin-bottom: 5px;
  letter-spacing: 0.02em;
}
.zsn-img-mode-grid {
  display: grid;
  gap: 5px;
}
.zsn-img-mode-grid-1 { grid-template-columns: 1fr; }
.zsn-img-mode-grid-2 { grid-template-columns: repeat(2, 1fr); }
.zsn-img-mode-grid-3 { grid-template-columns: repeat(3, 1fr); }

.zsn-img-mode-btn {
  appearance: none;
  -moz-appearance: none;
  background: rgba(255, 255, 255, 0.65) !important;
  background-image: none !important;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 4px;
  border-radius: 8px;
  border: 1px solid rgba(24, 24, 27, 0.10);
  color: #3f3f46;
  cursor: pointer;
  transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease, box-shadow 110ms ease;
}
.zsn-img-mode-grid-1 .zsn-img-mode-btn {
  flex-direction: row;
  justify-content: flex-start;
  padding: 6px 9px;
  gap: 8px;
}
.zsn-img-mode-btn:hover {
  background: rgba(255, 255, 255, 0.95) !important;
  border-color: rgba(24, 24, 27, 0.22);
  color: #18181b;
}
.zsn-img-mode-btn[aria-pressed="true"] {
  background: #27272a !important;
  border-color: #27272a;
  color: #ffffff;
  box-shadow: 0 2px 6px rgba(24, 24, 27, 0.18);
}
.zsn-img-mode-ico {
  width: 24px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.zsn-img-mode-ico svg {
  width: 24px;
  height: 20px;
  display: block;
}
.zsn-img-mode-txt {
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
}

.zsn-img-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.zsn-img-section-head .zsn-img-pop-label {
  margin-bottom: 0;
}
.zsn-img-size-meta {
  font: 500 11px/1.2 ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: #71717a;
}
.zsn-img-size-presets {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}
.zsn-img-size-chip {
  appearance: none;
  -moz-appearance: none;
  background: rgba(255, 255, 255, 0.65) !important;
  background-image: none !important;
  height: 24px;
  padding: 0 2px;
  border-radius: 6px;
  border: 1px solid rgba(24, 24, 27, 0.10);
  color: #3f3f46;
  font: 500 10.5px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
}
.zsn-img-size-chip:hover {
  background: rgba(255, 255, 255, 0.96) !important;
  border-color: rgba(24, 24, 27, 0.22);
  color: #18181b;
}
.zsn-img-size-chip[aria-pressed="true"] {
  background: #27272a !important;
  border-color: #27272a;
  color: #ffffff;
}
.zsn-img-pop-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 8px;
  margin-top: 8px;
  border-top: 1px solid rgba(24, 24, 27, 0.08);
}
.zsn-img-foot-btn {
  appearance: none;
  -moz-appearance: none;
  background: rgba(255, 255, 255, 0.72) !important;
  background-image: none !important;
  flex: 1 1 0;
  height: 26px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid rgba(24, 24, 27, 0.12);
  color: #27272a;
  font: 500 11px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease, border-color 110ms ease;
}
.zsn-img-foot-btn:hover {
  background: rgba(255, 255, 255, 0.98) !important;
  border-color: rgba(24, 24, 27, 0.24);
}
.zsn-img-foot-btn[data-action="edit"] {
  background: #27272a !important;
  border-color: #27272a;
  color: #ffffff;
}
.zsn-img-foot-btn[data-action="edit"]:hover {
  background: #18181b !important;
  border-color: #18181b;
}

@media (prefers-color-scheme: dark) {
  .ProseMirror .regular-image[data-zsn-layout] .image:hover {
    outline-color: rgba(244, 244, 245, 0.35);
  }
  .zsn-img-box {
    border-color: #e4e4e7;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65);
  }
  .zsn-img-handle {
    background: #18181b;
    border-color: #e4e4e7;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
  }
  .zsn-img-handle:hover,
  .zsn-img-handle:active {
    background: #e4e4e7;
  }
  .zsn-img-size-badge {
    background: rgba(244, 244, 245, 0.92);
    color: #18181b;
    border-color: rgba(24, 24, 27, 0.14);
  }
  .zsn-img-layout-trigger {
    background: rgba(39, 39, 42, 0.90) !important;
    border-color: rgba(255, 255, 255, 0.16);
    color: #f4f4f5;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.40);
  }
  .zsn-img-layout-trigger:hover {
    background: rgba(52, 52, 58, 0.96) !important;
    border-color: rgba(255, 255, 255, 0.28);
  }
  .zsn-img-layout-trigger[aria-expanded="true"] {
    background: #f4f4f5 !important;
    color: #18181b;
    border-color: #f4f4f5;
  }
  .zsn-img-popover {
    background: linear-gradient(180deg, rgba(36, 37, 41, 0.92), rgba(28, 29, 32, 0.90));
    color: #f4f4f5;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow:
      0 18px 42px rgba(0, 0, 0, 0.48),
      0 4px 12px rgba(0, 0, 0, 0.28),
      inset 0 1px 0 rgba(255, 255, 255, 0.08);
  }
  .zsn-img-pop-title { color: #f4f4f5; }
  .zsn-img-pop-close { color: #a1a1aa; }
  .zsn-img-pop-close:hover {
    background: rgba(255, 255, 255, 0.10) !important;
    color: #ffffff;
  }
  .zsn-img-pop-section,
  .zsn-img-pop-foot {
    border-color: rgba(255, 255, 255, 0.09);
  }
  .zsn-img-pop-label,
  .zsn-img-size-meta {
    color: #a1a1aa;
  }
  .zsn-img-mode-btn,
  .zsn-img-size-chip,
  .zsn-img-foot-btn {
    background: rgba(255, 255, 255, 0.06) !important;
    border-color: rgba(255, 255, 255, 0.12);
    color: #e4e4e7;
  }
  .zsn-img-mode-btn:hover,
  .zsn-img-size-chip:hover,
  .zsn-img-foot-btn:hover {
    background: rgba(255, 255, 255, 0.12) !important;
    border-color: rgba(255, 255, 255, 0.22);
    color: #ffffff;
  }
  .zsn-img-mode-btn[aria-pressed="true"],
  .zsn-img-size-chip[aria-pressed="true"],
  .zsn-img-foot-btn[data-action="edit"] {
    background: #f4f4f5 !important;
    border-color: #f4f4f5;
    color: #18181b;
  }
}
`;
