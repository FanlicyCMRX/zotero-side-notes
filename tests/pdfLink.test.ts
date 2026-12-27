import test from "node:test";
import assert from "node:assert/strict";
import type { PaperContext, NoteSelectionOptions } from "../src/types";
import { resolvePdfLinkTarget, buildLinkedNoteSpanHtml, collectSelectedTextSegments } from "../src/notes/pdfLinkResolver";
import { EditorBridge } from "../src/notes/editorBridge";
import { attachNoteSelectionSync } from "../src/capture/noteToAiBridge";
import { CleanupManager } from "../src/lifecycle/cleanupManager";

const paper: PaperContext = {
  tabID: "pdf", windowType: "main", attachmentItemID: 2, targetItemID: 1,
  targetStableKey: "1:PAPER", libraryID: 1, paperTitle: "Paper", editable: true,
};
const annotation = {
  attachmentURI: "uri/2", position: { pageIndex: 3 }, pageLabel: "iv",
  citationItem: { uris: ["uri/1"] },
};
const env = globalThis as any;

function readerFixture(t: import("node:test").TestContext) {
  const previous = env.Zotero;
  t.after(() => { env.Zotero = previous; });
  const primary: any = {};
  const internal = {
    _primaryView: primary, _secondaryView: { _currentPageIndex: 12 }, _lastViewPrimary: true,
    _state: {
      primaryViewStats: { pageIndex: 3, pageLabel: " iv " },
      secondaryViewStats: { pageIndex: 8, pageLabel: "" },
    },
  };
  const reader = { _internalReader: internal, _tabID: paper.tabID };
  env.Zotero = {
    Items: { get: (id: number) => id === 1 || id === 2 ? { id } : null },
    URI: { getItemURI: (item: any) => "uri/" + item.id },
    Reader: { getByTabID: (id: string) => id === paper.tabID ? reader : null },
  };
  return { internal, primary, reader };
}

test("PDFView _selectionRanges and primaryViewSelectionPopup capture live PDF passages", t => {
  const { internal, primary } = readerFixture(t);
  let synced = 0;
  const rects = [[12, 34, 56, 78], [12, 80, 90, 96]];
  primary._nativeTextSelection = { hasSelection: () => true, syncNow: () => { synced++; return true; } };
  primary._selectionRanges = [{ collapsed: false, position: { pageIndex: 2, rects } }];
  primary._getAnnotationFromSelectionRanges = (ranges: any[], type: string) => {
    assert.equal(ranges, primary._selectionRanges);
    assert.equal(type, "highlight");
    return { position: { pageIndex: 2, rects }, pageLabel: "775", color: "#ffd400" };
  };
  const fromRanges = resolvePdfLinkTarget({}, paper);
  assert.equal(synced, 1);
  assert.deepEqual(fromRanges, {
    mode: "selection", label: "链接选中原文 · p.775", pageLabel: "775",
    annotation: {
      attachmentURI: "uri/2", position: { pageIndex: 2, rects }, pageLabel: "775",
      citationItem: { uris: ["uri/1"] },
    },
  });

  // Fallback to Reader state primaryViewSelectionPopup when _selectionRanges is absent
  delete primary._selectionRanges;
  (internal._state as any).primaryViewSelectionPopup = {
    annotation: { position: { pageIndex: 4, rects: [[1, 2, 3, 4]] }, pageLabel: "777" },
  };
  const fromPopup = resolvePdfLinkTarget({}, paper);
  assert.equal(fromPopup?.mode, "selection");
  assert.equal(fromPopup?.label, "链接选中原文 · p.777");
  assert.deepEqual(fromPopup?.annotation.position, { pageIndex: 4, rects: [[1, 2, 3, 4]] });

  // Fallback to PDFView _annotations array for an existing selected annotation
  delete (internal._state as any).primaryViewSelectionPopup;
  primary._selectedAnnotationIDs = ["ann-1"];
  primary._annotations = [{ id: "ann-1", position: { pageIndex: 6, rects: [[5, 6, 7, 8]] }, pageLabel: "779" }];
  const fromPdfAnn = resolvePdfLinkTarget({}, paper);
  assert.equal(fromPdfAnn?.mode, "selection");
  assert.equal(fromPdfAnn?.label, "链接选中原文 · p.779");
  assert.deepEqual(fromPdfAnn?.annotation.position, { pageIndex: 6, rects: [[5, 6, 7, 8]] });
});

test("live PDF text takes priority and copies only plain coordinates and citation", t => {
  const { primary } = readerFixture(t);
  const rects = [[1, 2, 3, 4], [5, 6, 7, 8]];
  primary._getAnnotationFromTextSelection = (kind: string) => {
    assert.equal(kind, "highlight");
    return { position: { pageIndex: 3, rects, rotation: 90 }, pageLabel: " iv ", color: "yellow" };
  };
  primary._selectedAnnotationIDs = ["old"];
  primary._annotationsByID = new Map([["old", { position: { pageIndex: 5 } }]]);
  const result = resolvePdfLinkTarget({}, paper);
  assert.deepEqual(result, {
    mode: "selection", label: "链接选中原文 · p.iv", pageLabel: "iv",
    annotation: { ...annotation, position: { pageIndex: 3, rects } },
  });
  assert.notEqual(result.annotation.position.rects, rects);
  assert.notEqual(result.annotation.position.rects?.[0], rects[0]);
});

test("existing annotation survives missing live range and ignores malformed rects", t => {
  const { primary, reader } = readerFixture(t);
  env.Zotero.Reader = {};
  primary._getAnnotationFromTextSelection = () => { throw Error("no range"); };
  primary._selectedAnnotationIDs = ["a"];
  const position = { pageIndex: 5, rects: [[10, 20, 30, 40]] };
  primary._annotationsByID = new Map([["a", { position }]]);
  const standalone = { ...paper, targetItemID: 2 };
  assert.deepEqual(resolvePdfLinkTarget({ reader }, standalone), {
    mode: "selection", label: "链接选中原文 · p.6", pageLabel: "6",
    annotation: { attachmentURI: "uri/2", position, pageLabel: "6" },
  });
  position.rects[0].pop();
  const fallback = resolvePdfLinkTarget({ reader }, standalone);
  assert.equal(fallback?.mode, "pdf");
  assert.deepEqual(fallback?.annotation.position, { pageIndex: 3 });
});

test("page link follows the active split and validates fallback indices", t => {
  const { internal, reader } = readerFixture(t);
  env.Zotero.Reader = { _readers: [reader] };
  const resolve = () => resolvePdfLinkTarget({}, paper);
  assert.deepEqual(resolve(), { mode: "pdf", label: "链接当前 PDF · 第 iv 页", pageLabel: "iv", annotation });
  internal._lastViewPrimary = false;
  assert.deepEqual(resolve()?.annotation.position, { pageIndex: 8 });
  assert.equal(resolve()?.pageLabel, "9");
  internal._state.secondaryViewStats.pageIndex = -1;
  assert.equal(resolve()?.annotation.position.pageIndex, 12);
  internal._secondaryView._currentPageIndex = 1.5;
  assert.equal(resolve(), null);
  internal._secondaryView._currentPageIndex = 0;
  assert.equal(resolve()?.annotation.position.pageIndex, 0);
});

test("page-only selections require an explicit current page", t => {
  const { primary, internal } = readerFixture(t);
  primary._selectionRanges = [{ position: { pageIndex: 5 } }];
  internal._state.primaryViewStats = { pageIndex: 0, pageLabel: "" };
  const result = resolvePdfLinkTarget({}, paper);
  assert.equal(result?.mode, "pdf");
  assert.deepEqual(result?.annotation.position, { pageIndex: 0 });
  delete (internal._state as any).primaryViewStats;
  assert.equal(resolvePdfLinkTarget({}, paper), null);
});

test("missing, unrelated or detached readers cannot supply a PDF target", t => {
  const { reader } = readerFixture(t);
  reader._tabID = "other";
  assert.equal(resolvePdfLinkTarget({}, paper), null);
  delete env.Zotero.Reader;
  assert.equal(resolvePdfLinkTarget({}, paper), null);
  assert.equal(resolvePdfLinkTarget({ reader }, paper), null);
  assert.equal(resolvePdfLinkTarget({ reader: { ...reader, itemID: 2 } }, paper)?.mode, "pdf");
  assert.equal(resolvePdfLinkTarget({ get reader() { throw Error("detached"); } }, paper), null);
});

test("missing paper, attachment or URI yields no link", t => {
  readerFixture(t);
  assert.equal(resolvePdfLinkTarget({}, null), null);
  assert.equal(resolvePdfLinkTarget({}, { ...paper, attachmentItemID: 99 }), null);
  delete env.Zotero.URI;
  assert.equal(resolvePdfLinkTarget({}, paper), null);
});

test("native underline-annotation HTML preserves whitespace and encodes an uncolored annotation", () => {
  const colored = { ...annotation, color: "#ff0" };
  const single = buildLinkedNoteSpanHtml(' &<>" ', colored);
  const encoded = encodeURIComponent(JSON.stringify(annotation));
  assert.equal(single, `<p><span class="underline" data-annotation="${encoded}"> &amp;&lt;&gt;&quot; </span></p>`);
  assert.deepEqual(JSON.parse(decodeURIComponent(single.split('"')[3])), annotation);
  // Multi-line / multi-bullet selections link each non-empty line cleanly
  const multi = buildLinkedNoteSpanHtml("line1\r\nline2\nline3", colored);
  assert.equal(
    multi,
    `<p><span class="underline" data-annotation="${encoded}">line1</span></p>` +
    `<p><span class="underline" data-annotation="${encoded}">line2</span></p>` +
    `<p><span class="underline" data-annotation="${encoded}">line3</span></p>`
  );
  assert.equal(colored.color, "#ff0");
  assert.equal(buildLinkedNoteSpanHtml(" \n ", annotation), "");
  assert.equal(buildLinkedNoteSpanHtml("x", { ...annotation, attachmentURI: "" }), "");
});

test("collectSelectedTextSegments splits multi-bullet selection per text node and skips protected nodes", () => {
  const makeEl = (tag: string, children: any[], protectedTag = false) => {
    const el: any = {
      nodeType: 1, tag, childNodes: children,
      matches: (sel: string) => protectedTag && sel.includes(tag),
      closest: (sel: string) => protectedTag && sel.includes(tag) ? el : null,
    };
    for (const c of children) c.parentElement = el;
    return el;
  };
  const makeText = (value: string): any => ({ nodeType: 3, nodeValue: value, isConnected: true, childNodes: [] });
  const t1 = makeText("在数据处理中将更多物理学原理纳入算法");
  const t2 = makeText("利用物理学增强的人工神经网络");
  const tSkip = makeText("code-skip");
  const t3 = makeText("这些网络采用了电阻式开关材料");
  const root = makeEl("ul", [
    makeEl("li", [makeEl("p", [t1])]),
    makeEl("li", [makeEl("p", [t2, makeEl("code", [tSkip], true)])]),
    makeEl("li", [makeEl("p", [t3])]),
  ]);
  const range: any = {
    commonAncestorContainer: root,
    startContainer: t1, startOffset: 12,
    endContainer: t3, endOffset: 7,
    intersectsNode: () => true,
  };
  const segs = collectSelectedTextSegments(range, {} as Document);
  assert.deepEqual(segs.map(s => ({ text: s.text, start: s.start, end: s.end })), [
    { text: "原理纳入算法", start: 12, end: 18 },
    { text: "利用物理学增强的人工神经网络", start: 0, end: 14 },
    { text: "这些网络采用了", start: 0, end: 7 },
  ]);
});

async function linkBulletSelection(protectedCount = 0) {
  const bridge = new EditorBridge();
  const key = "1:NOTE";
  const ops: Array<{ sel: string; html: string }> = [];
  let currentSub = "";
  let selectionEvents = 0;

  const makeText = (value: string): any => ({ nodeType: 3, nodeValue: value, isConnected: true, childNodes: [] });
  const t1 = makeText("利用物理学增强的人工神经网络");
  const t2 = makeText("这些网络采用了电阻式开关材料");
  for (const node of [t1, t2].slice(0, protectedCount)) {
    node.parentElement = { closest: (s: string) => s.includes("[data-annotation]") ? {} : null };
  }
  const root: any = { nodeType: 1, childNodes: [t1, t2] };
  const initialRange: any = {
    commonAncestorContainer: root,
    startContainer: t1, startOffset: 3,
    endContainer: t2, endOffset: 7,
    intersectsNode: () => true,
  };
  let activeRange = initialRange;
  const sel = {
    rangeCount: 1,
    isCollapsed: false,
    getRangeAt: () => activeRange,
    removeAllRanges() { currentSub = ""; },
    addRange(r: any) {
      activeRange = r;
      currentSub = `${r.startContainer.nodeValue.slice(r.startOffset, r.endOffset)}`;
    },
  };
  const iframeDoc = Object.assign(new EventTarget(), {
    querySelector: () => ({ focus() {} }),
    createEvent(kind: string) {
      assert.equal(kind, "Event");
      return Object.assign(new Event("selectionchange"), {
        initEvent(type: string, bubbles: boolean, cancelable: boolean) {
          assert.deepEqual([type, bubbles, cancelable], ["selectionchange", false, false]);
        },
      });
    },
    createRange() {
      return {
        startContainer: null as any, startOffset: 0, endContainer: null as any, endOffset: 0,
        setStart(n: any, o: number) { this.startContainer = n; this.startOffset = o; },
        setEnd(n: any, o: number) { this.endContainer = n; this.endOffset = o; },
      };
    },
  });
  iframeDoc.addEventListener("selectionchange", () => selectionEvents++);
  const iframeWin = {
    document: iframeDoc, getSelection: () => sel,
    Event: class { constructor() { throw new Error("XrayWrapper access denied"); } },
  };
  const item = { id: 3, libraryID: 1, key: "NOTE", isNote: () => true, isEditable: () => true };
  const instance = {
    _item: item,
    _iframeWindow: iframeWin,
    focus() {},
    _postMessage: (msg: any) => ops.push({ sel: currentSub, html: msg.html }),
  };
  const editor = { setAttribute() {}, remove() {}, getCurrentInstance: () => instance };
  await bridge.mountNote({
    doc: { createXULElement: () => editor } as any, hostEl: { appendChild() {} } as any,
    noteItem: item, tabID: paper.tabID,
  });

  const res = await bridge.linkSelectionToPdf("ignored", annotation, key);
  bridge.unmount();
  return { res, ops, selectionEvents, activeRange, t2 };
}

test("multi-bullet link dispatches document events and inserts in reverse order under XrayWrapper", async () => {
  const { res, ops, selectionEvents } = await linkBulletSelection();
  assert.equal(res.ok, true);
  assert.equal(selectionEvents, 2);
  // Reverse order: Bullet 2 first, then Bullet 1 — never merges the two bullets!
  assert.deepEqual(ops.map(o => o.sel), ["这些网络采用了", "理学增强的人工神经网络"]);
  assert.equal(ops[0]!.html, buildLinkedNoteSpanHtml("这些网络采用了", annotation));
  assert.equal(ops[1]!.html, buildLinkedNoteSpanHtml("理学增强的人工神经网络", annotation));
});

test("one remaining segment is isolated before insertion to preserve the existing annotation", async () => {
  const { res, ops, selectionEvents, activeRange, t2 } = await linkBulletSelection(1);
  assert.equal(res.ok, true);
  assert.equal(selectionEvents, 1);
  assert.equal(activeRange.startContainer, t2);
  assert.equal(activeRange.endContainer, t2);
  assert.deepEqual(ops, [{ sel: "这些网络采用了", html: buildLinkedNoteSpanHtml("这些网络采用了", annotation) }]);
});

test("fully annotated live selection never falls back to raw HTML replacement", async () => {
  const { res, ops } = await linkBulletSelection(2);
  assert.equal(res.ok, false);
  assert.equal(res.message, "当前选区无可链接的普通文字");
  assert.deepEqual(ops, []);
});

test("links replace the mounted selection repeatedly and never append to a note", async () => {
  const bridge = new EditorBridge();
  const key = "1:NOTE";
  const messages: unknown[] = [];
  let focused = 0;
  let editable = true;
  const item = { id: 3, libraryID: 1, key: "NOTE", isNote: () => true, isEditable: () => editable };
  const instance = { _item: item, focus: () => focused++, _postMessage: (msg: unknown) => messages.push(msg) };
  let mounted = true;
  const editor = { setAttribute() {}, remove() {}, getCurrentInstance: () => mounted ? instance : null };
  await bridge.mountNote({
    doc: { createXULElement: () => editor } as any, hostEl: { appendChild() {} } as any,
    noteItem: item, tabID: paper.tabID,
  });
  const link = () => bridge.linkSelectionToPdf("summary", annotation, key);
  assert.equal((await bridge.linkSelectionToPdf(" ", annotation)).message, "请先在笔记中选中要链接的文字");
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await link(), {
      ok: true, method: "editor-postmessage", noteStableKey: key, message: "已链接原文",
    });
  }
  const post = { action: "insertHTML", html: buildLinkedNoteSpanHtml("summary", annotation) };
  assert.deepEqual(messages, [post, post]);
  assert.equal(focused, 2);
  editable = false;
  assert.equal((await link()).message, "笔记不可编辑");
  editable = true;
  mounted = false;
  assert.equal((await link()).message, "编辑器暂不可用");
  bridge.unmount();
  assert.equal((await link()).ok, false);
  assert.equal(messages.length, 2);
});

test("same note text can be selected again with updated chrome coordinates", () => {
  const el = { nodeType: 1, closest: (s: string): any => s.includes(".primary-editor") ? el : null };
  const range = {
    startContainer: el, endContainer: el, commonAncestorContainer: el,
    cloneRange() { return this; }, cloneContents: () => " text ", toString: () => " text ",
    getBoundingClientRect: () => ({ left: 1, top: 2, right: 11, bottom: 7, width: 10, height: 5 }),
  };
  const doc = Object.assign(new EventTarget(), {
    createElementNS: () => ({
      innerHTML: " text ", append() {}, querySelector: () => null, querySelectorAll: () => [],
    }),
  });
  let top = 220;
  let flush = () => {};
  const win = Object.assign(new EventTarget(), {
    // Simulate cross-compartment Zotero note-editor iframe where frameElement is null
    frameElement: null,
    getSelection: () => ({ rangeCount: 1, getRangeAt: () => range }),
    setTimeout(fn: () => void) { flush = fn; return 1; }, clearTimeout() {},
  });
  const cleanup = new CleanupManager();
  const seen: Array<NoteSelectionOptions | undefined> = [];
  attachNoteSelectionSync(win as any, doc as any, cleanup, (_, opts) => seen.push(opts), () => ({ left: 100, top }));
  win.dispatchEvent(new Event("mouseup"));
  flush();
  assert.deepEqual(seen[0], {
    suppressPdfLink: false,
    rawSelectedText: " text ",
    viewportRect: { left: 101, top: 222, right: 111, bottom: 227, width: 10, height: 5 },
  });
  top = 240;
  win.dispatchEvent(new Event("scroll"));
  assert.equal(seen.length, 1);
  win.dispatchEvent(new Event("mouseup"));
  flush();
  assert.equal(seen[1]?.viewportRect?.top, 242);
  cleanup.runAll();
});
