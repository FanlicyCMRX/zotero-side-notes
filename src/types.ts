/**
 * Shared locked contracts for Zotero Side Notes plugin.
 * Owned by Antigravity (Coordinator). Workers must import from this file without modifying it.
 */

export const PLUGIN_ID = "zotero-side-notes@fanlicycmrx.github.io";
export const PREF_BRANCH = "extensions.zotero-side-notes.";

export type FormulaOcrProvider = "openai" | "simpletex" | "pix2text";

export interface SideNotesPrefs {
  width: number;
  collapsed: boolean;
  bindings: string;
  expandedFolder: string;
  folderListHeight: number;
  floating: boolean;
  floatX: number;
  floatY: number;
  floatWidth: number;
  floatHeight: number;
  alwaysOnTop: boolean;
  snapToDock: boolean;
  mathDisplayDefault: boolean;
  formulaOcrProvider: FormulaOcrProvider;
  formulaOcrProfiles: string;
  formulaOcrEndpoint: string;
  formulaOcrApiKey: string;
  formulaOcrModel: string;
  formulaOcrPix2TextAutoStart: boolean;
  formulaOcrPix2TextPath: string;
  enableWordMathCopy: boolean;
  enableNoteToAiSync: boolean;
  enableAiCapture: boolean;
  enableNoteLinkPopover: boolean;
  splitRatio: number;
  codeDefaultLang: string;
  enableCodeAutocomplete: boolean;
  customCodeGrammars: string;
  codeLangMap: string;
}

/** Stable cross-session key: `${libraryID}:${itemKey}` */
export type StableItemKey = string;

export type NoteSourceKind = "child" | "better-notes-main" | "pinned" | "standalone";

export interface NoteSummary {
  /** Numeric Zotero item ID (runtime only) */
  itemID: number;
  /** Stable key: `${libraryID}:${itemKey}` */
  stableKey: StableItemKey;
  libraryID: number;
  itemKey: string;
  title: string;
  kind: NoteSourceKind;
  parentStableKey: StableItemKey | null;
  /** Parent bibliographic item title for display & search (when child note) */
  parentTitle?: string;
  /** Plain-text preview line(s) extracted from note body */
  snippet?: string;
  /** Zotero collection (folder) paths this note or its parent item belongs to */
  collections?: string[];
  dateModified: string;
  editable: boolean;
}

export interface PaperContext {
  tabID: string;
  windowType: "main" | "reader";
  /** Attachment item ID currently open in reader */
  attachmentItemID: number;
  /** Parent bibliographic item (or attachment itself if standalone) */
  targetItemID: number;
  targetStableKey: StableItemKey;
  libraryID: number;
  paperTitle: string;
  editable: boolean;
}

export interface BindingMap {
  [paperStableKey: StableItemKey]: StableItemKey;
}

export interface BindingState {
  /** Per-paper remembered note binding (paperStableKey -> noteStableKey) */
  perPaperBindings: BindingMap;
  /** If true, stay on pinnedNoteStableKey across paper switches (ideal for Better Notes Main Note) */
  pinMode: boolean;
  /** Global pinned note key (e.g. Better Notes Main Note) */
  pinnedNoteStableKey: StableItemKey | null;
}

export interface BindingResolution {
  selectedNote: NoteSummary | null;
  reason:
    | "pinned"
    | "remembered"
    | "single-child"
    | "latest-child"
    | "better-notes-main"
    | "none";
  staleBindingCleared: boolean;
  needsCreation: boolean;
}

export type CaptureSource = "awesome-gpt" | "selection" | "manual";

export interface CapturePayload {
  source: CaptureSource;
  /** Raw HTML captured from AI output or selection (preferred when available) */
  rawHtml?: string;
  /** Plain text or Markdown fallback */
  rawMarkdown?: string;
  /** Optional label for attribution header (e.g. "Awesome GPT") */
  sourceLabel?: string;
  /** Optional snapshot of paper title at capture click time */
  paperTitle?: string;
  /** Optional snapshot of target note stableKey at capture click time */
  targetNoteStableKey?: StableItemKey;
}

export interface ConvertedContent {
  /** Clean, sanitized Zotero ProseMirror-compatible HTML ready for insertHTML */
  html: string;
  /** Plain text preview (trimmed, single-line) */
  previewText: string;
  /** Deterministic content fingerprint for idempotency / duplicate click guard */
  contentHash: string;
  /** Whether LaTeX formulas were detected and preserved */
  hasMath: boolean;
  /** True when oversized input exceeded maxLength and was truncated */
  truncated?: boolean;
}

export interface ConvertOptions {
  /** Wrap captured AI block in a subtle blockquote with source label */
  includeSourceHeader?: boolean;
  sourceLabel?: string;
  /** Include compact timestamp in attribution */
  timestamp?: string;
  /** Max allowed HTML length in characters before safe truncation */
  maxLength?: number;
}

export interface InsertResult {
  ok: boolean;
  method: "editor-postmessage" | "item-fallback" | "duplicate-skipped" | "failed";
  noteStableKey?: StableItemKey;
  message: string;
}

export type ToastLevel = "info" | "success" | "warn" | "error";

export interface ToastOptions {
  message: string;
  level?: ToastLevel;
  durationMs?: number;
}

export type PaneId = "A" | "B";
export type SplitMode = "single" | "browser" | "dual";
export type SplitOrientation = "horizontal" | "vertical";
export type NoteLinkDirection = "both" | "AtoB" | "BtoA";

export interface NoteAnchor {
  v: 1;
  /** Normalized selected excerpt (up to ~60 chars) */
  q: string;
  /** Context prefix before excerpt (~24 chars) */
  pre?: string;
  /** Context suffix after excerpt (~24 chars) */
  suf?: string;
  /** Normalized full selection length */
  n?: number;
  /** Approximate character offset in normalized note text */
  p?: number;
  /** Shared link group ID for multi-segment / bidirectional links */
  id?: string;
}

export interface ParsedNoteLink {
  href: string;
  itemKey: string;
  groupID: number | null;
  anchor: NoteAnchor;
}

export interface NoteSelectionSnapshot {
  pane: PaneId;
  noteKey: StableItemKey;
  generation: number;
  text: string;
  rawText: string;
  from: number | null;
  to: number | null;
  range?: Range;
  anchor: NoteAnchor;
  viewportRect: SelectionViewportRect;
  timestamp: number;
}

export interface NoteLinkClickEvent {
  parsed: ParsedNoteLink;
  viewportRect: SelectionViewportRect;
  directJump: boolean;
  linkEl?: Element;
}

export interface PopoverAction {
  id: string;
  label: string;
  title?: string;
  variant?: "primary" | "default" | "danger";
  icon?: "link" | "bidirectional" | "jump" | "unlink";
  onClick: () => Promise<void> | void;
}

export interface PaneViewCallbacks {
  onToggleCollapse: () => void;
  onToggleSplit?: () => void;
  onCloseSplit?: () => void;
  onSelectNote: (noteStableKey: StableItemKey) => void;
  onSelectSecondaryNote?: (noteStableKey: StableItemKey) => void;
  onOpenSecondaryBrowser?: () => void;
  onSetSplitRatio?: (ratio: number, commit: boolean) => void;
  onActivatePane?: (pane: PaneId) => void;
  onCreateChildNote: () => void;
  onCreateStandaloneNote: () => void;
  onDeleteNote: (noteStableKey: StableItemKey) => void;
  onTogglePinMode: () => void;
  onInsertMath: (anchorRect?: DOMRect | null) => void;
  onInsertCode?: (anchorRect?: DOMRect | null) => void;
  onCaptureSelection: () => void;
  onSelectBetterNotesMain: () => void;
  onRefreshNotes: () => void;
  onLoadAllNotes: () => Promise<NoteSummary[]>;
  onSetExpandedFolder: (folder: string | null) => void;
  onSetFolderListHeight: (heightPx: number) => void;
  onToggleFloating: () => void;
  onToggleAlwaysOnTop: () => void;
}

export interface PaneViewState {
  visible: boolean;
  collapsed: boolean;
  width: number;
  floating: boolean;
  alwaysOnTop: boolean;
  paperStableKey: StableItemKey | null;
  libraryID: number | null;
  paperTitle: string;
  editable: boolean;
  pinMode: boolean;
  notes: NoteSummary[];
  activeNoteStableKey: StableItemKey | null;
  activeNoteEditable?: boolean;
  hasBetterNotesMain: boolean;
  betterNotesMainKey: StableItemKey | null;
  expandedFolder: string | null;
  folderListHeight: number;
  /** Dual-note split state (defaults to "single") */
  splitMode?: SplitMode;
  splitRatio?: number;
  maxDockedWidth?: number;
  activePaneId?: PaneId;
  secondaryNoteStableKey?: StableItemKey | null;
  secondaryNoteTitle?: string;
  secondaryNoteEditable?: boolean;
}

export interface PaneViewHandle {
  /** Outer <vbox id="zsn-left-pane"> element */
  paneEl: HTMLElement;
  /** Resize handle between pane and #tabs-deck */
  splitterEl: HTMLElement;
  /** Top header bar used as drag handle for detach / floating move */
  headerEl: HTMLElement;
  /** Primary container div where Pane A <note-editor> is mounted */
  editorHostEl: HTMLElement;
  /** Secondary container div where Pane B <note-editor> is mounted */
  secondaryEditorHostEl?: HTMLElement;
  /** Toast notification container */
  toastHostEl: HTMLElement;
  updateState: (state: PaneViewState) => void;
  showToast: (options: ToastOptions) => void;
  destroy: () => void;
}

export interface CleanupHandle {
  add: (fn: () => void, label?: string) => void;
  addDom: (el: Element | null | undefined, label?: string) => void;
  addListener: (
    target: EventTarget,
    event: string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => void;
  addObserver: (observer: { disconnect: () => void }, label?: string) => void;
  runAll: () => void;
  size: () => number;
}

export interface SelectionViewportRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PdfLinkPosition {
  pageIndex: number;
  rects?: number[][];
}

export interface PdfLinkAnnotation {
  attachmentURI: string;
  position: PdfLinkPosition;
  pageLabel?: string;
  citationItem?: { uris: string[] };
}

export interface PdfLinkTarget {
  mode: "selection" | "pdf";
  /** Short UI label, e.g. "链接选中原文 · p.775" or "链接当前 PDF · 第 4 页" */
  label: string;
  pageLabel?: string;
  annotation: PdfLinkAnnotation;
}

export interface NoteLinkPopoverHandle {
  show: (rect: SelectionViewportRect, target: PdfLinkTarget, onLink: () => Promise<void>) => void;
  showActions?: (rect: SelectionViewportRect, actions: PopoverAction[]) => void;
  hide: () => void;
  destroy: () => void;
}

export interface NoteSelectionOptions {
  /** Hold Alt while selecting to accumulate multiple note excerpts */
  append?: boolean;
  /** Exact raw selected plain text (without Markdown heading/list prefixes) for PDF linking */
  rawSelectedText?: string;
  /** Selection bounding rect translated into the parent chrome window's client coordinates */
  viewportRect?: SelectionViewportRect | null;
  /** Suppress PDF link popover when selection touches protected/rich/multi-block nodes or native Zotero popups */
  suppressPdfLink?: boolean;
}

export interface MathEditSession {
  token: string;
  noteKey: StableItemKey;
  latex: string;
  displayMode: boolean;
  canChangeDisplayMode: boolean;
}

export interface CustomCodeGrammar {
  id: string;
  name: string;
  aliases?: string[];
  caseInsensitive?: boolean;
  keywords?: string[];
  types?: string[];
  builtins?: string[];
  literals?: string[];
  lineComment?: string;
  blockComment?: [string, string];
  strings?: string[];
  completions?: string[];
  rules?: Array<{ scope: string; pattern: string }>;
}

export interface CodeLanguageOption {
  id: string;
  name: string;
  aliases: string[];
  custom?: boolean;
}

export interface CodeCompletionItem {
  label: string;
  insertText?: string;
  kind: "keyword" | "type" | "builtin" | "snippet" | "identifier";
  detail?: string;
}

export interface CodeEditSession {
  token: string;
  noteKey: StableItemKey;
  code: string;
  language: string;
}

export interface CodePaletteCallbacks {
  onInsertCode: (code: string, language: string) => Promise<boolean>;
  onReplaceCode?: (token: string, code: string, language: string) => Promise<boolean>;
  onCancelEdit?: (token: string) => void;
}

export interface CodePaletteHandle {
  toggle: (anchorRect?: DOMRect | null) => void;
  open: (anchorRect?: DOMRect | null, initialLanguage?: string) => void;
  openEdit: (session: CodeEditSession, anchorRect?: DOMRect | null) => void;
  close: () => void;
  isOpen: () => boolean;
  syncConfig: (opts: { defaultLanguage?: string; autocomplete?: boolean }) => void;
  destroy: () => void;
}

export interface ImageEditSession {
  token: string;
  noteKey: StableItemKey;
  bytes: Uint8Array;
  mime: string;
}

export type ImageShapeKind =
  | "line"
  | "arrow"
  | "double-arrow"
  | "elbow-arrow"
  | "rect"
  | "round-rect"
  | "ellipse"
  | "triangle"
  | "diamond"
  | "highlight"
  | "callout"
  | "brace-left"
  | "brace-right"
  | "block-arrow"
  | "freehand";

export type ImageDashStyle = "solid" | "dashed" | "dotted";

export interface ImageObjectStyle {
  stroke: string;
  fill: string | null;
  strokeWidth: number;
  dash: ImageDashStyle;
  opacity: number;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  textColor?: string;
  textAlign?: "left" | "center" | "right";
}

export interface ImageSceneObjectBase {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  style: ImageObjectStyle;
}

export interface ImageShapeObject extends ImageSceneObjectBase {
  kind: "shape";
  shape: ImageShapeKind;
  /** For line/arrow/elbow-arrow: endpoints in scene coords; for freehand: simplified polyline */
  points?: Array<{ x: number; y: number }>;
}

export interface ImageTextObject extends ImageSceneObjectBase {
  kind: "text";
  text: string;
  autoWidth?: boolean;
}

export interface ImageFormulaObject extends ImageSceneObjectBase {
  kind: "formula";
  latex: string;
}

export type ImageSceneObject = ImageShapeObject | ImageTextObject | ImageFormulaObject;

export interface ImageScene {
  version: 1;
  width: number;
  height: number;
  originalMime: string;
  objects: ImageSceneObject[];
}

export interface ImageStudioCallbacks {
  onCommit: (token: string, pngBytes: Uint8Array) => Promise<boolean>;
  onCancel: (token: string) => void;
}

export interface ImageStudioHandle {
  open: (session: ImageEditSession, anchorRect?: DOMRect | null) => Promise<void>;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

export interface EditorMountOptions {
  doc: Document;
  hostEl: HTMLElement;
  noteItem: any;
  tabID: string;
  readOnly?: boolean;
  paneId?: PaneId;
  onNoteSelectionChange?: (selectedText: string | null, options?: NoteSelectionOptions) => void;
  onOpenMathPalette?: (anchorRect?: DOMRect | null) => void;
  onEditMathFormula?: (session: MathEditSession, anchorRect?: DOMRect | null) => void;
  onOpenCodePalette?: (anchorRect?: DOMRect | null) => void;
  onEditCodeBlock?: (session: CodeEditSession, anchorRect?: DOMRect | null) => void;
  onEditImage?: (session: ImageEditSession, anchorRect?: DOMRect | null) => void;
  onClickNoteLink?: (event: NoteLinkClickEvent) => void;
  onFocusPane?: () => void;
  forceRemount?: boolean;
}

export interface MathSymbolItem {
  glyph: string;
  label: string;
  latex: string;
}

export interface MathSymbolGroup {
  id: string;
  label: string;
  items: MathSymbolItem[];
}

export interface MathTemplateItem {
  preview: string;
  label: string;
  template: string;
  preferDisplay?: boolean;
}

export interface MathStructureCategory {
  id: string;
  label: string;
  badge: string;
  items: MathTemplateItem[];
}

export interface MathPaletteCallbacks {
  onInsertFormula: (latex: string, displayMode: boolean) => Promise<boolean>;
  onReplaceFormula?: (token: string, latex: string, displayMode: boolean) => Promise<boolean>;
  onCancelEdit?: (token: string) => void;
  onInsertNativeBlank: () => Promise<boolean>;
}

export interface FloatRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MathPaletteHandle {
  toggle: (anchorRect?: DOMRect | null) => void;
  open: (anchorRect?: DOMRect | null) => void;
  openEdit: (session: MathEditSession, anchorRect?: DOMRect | null) => void;
  close: () => void;
  isOpen: () => boolean;
  setDefaultDisplayMode: (displayMode: boolean) => void;
  destroy: () => void;
}

export interface EditorBridgeHandle {
  mountNote: (opts: EditorMountOptions) => Promise<void>;
  setTabID: (tabID: string) => void;
  getActiveNoteItem: () => any | null;
  getActiveNoteStableKey: () => StableItemKey | null;
  insertHtml: (
    html: string,
    contentHash: string,
    targetStableKey?: StableItemKey
  ) => Promise<InsertResult>;
  insertMath: () => Promise<boolean>;
  insertMathFormula: (
    latex: string,
    displayMode: boolean,
    targetStableKey?: StableItemKey
  ) => Promise<InsertResult>;
  replaceMathFormula: (
    token: string,
    latex: string,
    displayMode: boolean
  ) => Promise<InsertResult>;
  cancelMathEdit: (token?: string) => void;
  insertCodeBlock: (
    code: string,
    language: string,
    targetStableKey?: StableItemKey
  ) => Promise<InsertResult>;
  replaceCodeBlock: (
    token: string,
    code: string,
    language: string
  ) => Promise<InsertResult>;
  cancelCodeEdit: (token?: string) => void;
  replaceImage: (
    token: string,
    pngBytes: Uint8Array
  ) => Promise<InsertResult>;
  cancelImageEdit: (token?: string) => void;
  linkSelectionToPdf: (
    selectedText: string,
    annotation: PdfLinkAnnotation,
    targetStableKey?: StableItemKey
  ) => Promise<InsertResult>;
  captureSelectionSnapshot: (
    pane: PaneId,
    viewportRect: SelectionViewportRect,
    fallbackText?: string,
    fallbackRawText?: string
  ) => NoteSelectionSnapshot | null;
  applyNoteLink: (
    snapshot: NoteSelectionSnapshot,
    href: string
  ) => Promise<InsertResult>;
  unlinkNoteLink: (
    href: string,
    linkEl?: Element
  ) => Promise<InsertResult>;
  revealAnchor: (
    anchor: NoteAnchor,
    signal?: AbortSignal
  ) => Promise<boolean>;
  setStagedHighlight: (snapshot: NoteSelectionSnapshot | null) => void;
  whenReady: (
    expectedKey?: StableItemKey,
    signal?: AbortSignal
  ) => Promise<boolean>;
  getGeneration: () => number;
  hasFocus?: () => boolean;
  isHealthy?: () => boolean;
  saveSync: () => void;
  focus: () => Promise<void>;
  unmount: () => void;
}
