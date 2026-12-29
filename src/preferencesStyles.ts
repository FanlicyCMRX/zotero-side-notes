export const PREFERENCES_CSS = `/* Zotero Side Notes v1.0.0 — Monochrome Graphite · Studio Paper Preferences */

#zsn-prefpane {
  display: flex !important;
  flex-direction: column !important;
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}

#zsn-prefpane .zsn-pref-root {
  --zsn-p-fg: #18181b;
  --zsn-p-fg-soft: #3f3f46;
  --zsn-p-muted: #71717a;
  --zsn-p-surface: #ffffff;
  --zsn-p-surface-subtle: #f7f7f8;
  --zsn-p-surface-tint: rgba(24, 24, 27, 0.035);
  --zsn-p-border: rgba(24, 24, 27, 0.10);
  --zsn-p-border-strong: rgba(24, 24, 27, 0.18);
  --zsn-p-accent: #18181b;
  --zsn-p-accent-hover: #27272a;
  --zsn-p-accent-fg: #ffffff;
  --zsn-p-ok: #15803d;
  --zsn-p-err: #be123c;
  --zsn-p-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 16px rgba(15, 23, 42, 0.04);
  display: flex !important;
  flex-direction: column !important;
  gap: 14px;
  padding: 6px 4px 28px;
  width: 100%;
  max-width: 720px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
  color: var(--zsn-p-fg);
}

/* ── Hero Brand Header ── */
#zsn-prefpane .zsn-pref-hero {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding: 16px 18px;
  border-radius: 14px;
  background: linear-gradient(135deg, #ffffff 0%, #f5f5f7 100%);
  border: 1px solid var(--zsn-p-border);
  box-shadow: var(--zsn-p-shadow), inset 0 1px 0 rgba(255, 255, 255, 0.85);
}

#zsn-prefpane .zsn-pref-hero-brand {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  gap: 13px;
  min-width: 0;
  flex: 1 1 260px;
}

#zsn-prefpane .zsn-pref-hero-icon {
  flex: 0 0 42px;
  width: 42px;
  height: 42px;
  border-radius: 11px;
  background: linear-gradient(145deg, #27272a 0%, #09090b 100%);
  color: #fafafa;
  display: flex !important;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 12px rgba(9, 9, 11, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}

#zsn-prefpane .zsn-pref-hero-icon svg {
  width: 22px;
  height: 22px;
  display: block;
}

#zsn-prefpane .zsn-pref-hero-copy {
  display: flex !important;
  flex-direction: column !important;
  gap: 3px;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-hero-title-row {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  gap: 8px;
}

#zsn-prefpane .zsn-pref-hero-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--zsn-p-fg);
}

#zsn-prefpane .zsn-pref-version-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font: 600 10.5px/1.3 ui-monospace, "Cascadia Mono", SFMono-Regular, Menlo, Consolas, monospace;
  letter-spacing: 0.02em;
  color: var(--zsn-p-fg-soft);
  background: rgba(24, 24, 27, 0.06);
  border: 1px solid var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-hero-sub {
  font-size: 12px;
  line-height: 1.45;
  color: var(--zsn-p-muted);
}

#zsn-prefpane .zsn-pref-hero-actions {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

/* ── Navigation Tab Bar ── */
#zsn-prefpane .zsn-pref-tabs {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 11px;
  background: var(--zsn-p-surface-tint);
  border: 1px solid var(--zsn-p-border);
  box-sizing: border-box;
  overflow-x: auto;
}

#zsn-prefpane .zsn-pref-tab {
  appearance: none !important;
  -moz-appearance: none !important;
  background: transparent !important;
  background-image: none !important;
  flex: 1 1 0;
  min-width: fit-content;
  height: 31px;
  padding: 0 12px;
  border: 1px solid transparent !important;
  border-radius: 8px;
  color: var(--zsn-p-muted) !important;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease, border-color 140ms ease;
}

#zsn-prefpane .zsn-pref-tab:hover {
  color: var(--zsn-p-fg) !important;
  background: rgba(255, 255, 255, 0.55) !important;
}

#zsn-prefpane .zsn-pref-tab[aria-selected="true"] {
  background: var(--zsn-p-surface) !important;
  color: var(--zsn-p-fg) !important;
  font-weight: 600;
  border-color: var(--zsn-p-border) !important;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 1px rgba(15, 23, 42, 0.04);
}

/* ── Panels & Cards ── */
#zsn-prefpane .zsn-pref-panel {
  display: flex !important;
  flex-direction: column !important;
  gap: 12px;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-panel[hidden],
#zsn-prefpane .zsn-pref-panel.zsn-hidden {
  display: none !important;
}

#zsn-prefpane .zsn-pref-card {
  display: flex !important;
  flex-direction: column !important;
  gap: 0;
  padding: 15px 18px;
  border-radius: 13px;
  background: var(--zsn-p-surface);
  border: 1px solid var(--zsn-p-border);
  box-shadow: var(--zsn-p-shadow);
  box-sizing: border-box;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-card-head {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 10px;
  margin-bottom: 2px;
  border-bottom: 1px solid var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
  letter-spacing: -0.01em;
  color: var(--zsn-p-fg);
}

#zsn-prefpane .zsn-pref-count-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font: 500 11px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: var(--zsn-p-fg-soft);
  background: var(--zsn-p-surface-subtle);
  border: 1px solid var(--zsn-p-border);
  white-space: nowrap;
}

/* ── Setting Rows ── */
#zsn-prefpane .zsn-pref-row {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 2px;
  border-top: 1px solid rgba(24, 24, 27, 0.065);
  box-sizing: border-box;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-card-head + .zsn-pref-row,
#zsn-prefpane .zsn-pref-card > .zsn-pref-row:first-child {
  border-top: 0;
  padding-top: 10px;
}

#zsn-prefpane .zsn-pref-card > .zsn-pref-row:last-child {
  padding-bottom: 2px;
}

#zsn-prefpane .zsn-pref-toggle-row {
  cursor: pointer;
}

#zsn-prefpane .zsn-pref-col-row {
  display: flex !important;
  flex-direction: column !important;
  align-items: stretch;
  gap: 10px;
}

#zsn-prefpane .zsn-pref-row-body {
  display: flex !important;
  flex-direction: column !important;
  gap: 3px;
  flex: 1 1 auto;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-label {
  font-size: 13px;
  font-weight: 550;
  color: var(--zsn-p-fg);
  line-height: 1.4;
}

#zsn-prefpane .zsn-pref-desc {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--zsn-p-muted);
}

/* ── Pure-CSS Tactile Toggle Switch ── */
#zsn-prefpane input.zsn-pref-switch {
  appearance: none !important;
  -moz-appearance: none !important;
  position: relative;
  flex: 0 0 36px;
  width: 36px;
  height: 20px;
  margin: 0;
  border-radius: 999px;
  border: 1px solid rgba(24, 24, 27, 0.14) !important;
  background: #e4e4e7 !important;
  background-image: none !important;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

#zsn-prefpane input.zsn-pref-switch::before {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 160ms ease;
}

#zsn-prefpane input.zsn-pref-switch:checked {
  background: var(--zsn-p-accent) !important;
  border-color: var(--zsn-p-accent) !important;
}

#zsn-prefpane input.zsn-pref-switch:checked::before {
  transform: translateX(16px);
  background: var(--zsn-p-accent-fg);
}

#zsn-prefpane input.zsn-pref-switch:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px rgba(24, 24, 27, 0.18);
}

/* ── Segmented Controls ── */
#zsn-prefpane .zsn-pref-segment {
  flex: 0 0 auto;
  display: inline-flex !important;
  flex-direction: row;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: var(--zsn-p-surface-tint);
  border: 1px solid var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-seg-btn,
#zsn-prefpane .zsn-pref-btn {
  appearance: none !important;
  -moz-appearance: none !important;
  background-image: none !important;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

#zsn-prefpane .zsn-pref-seg-btn {
  border: 0 !important;
  border-radius: 6px;
  background: transparent !important;
  color: var(--zsn-p-muted) !important;
  height: 25px;
  padding: 0 11px;
  transition: background-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
}

#zsn-prefpane .zsn-pref-seg-btn:hover {
  color: var(--zsn-p-fg) !important;
}

#zsn-prefpane .zsn-pref-seg-btn.zsn-active {
  background: var(--zsn-p-surface) !important;
  color: var(--zsn-p-fg) !important;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.10);
}

/* ── Buttons & Status ── */
#zsn-prefpane .zsn-pref-btn {
  height: 29px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--zsn-p-border-strong) !important;
  background: var(--zsn-p-surface) !important;
  color: var(--zsn-p-fg) !important;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 90ms ease;
}

#zsn-prefpane .zsn-pref-btn:hover {
  background: var(--zsn-p-surface-subtle) !important;
  border-color: rgba(24, 24, 27, 0.28) !important;
}

#zsn-prefpane .zsn-pref-btn-ghost {
  background: transparent !important;
  border-color: var(--zsn-p-border) !important;
  color: var(--zsn-p-fg-soft) !important;
}

#zsn-prefpane .zsn-pref-btn-primary {
  background: var(--zsn-p-accent) !important;
  border-color: var(--zsn-p-accent) !important;
  color: var(--zsn-p-accent-fg) !important;
  font-weight: 600;
}

#zsn-prefpane .zsn-pref-btn-primary:hover {
  background: var(--zsn-p-accent-hover) !important;
  border-color: var(--zsn-p-accent-hover) !important;
}

#zsn-prefpane .zsn-pref-btn-sm {
  height: 25px;
  padding: 0 10px;
  font-size: 11.5px;
}

#zsn-prefpane .zsn-pref-status {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--zsn-p-ok);
  min-height: 16px;
}

#zsn-prefpane .zsn-pref-status:empty {
  display: none;
}

#zsn-prefpane .zsn-pref-status.zsn-error {
  color: var(--zsn-p-err);
}

/* ── Select & Code Grammar Editor ── */
#zsn-prefpane .zsn-pref-select {
  flex: 0 0 auto;
  height: 30px;
  min-width: 170px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--zsn-p-border-strong);
  background: var(--zsn-p-surface);
  color: var(--zsn-p-fg);
  font-size: 12px;
}

#zsn-prefpane .zsn-pref-grammar-toolbar {
  display: flex !important;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

#zsn-prefpane .zsn-pref-textarea {
  width: 100%;
  min-height: 132px;
  max-height: 300px;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--zsn-p-border-strong);
  background: var(--zsn-p-surface-subtle);
  color: var(--zsn-p-fg);
  font-family: ui-monospace, "Cascadia Mono", SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.52;
  resize: vertical;
  box-sizing: border-box;
  outline: none;
}

#zsn-prefpane .zsn-pref-textarea:focus {
  background: var(--zsn-p-surface);
  border-color: var(--zsn-p-accent);
  box-shadow: 0 0 0 2px rgba(24, 24, 27, 0.12);
}

#zsn-prefpane .zsn-pref-grammar-list {
  display: flex !important;
  flex-direction: column !important;
  gap: 6px;
}

#zsn-prefpane .zsn-pref-grammar-empty {
  font-size: 11.5px;
  color: var(--zsn-p-muted);
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--zsn-p-surface-subtle);
  border: 1px dashed var(--zsn-p-border-strong);
}

#zsn-prefpane .zsn-pref-grammar-item {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 11px;
  border-radius: 8px;
  background: var(--zsn-p-surface-subtle);
  border: 1px solid var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-grammar-meta {
  display: flex !important;
  flex-direction: column !important;
  gap: 1px;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-grammar-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--zsn-p-fg);
}

#zsn-prefpane .zsn-pref-grammar-id {
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  color: var(--zsn-p-muted);
}

/* ── Shortcuts & Overview Tab ── */
#zsn-prefpane .zsn-pref-kbd-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding-top: 10px;
}

#zsn-prefpane .zsn-pref-kbd-item {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 9px;
  background: var(--zsn-p-surface-subtle);
  border: 1px solid var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-kbd-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--zsn-p-fg-soft);
  white-space: nowrap;
}

#zsn-prefpane .zsn-pref-kbd-keys {
  display: inline-flex !important;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

#zsn-prefpane .zsn-pref-kbd {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 5px;
  font: 600 10.5px/1.3 ui-monospace, "Cascadia Mono", SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--zsn-p-fg);
  background: var(--zsn-p-surface);
  border: 1px solid var(--zsn-p-border-strong);
  box-shadow: 0 1px 0 rgba(24, 24, 27, 0.08);
  white-space: nowrap;
}

#zsn-prefpane .zsn-pref-pill-grid {
  display: flex !important;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 7px;
  padding-top: 10px;
}

#zsn-prefpane .zsn-pref-feature-pill {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--zsn-p-fg-soft);
  background: var(--zsn-p-surface-subtle);
  border: 1px solid var(--zsn-p-border);
}

/* ── Formula OCR Settings Fields ── */
#zsn-prefpane .zsn-pref-ocr-fields {
  display: flex !important;
  flex-direction: column !important;
  gap: 0;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-field-row {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

#zsn-prefpane .zsn-pref-field-row[hidden] {
  display: none !important;
}

#zsn-prefpane .zsn-pref-input {
  flex: 0 0 268px;
  width: 268px;
  max-width: 100%;
  height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--zsn-p-border-strong);
  background: var(--zsn-p-surface);
  color: var(--zsn-p-fg);
  font: 500 12px/1 ui-monospace, "Cascadia Mono", SFMono-Regular, Menlo, Consolas, monospace;
  box-sizing: border-box;
  outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

#zsn-prefpane .zsn-pref-input:focus {
  border-color: var(--zsn-p-accent);
  box-shadow: 0 0 0 2px rgba(24, 24, 27, 0.12);
}

#zsn-prefpane .zsn-pref-ocr-actions {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid rgba(24, 24, 27, 0.065);
}

#zsn-prefpane .zsn-pref-ocr-presets {
  display: flex !important;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
}

#zsn-prefpane .zsn-pref-ocr-presets[hidden] {
  display: none !important;
}

#zsn-prefpane .zsn-pref-preset-chip {
  appearance: none !important;
  -moz-appearance: none !important;
  background: var(--zsn-p-surface-subtle) !important;
  background-image: none !important;
  height: 25px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--zsn-p-border-strong) !important;
  color: var(--zsn-p-fg-soft) !important;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
}

#zsn-prefpane .zsn-pref-preset-chip:hover {
  background: var(--zsn-p-surface) !important;
  border-color: var(--zsn-p-accent) !important;
  color: var(--zsn-p-fg) !important;
}

/* ── Managed Local Pix2Text Service Controls ── */
#zsn-prefpane .zsn-pref-p2t-box {
  display: flex !important;
  flex-direction: column !important;
  gap: 0;
  margin-top: 2px;
  padding-top: 2px;
  border-top: 1px solid rgba(24, 24, 27, 0.065);
}

#zsn-prefpane .zsn-pref-p2t-box[hidden] {
  display: none !important;
}

#zsn-prefpane .zsn-pref-p2t-path-wrap {
  display: flex !important;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  flex: 0 0 268px;
  width: 268px;
  max-width: 100%;
}

#zsn-prefpane .zsn-pref-p2t-path-wrap .zsn-pref-input {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}

#zsn-prefpane .zsn-pref-p2t-bar {
  display: flex !important;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 11px;
  margin: 4px 0 6px;
  border-radius: 9px;
  background: var(--zsn-p-surface-subtle);
  border: 1px solid var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-p2t-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 550;
  color: var(--zsn-p-muted);
  background: rgba(24, 24, 27, 0.06);
  border: 1px solid var(--zsn-p-border);
  white-space: nowrap;
}

#zsn-prefpane .zsn-pref-p2t-badge.zsn-is-running {
  color: #166534;
  background: rgba(21, 128, 61, 0.10);
  border-color: rgba(21, 128, 61, 0.24);
}

#zsn-prefpane .zsn-pref-p2t-badge.zsn-is-starting {
  color: #92400e;
  background: rgba(217, 119, 6, 0.11);
  border-color: rgba(217, 119, 6, 0.26);
}

#zsn-prefpane .zsn-pref-p2t-badge.zsn-is-stopped {
  color: var(--zsn-p-fg-soft);
  background: rgba(24, 24, 27, 0.06);
  border-color: var(--zsn-p-border);
}

#zsn-prefpane .zsn-pref-p2t-badge.zsn-is-missing {
  color: #9f1239;
  background: rgba(190, 18, 60, 0.09);
  border-color: rgba(190, 18, 60, 0.24);
}

#zsn-prefpane .zsn-pref-p2t-actions {
  display: inline-flex !important;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

@media (max-width: 560px) {
  #zsn-prefpane .zsn-pref-kbd-grid {
    grid-template-columns: 1fr;
  }
  #zsn-prefpane .zsn-pref-field-row {
    flex-direction: column !important;
    align-items: stretch;
    gap: 6px;
  }
  #zsn-prefpane .zsn-pref-input {
    flex: 1 1 auto;
    width: 100%;
  }
}

@media (prefers-color-scheme: dark) {
  #zsn-prefpane .zsn-pref-root {
    --zsn-p-fg: #f4f4f5;
    --zsn-p-fg-soft: #d4d4d8;
    --zsn-p-muted: #a1a1aa;
    --zsn-p-surface: #1c1d21;
    --zsn-p-surface-subtle: #141518;
    --zsn-p-surface-tint: rgba(255, 255, 255, 0.055);
    --zsn-p-border: rgba(255, 255, 255, 0.10);
    --zsn-p-border-strong: rgba(255, 255, 255, 0.18);
    --zsn-p-accent: #f4f4f5;
    --zsn-p-accent-hover: #ffffff;
    --zsn-p-accent-fg: #18181b;
    --zsn-p-ok: #4ade80;
    --zsn-p-err: #fb7185;
    --zsn-p-shadow: 0 2px 12px rgba(0, 0, 0, 0.28);
  }
  #zsn-prefpane .zsn-pref-hero {
    background: linear-gradient(135deg, #222328 0%, #191a1e 100%);
    box-shadow: var(--zsn-p-shadow), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
  #zsn-prefpane .zsn-pref-hero-icon {
    background: linear-gradient(145deg, #f4f4f5 0%, #d4d4d8 100%);
    color: #18181b;
  }
  #zsn-prefpane .zsn-pref-version-pill {
    background: rgba(255, 255, 255, 0.07);
  }
  #zsn-prefpane .zsn-pref-row {
    border-top-color: rgba(255, 255, 255, 0.07);
  }
  #zsn-prefpane input.zsn-pref-switch {
    background: rgba(255, 255, 255, 0.14) !important;
    border-color: rgba(255, 255, 255, 0.16) !important;
  }
  #zsn-prefpane input.zsn-pref-switch::before {
    background: #f4f4f5;
  }
  #zsn-prefpane .zsn-pref-tab:hover {
    background: rgba(255, 255, 255, 0.07) !important;
  }
  #zsn-prefpane .zsn-pref-tab[aria-selected="true"],
  #zsn-prefpane .zsn-pref-seg-btn.zsn-active {
    background: #2b2d33 !important;
    color: #ffffff !important;
  }
  #zsn-prefpane .zsn-pref-kbd {
    box-shadow: 0 1px 0 rgba(0, 0, 0, 0.45);
  }
  #zsn-prefpane .zsn-pref-ocr-actions {
    border-top-color: rgba(255, 255, 255, 0.07);
  }
  #zsn-prefpane .zsn-pref-input:focus {
    box-shadow: 0 0 0 2px rgba(244, 244, 245, 0.16);
  }
  #zsn-prefpane .zsn-pref-preset-chip {
    background: rgba(255, 255, 255, 0.06) !important;
    border-color: rgba(255, 255, 255, 0.14) !important;
    color: #d4d4d8 !important;
  }
  #zsn-prefpane .zsn-pref-preset-chip:hover {
    background: rgba(255, 255, 255, 0.12) !important;
    border-color: rgba(244, 244, 245, 0.45) !important;
    color: #ffffff !important;
  }
  #zsn-prefpane .zsn-pref-p2t-box {
    border-top-color: rgba(255, 255, 255, 0.07);
  }
  #zsn-prefpane .zsn-pref-p2t-badge.zsn-is-running {
    color: #86efac;
    background: rgba(74, 222, 128, 0.12);
    border-color: rgba(74, 222, 128, 0.28);
  }
  #zsn-prefpane .zsn-pref-p2t-badge.zsn-is-starting {
    color: #fcd34d;
    background: rgba(251, 191, 36, 0.12);
    border-color: rgba(251, 191, 36, 0.28);
  }
  #zsn-prefpane .zsn-pref-p2t-badge.zsn-is-stopped {
    color: #d4d4d8;
    background: rgba(255, 255, 255, 0.07);
  }
  #zsn-prefpane .zsn-pref-p2t-badge.zsn-is-missing {
    color: #fda4af;
    background: rgba(251, 113, 133, 0.12);
    border-color: rgba(251, 113, 133, 0.28);
  }
}
`;
