import test from "node:test";
import assert from "node:assert/strict";
import { CleanupManager } from "../src/lifecycle/cleanupManager";
import { EditorBridge, prepareCaretInsertHtml } from "../src/notes/editorBridge";
import { clearAllPrefs, getPref, readBindings, setPref, writeBindings } from "../src/prefs";
import { PREF_BRANCH } from "../src/types";
import { getEventListeners } from "node:events";
import { cloneRangePreservingMath } from "../src/capture/selectionCapture";
import { extractCleanTextWithMath } from "../src/capture/contentConverter";
import { attachAiSelectionPopover } from "../src/capture/aiSelectionPopover";
import { attachNoteContextTray, attachNoteSelectionSync } from "../src/capture/noteToAiBridge";
import { extractNoteSnippet, listAllLibraryNotes } from "../src/notes/noteResolver";
import { formatNoteTime, groupNotesByFolder, matchesNoteQuery, partitionFolderGroups } from "../src/ui/paneView";

function createFakeEl(tag: string) {
  const classes = new Set<string>();
  const children: any[] = [];
  const attrs = new Map<string, string>();
  const el: any = Object.assign(new EventTarget(), {
    tagName: tag.toUpperCase(),
    id: "",
    hidden: false,
    title: "",
    textContent: "",
    value: "",
    dataset: {} as Record<string, string>,
    parentElement: null as any,
    children,
    classList: {
      add: (...cs: string[]) => cs.forEach((c) => classes.add(c)),
      remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
      toggle: (c: string, force?: boolean) => {
        const next = force ?? !classes.has(c);
        if (next) classes.add(c); else classes.delete(c);
        return next;
      },
      contains: (c: string) => classes.has(c),
    },
    setAttribute(k: string, v: string) { attrs.set(k, v); if (k === "id") this.id = v; },
    getAttribute(k: string) { return attrs.get(k) ?? null; },
    getClientRects() { return this.hidden ? [] : [{ width: 100, height: 24 }]; },
    appendChild(child: any) {
      child.parentElement = this;
      children.push(child);
      return child;
    },
    append(...nodes: any[]) { nodes.forEach((n) => this.appendChild(n)); },
    before(node: any) {
      if (!this.parentElement || node === this) return;
      node.remove();
      this.parentElement.insertBefore(node, this);
    },
    insertBefore(node: any, ref: any) {
      node.parentElement = this;
      const idx = children.indexOf(ref);
      if (idx >= 0) children.splice(idx, 0, node); else children.push(node);
      return node;
    },
    replaceChildren(...nodes: any[]) {
      for (const c of children) c.parentElement = null;
      children.length = 0;
      nodes.forEach((n) => this.appendChild(n));
    },
    remove() {
      if (!this.parentElement) return;
      const arr = this.parentElement.children;
      const idx = arr.indexOf(this);
      if (idx >= 0) arr.splice(idx, 1);
      this.parentElement = null;
    },
    closest(sel: string) {
      let cur: any = this;
      while (cur) {
        if (sel.split(",").some((part) => {
          const s = part.trim();
          if (s.startsWith("#")) return cur.id === s.slice(1);
          if (s.startsWith(".")) return cur.classList.contains(s.slice(1));
          return cur.tagName.toLowerCase() === s.toLowerCase();
        })) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel: string): any {
      for (const child of children) {
        if (sel.startsWith(".") && child.classList.contains(sel.slice(1))) return child;
        if (sel.startsWith("#") && child.id === sel.slice(1)) return child;
        const found = child.querySelector(sel);
        if (found) return found;
      }
      return null;
    },
  });
  Object.defineProperties(el, {
    className: {
      get: () => [...classes].join(" "),
      set: (v: string) => { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    },
    isConnected: { get: () => Boolean(el.parentElement) },
  });
  return el;
}

test("note context tray mounts live card, accumulates with Alt, merges on Enter, and cleans up", () => {
  const pane = createFakeEl("div");
  pane.id = "zotero-context-pane";
  const gptPanel = createFakeEl("div");
  gptPanel.id = "gpt-side-panel";
  const area = createFakeEl("div");
  area.id = "input-area-container";
  const inputWrap = createFakeEl("div");
  const textarea = createFakeEl("textarea");
  textarea.id = "question";
  inputWrap.appendChild(textarea);
  area.appendChild(inputWrap);
  gptPanel.appendChild(area);
  pane.appendChild(gptPanel);

  const inputEvents: boolean[] = [];
  textarea.addEventListener("input", (e: Event) => inputEvents.push(e.bubbles));

  const doc: any = {
    activeElement: null,
    createElementNS: (_ns: string, tag: string) => createFakeEl(tag),
    getElementById: (id: string) => (id === "zotero-context-pane" ? pane : null),
    querySelector: (sel: string) => (sel.includes("textarea#question") ? textarea : null),
  };
  const win = { document: doc, Event, getComputedStyle: () => ({ visibility: "visible" }) };

  const tray = attachNoteContextTray(win);
  tray.setLiveSelection("公式 $E=mc^2$");
  assert.equal(area.children.length, 2);
  assert.equal(area.children[0].id, "zsn-note-context-tray");
  assert.equal(area.children[0].querySelector(".zsn-ctx-header").hidden, true);

  // Moving focus into #gpt-side-panel preserves the live card even when selection collapses
  doc.activeElement = textarea;
  tray.setLiveSelection(null);
  assert.equal(area.children.length, 2);

  // Deselecting while focus is outside #gpt-side-panel removes the unlocked card
  doc.activeElement = null;
  tray.setLiveSelection(null);
  assert.equal(area.children.length, 1);

  // Alt+highlight accumulates multiple locked snippets and shows multi-item header
  tray.setLiveSelection("第一段结论", { append: true });
  tray.setLiveSelection("第二段公式 $x^2$", { append: true });
  assert.equal(area.children.length, 2);
  assert.equal(area.children[0].querySelector(".zsn-ctx-header").hidden, false);
  assert.equal(area.children[0].querySelector(".zsn-ctx-count").textContent, "笔记 · 2 项");

  // Pressing Enter in textarea merges both snippets and clears the tray
  textarea.value = "对比这两段";
  const enterEv = Object.assign(new Event("keydown"), { key: "Enter" });
  Object.defineProperty(enterEv, "target", { value: textarea });
  pane.dispatchEvent(enterEv);
  assert.match(textarea.value, /^对比这两段[\s\S]*\*\*笔记片段 1\*\*：\n> 第一段结论[\s\S]*\*\*笔记片段 2\*\*：\n> 第二段公式 \$x\^2\$/);
  assert.deepEqual(inputEvents, [true]);
  assert.equal(area.children.length, 1);

  tray.destroy();
  assert.equal(getEventListeners(pane, "keydown").length, 0);
  assert.equal(getEventListeners(pane, "click").length, 0);
});

test("partial KaTeX drag expands both cloned boundaries and retains the source annotation", () => {
  const katex = { className: "katex" };
  const glyph = { nodeType: 3, parentElement: { className: "katex-html",
    closest: (selector: string) => selector.includes(".katex,") ? katex : null } };
  const rect = { top: 100 };
  let start: unknown, end: unknown;
  const clone = {
    startContainer: glyph, endContainer: glyph,
    setStartBefore(node: unknown) { start = node; },
    setEndAfter(node: unknown) { end = node; },
    cloneContents() {
      assert.equal(start, katex);
      assert.equal(end, katex);
      return '<span class="katex"><span class="katex-mathml"><math><semantics>' +
        '<annotation encoding="application/x-tex">x^2</annotation></semantics></math></span>' +
        '<span class="katex-html">x²</span></span>';
    },
    toString: () => "x²"
  };
  const range = { cloneRange: () => clone, getBoundingClientRect: () => rect } as unknown as Range;
  const doc = { createElementNS: () => ({
    innerHTML: "", append(html: string) { this.innerHTML = html; },
    querySelectorAll: () => [], querySelector: () => null
  }) } as unknown as Document;
  const result = cloneRangePreservingMath(range, doc);
  assert.match(result.html, /<annotation encoding="application\/x-tex">x\^2<\/annotation>/);
  assert.equal(result.rect, rect);
  assert.equal(extractCleanTextWithMath(result.html, result.text), "$x^2$");
});

test("both popovers release DOM, debounce timers and event listeners", () => {
  const mounted = new Set<EventTarget>();
  const nodes: EventTarget[] = [];
  const create = () => {
    const node = Object.assign(new EventTarget(), {
      setAttribute() {}, appendChild() {}, contains: () => false,
      remove(this: EventTarget) { mounted.delete(this); }
    });
    nodes.push(node);
    return node;
  };
  const root = { appendChild(node: EventTarget) { mounted.add(node); } };
  const pane = create();
  const document = Object.assign(create(), { head: root, body: root, createElement: create,
    createElementNS: create, getElementById: () => pane });
  const timers = new Set<number>();
  const win = Object.assign(create(), { document,
    setTimeout() { const id = timers.size + 1; timers.add(id); return id; },
    clearTimeout(id: number) { timers.delete(id); }
  });
  const cleanup = new CleanupManager();
  cleanup.add(attachAiSelectionPopover(win, async () => true).destroy);
  attachNoteSelectionSync(win as unknown as Window, document as unknown as Document,
    cleanup, () => {});
  pane.dispatchEvent(new Event("mouseup"));
  document.dispatchEvent(new Event("keyup"));
  assert.equal(timers.size, 2);
  assert.equal(mounted.size, 1);
  cleanup.runAll();
  assert.equal(mounted.size, 0);
  assert.equal(timers.size, 0);
  for (const node of nodes) {
    for (const type of ["mousedown","mouseup","keydown","keyup","click","selectionchange","scroll","resize","blur"])
      assert.equal(getEventListeners(node, type).length, 0, type);
  }
});

test("note selection sync emits null on deselection and clears AI context card", () => {
  let collapsed = false;
  const fakeEditor = {
    nodeType: 1,
    closest: (sel: string) => (sel.includes(".primary-editor") ? fakeEditor : null),
  };
  const fakeRange = {
    startContainer: fakeEditor,
    endContainer: fakeEditor,
    commonAncestorContainer: fakeEditor,
    cloneRange() { return this; },
    cloneContents() { return "selected text"; },
    toString() { return "selected text"; },
  };
  const div = {
    innerHTML: "<p>selected text</p>",
    append() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
  const doc = Object.assign(new EventTarget(), {
    createElementNS: () => div,
    getSelection: () => ({
      rangeCount: collapsed ? 0 : 1,
      isCollapsed: collapsed,
      getRangeAt: () => fakeRange,
    }),
  });
  let pendingFn: (() => void) | null = null;
  const flush = () => { const fn = pendingFn; pendingFn = null; fn?.(); };
  const win = Object.assign(new EventTarget(), {
    document: doc,
    getSelection: doc.getSelection,
    setTimeout(fn: () => void) { pendingFn = fn; return 1; },
    clearTimeout() { pendingFn = null; },
  });
  const seen: Array<{ text: string | null; append: boolean }> = [];
  const cleanup = new CleanupManager();
  attachNoteSelectionSync(
    win as unknown as Window,
    doc as unknown as Document,
    cleanup,
    (text, opts) => seen.push({ text, append: Boolean(opts?.append) })
  );
  doc.dispatchEvent(new Event("mousedown"));
  doc.dispatchEvent(new Event("selectionchange"));
  flush();
  assert.deepEqual(seen, []);
  win.dispatchEvent(new Event("mouseup"));
  flush();
  collapsed = true;
  doc.dispatchEvent(new Event("selectionchange"));
  flush();
  // Hold Alt + mouseup to accumulate an excerpt
  collapsed = false;
  doc.dispatchEvent(Object.assign(new Event("mousedown"), { altKey: true }));
  win.dispatchEvent(Object.assign(new Event("mouseup"), { altKey: true }));
  flush();
  assert.deepEqual(seen, [
    { text: "selected text", append: false },
    { text: null, append: false },
    { text: "selected text", append: true },
  ]);
  cleanup.runAll();
});

test("LIFO teardown isolates errors and removes listeners, nodes and observers once", () => {
  const manager = new CleanupManager();
  const calls: string[] = [];
  const target = new EventTarget();
  manager.addListener(target, "click", () => calls.push("click"));
  manager.addDom({ remove: () => calls.push("remove") } as unknown as Element);
  manager.add(() => { throw Error("expected"); });
  manager.addObserver({ disconnect: () => calls.push("disconnect") });
  target.dispatchEvent(new Event("click"));
  assert.equal(manager.size(), 4);
  manager.runAll();
  manager.runAll();
  target.dispatchEvent(new Event("click"));
  assert.deepEqual(calls, ["click", "disconnect", "remove"]);
  assert.equal(manager.size(), 0);
});

async function mount(instance: any, editable = true) {
  const calls: string[] = [];
  let content = '<div data-schema-version="9"><p>old</p></div>';
  const item = {
    libraryID: 1, key: "ABCD2345", id: 7, isNote: () => true, isEditable: () => editable,
    getNote: () => content, setNote: (next: string) => { content = next; },
    saveTx: async () => { calls.push("saveTx"); }
  };
  const editor = {
    setAttribute() {},
    getCurrentInstance: instance ? () => instance : undefined,
    saveSync: () => calls.push("saveSync"), destroy: () => calls.push("destroy"),
    remove: () => calls.push("remove")
  };
  const bridge = new EditorBridge();
  await bridge.mountNote({ noteItem: item, tabID: "tab1",
    doc: { createXULElement: () => editor } as unknown as Document,
    hostEl: { appendChild() {} } as unknown as HTMLElement });
  return { bridge, calls, item };
}

test("math focuses before dispatching Zotero's context menu command and respects read-only notes", async () => {
  const events: unknown[] = [];
  const instance = {
    focus: () => events.push("focus"),
    _postMessage: (message: unknown) => events.push(message)
  };
  const { bridge } = await mount(instance);
  assert.equal(bridge.isReadOnly(), false);
  assert.equal(await bridge.insertMath(), true);
  bridge.unmount();
  const readOnly = await mount(instance, false);
  assert.equal(readOnly.bridge.isReadOnly(), true);
  assert.equal(await readOnly.bridge.insertMath(), false);
  readOnly.bridge.unmount();
  assert.deepEqual(events, ["focus", { action: "contextMenuAction", ctxAction: "insertMath", pos: 0 }]);
});

test("companion iframe hides Better Notes toggle and removes style and shortcuts on unmount", async () => {
  const attributes = new Map<string, string>();
  const children = new Set<unknown>();
  const style = {
    textContent: "",
    setAttribute(name: string, value: string) { attributes.set(name, value); },
    remove() { children.delete(this); }
  };
  const frame = Object.assign(new EventTarget(), {
    document: {
      createElement(tag: string) { assert.equal(tag, "style"); return style; },
      head: { appendChild(node: unknown) { children.add(node); } }
    }
  });
  const messages: unknown[] = [];
  const { bridge } = await mount({ _iframeWindow: frame, focus() {},
    _postMessage: (message: unknown) => messages.push(message) });
  assert.ok(children.has(style));
  assert.equal(attributes.get("data-zsn-hide-bn-toggle"), "true");
  assert.match(style.textContent, /\.bn-toggle-left-pane\s*\{\s*display:\s*none\s*!important;/);
  const shortcut = (alt: boolean) => frame.dispatchEvent(Object.assign(
    new Event("keydown", { cancelable: true }),
    { key: "m", altKey: alt, ctrlKey: !alt, shiftKey: !alt }
  ));
  assert.equal(shortcut(true), false);
  assert.equal(shortcut(false), false);
  assert.equal(messages.length, 2);
  bridge.unmount();
  assert.equal(children.size, 0);
  assert.equal(shortcut(true), true);
  assert.equal(shortcut(false), true);
});

function mathToolbarFixture() {
  const body = createFakeEl("body");
  const parent = body.appendChild(createFakeEl("div"));
  const observed = new Map<any, MutationObserverInit>();
  let notify: () => void;
  const makeToolbar = () => {
    const toolbar = createFakeEl("div");
    toolbar.className = "editor-toolbar";
    toolbar.prepend = (node: any) => toolbar.insertBefore(node, toolbar.children[0]);
    Object.defineProperty(toolbar, "firstElementChild", { get: () => toolbar.children[0] });
    const descendants = () => toolbar.children.flatMap((el: any) => [el, ...el.children]);
    toolbar.querySelector = (selector: string) => selector === '[data-zsn-editor-math-btn="true"]'
      ? descendants().find((el: any) => el.getAttribute("data-zsn-editor-math-btn") === "true")
      : toolbar.children.find((el: any) => selector.split(", ").includes("." + el.className)) ?? null;
    parent.replaceChildren(toolbar);
    return toolbar;
  };
  const frame = Object.assign(new EventTarget(), {
    document: {
      body, head: createFakeEl("head"),
      querySelector: (selector: string) => selector.split(",").map(s => body.querySelector(s.trim())).find(Boolean),
      createElement(tag: string) {
        const el = Object.assign(createFakeEl(tag), { style: {} });
        return Object.defineProperty(el, "nextElementSibling", {
          get() {
            const siblings = el.parentElement?.children;
            return siblings?.[siblings.indexOf(el) + 1] ?? null;
          },
        });
      },
      createElementNS: (_: string, tag: string) => createFakeEl(tag),
    },
    MutationObserver: class {
      constructor(fn: () => void) { notify = fn; }
      observe(target: any, options: MutationObserverInit) { observed.set(target, options); }
      disconnect() { observed.clear(); }
    },
  });
  const instance = { _iframeWindow: frame };
  const editor = Object.assign(createFakeEl("note-editor"), {
    ownerDocument: { defaultView: { MutationObserver: frame.MutationObserver } },
    _iframe: { contentWindow: frame, getBoundingClientRect: () => ({ left: 125, top: 64 }) },
    getCurrentInstance: () => instance,
    saveSync() {},
  });
  const bridge = new EditorBridge();
  const opened: unknown[] = [];
  const options = {
    doc: { createXULElement: () => editor } as unknown as Document,
    hostEl: createFakeEl("div"), tabID: "tab",
    noteItem: { id: 123, isEditable: () => true },
    onOpenMathPalette: (rect?: DOMRect | null) => { opened.push(rect); },
  };
  return {
    bridge, body, parent, observed, opened, makeToolbar, frame, editor, options,
    mount: (readOnly = false) => bridge.mountNote({ ...options, readOnly }),
    mutate(target: any) {
      assert.ok(observed.get(target)?.childList);
      notify();
    },
  };
}

function nativeMathToolbar(f: ReturnType<typeof mathToolbarFixture>) {
  const toolbar = f.makeToolbar();
  toolbar.className = "toolbar";
  toolbar.setAttribute("role", "toolbar");
  const [start, middle, end] = ["start", "middle", "end"].map(name => {
    const group = toolbar.appendChild(createFakeEl("div"));
    group.className = name;
    Object.defineProperty(group, "lastElementChild", { get: () => group.children.at(-1) });
    return group;
  });
  start.appendChild(createFakeEl("button")).className = "bn-menu";
  const citation = middle.appendChild(createFakeEl("button"));
  const search = middle.appendChild(createFakeEl("button"));
  middle.appendChild(createFakeEl("button")).hidden = true;
  return { toolbar, start, middle, end, citation, search };
}

test("native Sigma stays between Citation and Search across middle group rerenders", async () => {
  const f = mathToolbarFixture();
  const { toolbar, start, middle, end, citation, search } = nativeMathToolbar(f);
  await f.mount();
  const math = toolbar.querySelector('[data-zsn-editor-math-btn="true"]');
  assert.ok(math);
  assert.equal(math.className, "toolbar-button zsn-editor-math-btn");
  assert.equal(math.style.marginInlineStart, undefined);
  assert.equal(math.parentElement, middle);
  assert.equal(middle.children[0], citation);
  assert.equal(middle.children[1], math);
  assert.equal(math.nextElementSibling, search);
  assert.equal(start.children.length, 1);
  assert.equal(end.children.length, 0);
  assert.equal(f.observed.has(start), false);
  assert.equal(f.observed.size, 3);
  const svg = math.children[0];
  assert.equal(svg.getAttribute("width"), "20");
  assert.equal(svg.getAttribute("height"), "20");
  assert.equal(svg.getAttribute("viewBox"), "0 0 20 20");
  assert.equal(svg.children[0].getAttribute("d"), "M15.2 5.2V3.2H4.8L10.6 10L4.8 16.8H15.2V14.8");
  assert.equal(svg.children[0].getAttribute("stroke-width"), "1.45");
  const css = f.frame.document.head.children[0].textContent;
  assert.match(css, /flex-wrap: nowrap !important/);
  assert.match(css, /@media \(max-width: 380px\)/);
  f.mutate(middle);
  assert.equal(middle.children.length, 4);
  middle.replaceChildren(citation);
  f.mutate(middle);
  assert.equal(middle.lastElementChild, math);
  middle.appendChild(search);
  f.mutate(middle);
  assert.equal(math.nextElementSibling, search);
  await f.mount(true);
  assert.equal(math.hidden, true);
  await f.mount(false);
  assert.equal(math.hidden, false);
  const replacement = nativeMathToolbar(f);
  f.mutate(f.parent);
  assert.equal(f.observed.has(middle), false);
  assert.equal(math.parentElement, replacement.middle);
  assert.equal(math.nextElementSibling, replacement.search);
  f.bridge.unmount();
  assert.equal(math.parentElement, null);
});

test("narrow toolbar keeps native dropdowns intact and places math and code before Search", async t => {
  const f = mathToolbarFixture();
  t.after(() => f.bridge.unmount());
  const { middle, end, citation, search } = nativeMathToolbar(f);
  const hidden = middle.lastElementChild;
  const button = () => {
    const el = createFakeEl("button");
    el.className = "toolbar-button";
    return el;
  };
  const text = middle.insertBefore(createFakeEl("div"), citation);
  text.className = "dropdown text-dropdown";
  const trigger = text.appendChild(button());
  const popup = text.appendChild(createFakeEl("div"));
  popup.className = "popup";
  const item = popup.appendChild(button());
  const bold = middle.insertBefore(button(), citation);
  citation.className = "toolbar-button";
  search.className = "toolbar-button search";
  const more = end.appendChild(createFakeEl("div"));
  more.className = "dropdown more-dropdown";
  const moreTrigger = more.appendChild(button());

  await f.bridge.mountNote({ ...f.options, onOpenCodePalette: () => {} });
  const math = middle.querySelector(".zsn-editor-math-btn");
  const code = middle.querySelector(".zsn-editor-code-btn");
  assert.ok(math && code);
  const checkPlacement = () => {
    assert.deepEqual(middle.children, [text, bold, citation, math, code, search, hidden]);
    assert.deepEqual(text.children, [trigger, popup]);
    assert.deepEqual(popup.children, [item]);
    assert.deepEqual(end.children, [more]);
    assert.deepEqual(more.children, [moreTrigger]);
  };
  checkPlacement();
  const insert = t.mock.method(middle, "insertBefore");
  f.mutate(middle);
  assert.equal(insert.mock.callCount(), 0, "a stable toolbar must not trigger another childList mutation");
  checkPlacement();

  const css: string = f.frame.document.head.children[0].textContent;
  // Inspect individual selectors, including grouped rules inside media queries.
  const rules = (source: string) => [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .flatMap(([, selectors, body]) => selectors.split(",").map(s => ({
      selector: s.trim().replace(/\s+/g, " ").replace(/\s*>\s*/g, " > "),
      body,
    })));
  const all = rules(css);
  for (const target of [".toolbar", ".toolbar > .middle"]) {
    assert.ok(all.some(({ selector, body }) => selector === target && /overflow\s*:\s*visible\b/.test(body)), target);
  }
  for (const { selector, body } of all) {
    if (/\.(?:toolbar|middle)(?:\[[^\]]+\])?$/.test(selector)) {
      assert.doesNotMatch(body, /overflow(?:-x)?\s*:\s*(?:auto|hidden)\b/i, selector);
    }
    if (selector.includes(".toolbar-button")) {
      assert.match(selector, /^\.toolbar(?:\[role="toolbar"\])? > \.(?:start|middle|end) > (?:\.dropdown > )?\.toolbar-button\b/);
    }
    if (selector.includes(".toolbar") && /\bsvg\b/.test(selector)) {
      // Zotero's 20x20 Aa icon has no viewBox. Resizing its viewport crops the glyph.
      assert.doesNotMatch(body, /(?:^|;)\s*(?:width|height)\s*:/i, selector);
    }
  }
  const media = css.matchAll(/@media\s*\(max-width:\s*(\d+)px\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g);
  const ultra = [...media].filter(([, width]) => Number(width) <= 280).flatMap(([, , body]) => rules(body));
  for (const target of [
    ".toolbar > .middle > .toolbar-button",
    ".toolbar > .middle > .dropdown > .toolbar-button",
    ".toolbar > .end > .dropdown > .toolbar-button",
  ]) {
    assert.ok(ultra.some(({ selector }) => selector === target), target);
    assert.ok(ultra.some(({ selector, body }) =>
      selector === target + " svg" && /transform\s*:\s*scale\(/.test(body)), target);
  }
});

test("unprivileged iframe MutationObserver failure never blocks note selection sync or math button", async () => {
  const f = mathToolbarFixture();
  const toolbar = f.makeToolbar();
  toolbar.className = "toolbar";
  toolbar.setAttribute("role", "toolbar");
  const start = toolbar.appendChild(createFakeEl("div"));
  start.className = "start";
  // Simulate Firefox Gecko XrayWrapper throwing on new iframeWin.MutationObserver(chromeCallback)
  let selectionAttached = false;
  const docTarget = new EventTarget();
  Object.assign(f.frame.document as any, {
    addEventListener(type: string, fn: any, opts: any) {
      if (type === "selectionchange") selectionAttached = true;
      return docTarget.addEventListener(type, fn, opts);
    },
    removeEventListener(type: string, fn: any, opts: any) {
      return docTarget.removeEventListener(type, fn, opts);
    },
  });
  let chromeObserverUsed = false;
  f.editor.ownerDocument = {
    defaultView: {
      MutationObserver: class {
        constructor() { chromeObserverUsed = true; }
        observe() {}
        disconnect() {}
      },
    },
  };
  (f.frame as any).MutationObserver = class {
    constructor() { throw new Error("Permission denied to pass object to exported function"); }
    observe() {}
    disconnect() {}
  };
  await f.bridge.mountNote({
    ...f.options,
    onNoteSelectionChange: () => {},
  });
  await Promise.resolve();
  assert.equal(selectionAttached, true);
  assert.equal(chromeObserverUsed, true);
  assert.ok(toolbar.querySelector('[data-zsn-editor-math-btn="true"]'));
  f.bridge.unmount();
});

test("middle math button preserves caret and translates its rect", async () => {
  const f = mathToolbarFixture();
  const { toolbar, middle, search } = nativeMathToolbar(f);
  await f.mount();
  const button = toolbar.querySelector('[data-zsn-editor-math-btn="true"]');
  assert.ok(button);
  assert.equal(button.nextElementSibling, search);
  assert.equal(button.children[0].tagName, "SVG");
  button.getBoundingClientRect = () => ({ left: 12, top: 8, right: 40, bottom: 36, width: 28, height: 28 });
  assert.equal(button.dispatchEvent(new Event("mousedown", { cancelable: true })), false);
  assert.equal(button.dispatchEvent(new Event("click", { cancelable: true })), false);
  assert.deepEqual(f.opened, [{ left: 137, top: 72, right: 165, bottom: 100, width: 28, height: 28 }]);
  f.mutate(middle);
  assert.equal(middle.children.length, 4);
  f.bridge.unmount();
  assert.equal(button.parentElement, null);
  assert.equal(f.observed.size, 0);
  button.dispatchEvent(new Event("click"));
  assert.equal(f.opened.length, 1);
});

test("late native toolbar prepends math, resyncs read-only and recovers from React replacement", async () => {
  const f = mathToolbarFixture();
  await f.mount();
  assert.equal(f.observed.get(f.body)?.subtree, true);
  const toolbar = f.makeToolbar();
  toolbar.appendChild(createFakeEl("button"));
  f.mutate(f.body);
  assert.equal(f.observed.has(f.body), false);
  assert.ok([...f.observed.values()].every(options => !options.subtree));
  const button = toolbar.firstElementChild;
  assert.equal(button.getAttribute("data-zsn-editor-math-btn"), "true");
  await f.mount(true);
  assert.equal(button.hidden, true);
  await f.mount(false);
  assert.equal(button.hidden, false);
  toolbar.replaceChildren();
  f.mutate(toolbar);
  assert.equal(toolbar.firstElementChild, button);
  const replacement = f.makeToolbar();
  f.mutate(f.parent);
  assert.equal(replacement.firstElementChild, button);
  assert.equal(f.observed.has(toolbar), false);
  f.mutate(replacement);
  assert.equal(replacement.children.length, 1);
  f.bridge.unmount();
  assert.equal(replacement.children.length, 0);
});

test("native editor is the sole writer and repeated captures are skipped", async () => {
  const messages: unknown[] = [];
  const { bridge, calls } = await mount({ _initPromise: Promise.resolve(),
    _postMessage: (message: unknown) => messages.push(message) });
  const html = "<p>native</p>";
  assert.equal((await bridge.insertHtml(html, "native")).method, "editor-postmessage");
  assert.equal((await bridge.insertHtml(html, "native")).method, "duplicate-skipped");
  assert.deepEqual(messages, [{ action: "insertHTML", html }]);
  bridge.unmount();
  assert.deepEqual(calls, ["saveSync", "destroy", "remove"]);
});

test("AI capture inserts at the last caret without pos:null and guards non-paragraph block edges", async () => {
  assert.equal(prepareCaretInsertHtml("hello <strong>world</strong>"), "<p>hello <strong>world</strong></p>");
  assert.equal(prepareCaretInsertHtml('<span class="math">$x^2$</span>'), '<p><span class="math">$x^2$</span></p>');
  assert.equal(prepareCaretInsertHtml('<a href="https://example.com" title="a>b">link</a>'), '<p><a href="https://example.com" title="a>b">link</a></p>');
  assert.equal(prepareCaretInsertHtml("<p>one</p><p>two</p>"), "<p>one</p><p>two</p>");
  assert.equal(prepareCaretInsertHtml("<h2>Title</h2><p>Body</p>"), "<p></p><h2>Title</h2><p>Body</p>");
  assert.equal(prepareCaretInsertHtml("<p>Intro</p><ul><li>A</li></ul>"), "<p>Intro</p><ul><li>A</li></ul><p></p>");
  assert.equal(prepareCaretInsertHtml("<ul><li>A</li><li>B</li></ul>"), "<p></p><ul><li>A</li><li>B</li></ul><p></p>");
  assert.equal(prepareCaretInsertHtml('<pre class="math">$$E=mc^2$$</pre>'), '<p></p><pre class="math">$$E=mc^2$$</pre><p></p>');
  assert.equal(prepareCaretInsertHtml("<pre><code>const x = 1;</code></pre>"), "<p></p><pre><code>const x = 1;</code></pre><p></p>");
  assert.equal(prepareCaretInsertHtml("<blockquote><p>quote</p></blockquote>"), "<p></p><blockquote><p>quote</p></blockquote><p></p>");
  assert.equal(prepareCaretInsertHtml("<table><tbody><tr><td>1</td></tr></tbody></table>"), "<p></p><table><tbody><tr><td>1</td></tr></tbody></table><p></p>");
  assert.equal(prepareCaretInsertHtml("<hr>"), "<p></p><hr><p></p>");
  assert.equal(prepareCaretInsertHtml("<div>hello</div>"), "<div>hello</div>");
  assert.equal(prepareCaretInsertHtml("<div><h2>Title</h2><p>Body</p></div>"), "<p></p><div><h2>Title</h2><p>Body</p></div>");
  assert.equal(prepareCaretInsertHtml('Intro <pre class="math">$$x$$</pre>'), 'Intro <pre class="math">$$x$$</pre><p></p>');

  const messages: Array<Record<string, unknown>> = [];
  const { bridge } = await mount({
    _initPromise: Promise.resolve(),
    _postMessage: (message: Record<string, unknown>) => messages.push(message),
  });
  await bridge.insertHtml("selected snippet", "h1");
  await bridge.insertHtml("<h2>AI Summary</h2><ul><li>Point 1</li></ul>", "h2");
  await bridge.insertHtml("<p>Paragraph only</p>", "h3");
  assert.deepEqual(messages, [
    { action: "insertHTML", html: "<p>selected snippet</p>" },
    { action: "insertHTML", html: "<p></p><h2>AI Summary</h2><ul><li>Point 1</li></ul><p></p>" },
    { action: "insertHTML", html: "<p>Paragraph only</p>" },
  ]);
  for (const msg of messages) assert.equal("pos" in msg, false);
  bridge.unmount();
});

test("a mounted editor without an instance blocks fallback writes", async () => {
  const { bridge, calls, item } = await mount(null);
  const old = item.getNote();
  const result = await bridge.insertHtml("<p>new</p>", "unready");
  assert.equal(result.message, "编辑器尚未就绪，请稍后重试");
  assert.equal(result.ok, false);
  assert.equal(item.getNote(), old);
  assert.deepEqual(calls, []);
  bridge.unmount();
});

test("unmounted fallback appends inside schema wrapper and rejects empty existing content", async t => {
  const { bridge, calls, item } = await mount(null);
  const key = bridge.getActiveNoteStableKey()!;
  bridge.unmount();
  calls.length = 0;
  const env = globalThis as any;
  const previous = env.Zotero;
  t.after(() => { env.Zotero = previous; });
  env.Zotero = { Items: { getByLibraryAndKey: () => item } };
  assert.equal((await bridge.insertHtml("<p>new</p>", "fallback", key)).method, "item-fallback");
  assert.match(item.getNote(), /old<\/p>.*new<\/p><\/div>$/s);
  item.setNote("");
  assert.equal((await bridge.insertHtml("<p>new</p>", "empty", key)).ok, false);
  assert.deepEqual(calls, ["saveTx"]);
});

test("unmount while initializing cancels both message and fallback", async () => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  const { bridge, calls } = await mount({ _initPromise: ready,
    _postMessage: () => calls.push("message") });
  const result = bridge.insertHtml("<p>late</p>", "late");
  bridge.unmount();
  release();
  assert.equal((await result).ok, false);
  assert.deepEqual(calls, ["saveSync", "destroy", "remove"]);
});

test("read-only notes reject writes", async () => {
  const { bridge, calls } = await mount(null, false);
  assert.equal((await bridge.insertHtml("<p>new</p>", "readonly")).method, "failed");
  assert.deepEqual(calls, []);
});

test("full-library note query loads all notes with nested Zotero folder grouping and search", async (t) => {
  const env = globalThis as any;
  const { Zotero } = env;
  t.after(() => { env.Zotero = Zotero; });

  const itemsById = new Map<number, any>([
    [101, {
      id: 101, libraryID: 1, key: "NOTE0001", dateModified: "2026-12-25 14:16:00",
      isNote: () => true, isEditable: () => true, deleted: false, inTrash: () => false,
      getNoteTitle: () => "扩散忆阻器研究路线",
      getNote: () => "<h1>扩散忆阻器研究路线</h1><p>结晶度控制</p>",
      getCollections: () => [],
    }],
    [102, {
      id: 102, libraryID: 1, key: "NOTE0002", dateModified: "2026-12-24 09:00:00",
      parentID: 200, parentKey: "PAPER001",
      isNote: () => true, isEditable: () => true, deleted: false, inTrash: () => false,
      getNoteTitle: () => "基于Ag+插层非晶HfO2的非细丝型阻变",
      getNote: () => "<p>基于Ag+插层非晶HfO2的非细丝型阻变</p><p>摘要要点：氧空位调控</p>",
      getCollections: () => [],
    }],
    [103, {
      id: 103, libraryID: 1, key: "NOTE0003", dateModified: "2026-12-23 08:00:00",
      isNote: () => true, isEditable: () => true, deleted: false, inTrash: () => false,
      getNoteTitle: () => "",
      getNote: () => "<p></p>",
      getCollections: () => [10],
    }],
    [200, {
      id: 200, libraryID: 1, key: "PAPER001", deleted: false, inTrash: () => false,
      getField: (f: string) => (f === "title" ? "Neuromorphic Memristor Devices" : ""),
      getCollections: () => [11],
    }],
  ]);

  env.Zotero = {
    Collections: {
      getByLibrary: () => [
        { id: 10, name: "器件层面", parentID: null },
        { id: 11, name: "忆阻器", parentID: 10 },
      ],
    },
    DB: {
      async columnQueryAsync(_sql: string, params: unknown[]) {
        assert.deepEqual(params, [1]);
        return [101, 102, 103];
      },
    },
    Items: {
      async getAsync(ids: number[]) {
        return ids.map((id) => itemsById.get(id)).filter(Boolean);
      },
    },
  };

  const notes = await listAllLibraryNotes(1, "1:PAPER001", "1:NOTE0001");
  assert.equal(notes.length, 3);
  assert.equal(notes[0]!.kind, "better-notes-main");
  assert.equal(notes[0]!.snippet, "结晶度控制");
  assert.deepEqual(notes[0]!.collections, []);
  assert.equal(notes[1]!.kind, "child");
  assert.equal(notes[1]!.parentTitle, "Neuromorphic Memristor Devices");
  assert.equal(notes[1]!.snippet, "摘要要点：氧空位调控");
  assert.deepEqual(notes[1]!.collections, ["器件层面 / 忆阻器"]);
  assert.equal(notes[2]!.title, "未命名笔记");
  assert.equal(notes[2]!.snippet, undefined);
  assert.deepEqual(notes[2]!.collections, ["器件层面"]);

  // Folder grouping: hierarchical clustering (parent before child, same root clustered, 未分类 last)
  const sampleForCluster = [
    { ...notes[0]!, stableKey: "1:A", collections: ["尖峰编码器 / 组内论文"], dateModified: "2026-12-25 10:00:00" },
    { ...notes[0]!, stableKey: "1:B", collections: ["神经形态-类脑计算 / 算法层面"], dateModified: "2026-12-24 10:00:00" },
    { ...notes[0]!, stableKey: "1:C", collections: ["尖峰编码器"], dateModified: "2026-12-20 10:00:00" },
    { ...notes[0]!, stableKey: "1:D", collections: ["神经形态-类脑计算 / 器件层面 / 综述"], dateModified: "2026-12-21 10:00:00" },
    { ...notes[0]!, stableKey: "1:E", collections: ["神经形态-类脑计算 / 器件层面"], dateModified: "2026-12-22 10:00:00" },
    { ...notes[0]!, stableKey: "1:F", collections: [], dateModified: "2026-12-26 10:00:00" },
  ];
  const clustered = groupNotesByFolder(sampleForCluster, ["神经形态-类脑计算 / 器件层面"]);
  assert.deepEqual(clustered.map((g) => g.folder), [
    "神经形态-类脑计算 / 器件层面",
    "神经形态-类脑计算 / 器件层面 / 综述",
    "神经形态-类脑计算 / 算法层面",
    "尖峰编码器",
    "尖峰编码器 / 组内论文",
    "未分类",
  ]);

  const groups = groupNotesByFolder(notes, ["器件层面 / 忆阻器"]);
  assert.deepEqual(groups.map((g) => g.folder), ["器件层面", "器件层面 / 忆阻器", "未分类"]);

  // Default all-collapsed vs single-expand partitioning (remaining collapsed paths stay pinned at top)
  const allCollapsed = partitionFolderGroups(groups, null);
  assert.equal(allCollapsed.expandedGroup, null);
  assert.deepEqual(allCollapsed.collapsedTop.map((g) => g.folder), ["器件层面", "器件层面 / 忆阻器", "未分类"]);

  const oneOpen = partitionFolderGroups(groups, "器件层面 / 忆阻器");
  assert.equal(oneOpen.expandedGroup?.folder, "器件层面 / 忆阻器");
  assert.deepEqual(oneOpen.collapsedTop.map((g) => g.folder), ["器件层面", "未分类"]);

  const switched = partitionFolderGroups(groups, "器件层面");
  assert.equal(switched.expandedGroup?.folder, "器件层面");
  assert.deepEqual(switched.collapsedTop.map((g) => g.folder), ["器件层面 / 忆阻器", "未分类"]);

  // Multi-token search across title, snippet, parent paper title, folder name, and BN hint
  assert.deepEqual(notes.filter((n) => matchesNoteQuery(n, "ag hfo2")).map((n) => n.itemKey), ["NOTE0002"]);
  assert.deepEqual(notes.filter((n) => matchesNoteQuery(n, "氧空位")).map((n) => n.itemKey), ["NOTE0002"]);
  assert.deepEqual(notes.filter((n) => matchesNoteQuery(n, "忆阻器")).map((n) => n.itemKey), ["NOTE0001", "NOTE0002"]);
  assert.deepEqual(notes.filter((n) => matchesNoteQuery(n, "器件层面")).map((n) => n.itemKey), ["NOTE0002", "NOTE0003"]);
  assert.deepEqual(notes.filter((n) => matchesNoteQuery(n, "bn 结晶度")).map((n) => n.itemKey), ["NOTE0001"]);
  assert.equal(notes.filter((n) => matchesNoteQuery(n, "")).length, 3);

  // Native timestamp formatting & snippet extraction (including truncated data-citation-items tag cleanup)
  assert.equal(extractNoteSnippet("<p>标题</p><p>第一行&nbsp;内容</p>", "标题"), "第一行 内容");
  assert.equal(
    extractNoteSnippet('<p>标题</p><div data-citation-items="%5B%7B%22uris%22%3A%5B%22http%3A%2F%2F', "标题"),
    undefined
  );
  const now = new Date(2026, 11, 25, 23, 0, 0);
  const sameDay = new Date(2026, 11, 25, 22, 17, 0).toISOString();
  const prevSat = new Date(2026, 11, 19, 10, 0, 0).toISOString();
  const olderSameYear = new Date(2026, 10, 5, 10, 0, 0).toISOString();
  assert.equal(formatNoteTime(sameDay, now), "22:17");
  assert.equal(formatNoteTime(prevSat, now), "星期六");
  assert.equal(formatNoteTime(olderSameYear, now), "11/5");
});

test("preferences are global only within the plugin branch and uninstall clears that branch", t => {
  const env = globalThis as any;
  const { Zotero, Services } = env;
  t.after(() => { Object.assign(env, { Zotero, Services }); });
  const values = new Map<string, unknown>([["extensions.other.width", 42]]);
  env.Zotero = { Prefs: {
    get(key: string, global: boolean) { assert.equal(global, true); return values.get(key); },
    set(key: string, value: unknown, global: boolean) {
      assert.equal(global, true);
      values.set(key, value);
    }
  } };
  env.Services = { prefs: { deleteBranch(prefix: string) {
    assert.equal(prefix, PREF_BRANCH);
    for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key);
  } } };
  setPref("width", 410);
  assert.equal(getPref("width"), 410);
  setPref("expandedFolder", "器件层面 / 忆阻器");
  assert.equal(getPref("expandedFolder"), "器件层面 / 忆阻器");
  setPref("folderListHeight", 210);
  assert.equal(getPref("folderListHeight"), 210);
  const binding = { pinMode: true, pinnedNoteStableKey: "1:ABCD2345", perPaperBindings: {} };
  writeBindings(binding);
  assert.deepEqual(readBindings(), binding);
  writeBindings({ pinMode: false, pinnedNoteStableKey: null, perPaperBindings: {} });
  assert.equal(readBindings().pinMode, false);
  writeBindings({ pinMode: true, pinnedNoteStableKey: null, perPaperBindings: {} });
  assert.equal(readBindings().pinMode, true);
  clearAllPrefs();
  assert.deepEqual(readBindings(), { pinMode: true, pinnedNoteStableKey: null, perPaperBindings: {} });
  assert.equal(getPref("width"), 340);
  assert.equal(getPref("expandedFolder"), "");
  assert.equal(getPref("folderListHeight"), 0);
  assert.deepEqual([...values], [["extensions.other.width", 42]]);
});

function startupEditor(blank = false) {
  const bridge = new EditorBridge();
  const hostEl = createFakeEl("body").appendChild(createFakeEl("div"));
  const editors: any[] = [];
  const doc: any = {
    createXULElement() {
      const document = Object.assign(new EventTarget(), {
        readyState: "complete",
        querySelector: (selector: string) => !blank && selector === ".ProseMirror" ? {} : null,
        createElement: createFakeEl,
        head: createFakeEl("head"),
      });
      const contentWindow = Object.assign(new EventTarget(), { document });
      const inst = { _iframeWindow: contentWindow, _initPromise: Promise.resolve() };
      const editor = Object.assign(createFakeEl("note-editor"), {
        _iframe: { contentWindow }, _destroyed: false,
        getCurrentInstance: () => inst,
        saveSync() {},
      });
      editors.push(editor);
      return editor;
    },
  };
  const options = { doc, hostEl, tabID: "tab", noteItem: { id: 1, isEditable: () => true } };
  return { bridge, editors, options };
}

test("a reconnected editor with a replaced iframe cannot be reused", async () => {
  const { bridge, editors, options } = startupEditor();
  await bridge.mountNote(options);
  assert.equal(bridge.isHealthy(), true);
  editors[0]._destroyed = false;
  editors[0]._iframe = { contentWindow: {} };
  assert.equal(bridge.isHealthy(), false);
  await bridge.mountNote(options);
  assert.equal(editors.length, 2);
  assert.equal(options.hostEl.children[0], editors[1]);
  assert.equal(bridge.isHealthy(), true);
  bridge.unmount();
});

test("forceRemount replaces a healthy editor once", async () => {
  const { bridge, editors, options } = startupEditor();
  await bridge.mountNote(options);
  assert.equal(bridge.isHealthy(), true);
  await bridge.mountNote({ ...options, forceRemount: true });
  await bridge.mountNote(options);
  assert.equal(editors.length, 2);
  assert.equal(options.hostEl.children[0], editors[1]);
  bridge.unmount();
});

test("a complete iframe without ProseMirror gets only one recovery mount", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { bridge, editors, options } = startupEditor(true);
  await bridge.mountNote(options);
  for (let i = 1; i <= 24; i++) {
    t.mock.timers.tick(50);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(editors.length, i < 8 ? 1 : 2, "tick " + i);
  }
  assert.equal(options.hostEl.children.length, 1);
  bridge.unmount();
});

test("editor bridge reuses live note-editor in place across tab and note switches without reload", async () => {
  const hostEl = createFakeEl("div");
  const styles: any[] = [];
  const iframeDoc = Object.assign(new EventTarget(), {
    head: { appendChild: (s: any) => { styles.push(s); return s; } },
    createElement: (tag: string) => ({
      tagName: tag.toUpperCase(),
      setAttribute() {},
      remove() { const i = styles.indexOf(this); if (i >= 0) styles.splice(i, 1); },
    }),
  });
  const iframeWin = Object.assign(new EventTarget(), {
    document: iframeDoc,
    setTimeout() { return 1; },
    clearTimeout() {},
  });

  let createdCount = 0;
  let savedCount = 0;
  let itemAssignCount = 0;
  let currentInst: any = null;
  let editorEl: any = null;
  const linksContainer = { hidden: false, style: { setProperty() {} } };

  const doc: any = {
    createXULElement() {
      createdCount++;
      let _mode = "edit";
      let _item: any = null;
      const el = Object.assign(createFakeEl("note-editor"), {
        tabID: "",
        viewMode: "",
        _destroyed: false,
        saveSync() { savedCount++; },
        destroy() { this._destroyed = true; },
        querySelector: (sel: string) => (sel === "#links-container" ? linksContainer : null),
        getCurrentInstance: () => currentInst,
      });
      Object.defineProperties(el, {
        mode: {
          get: () => _mode,
          set: (v: string) => { _mode = v; linksContainer.hidden = false; },
        },
        item: {
          get: () => _item,
          set: (v: any) => {
            itemAssignCount++;
            _item = v;
            currentInst = { _item: v, _tabID: el.tabID, _iframeWindow: iframeWin, _destroyed: false };
          },
        },
      });
      editorEl = el;
      return el;
    },
  };

  const note1 = { id: 101, libraryID: 1, key: "NOTE0001", isEditable: () => true };
  const note2 = { id: 102, libraryID: 1, key: "NOTE0002", isEditable: () => true };
  const onSel = () => {};
  const bridge = new EditorBridge();

  // 1) Initial mount creates <note-editor> once and injects iframe style once
  await bridge.mountNote({ doc, hostEl, noteItem: note1, tabID: "tab-a", onNoteSelectionChange: onSel });
  await Promise.resolve();
  assert.equal(createdCount, 1);
  assert.equal(itemAssignCount, 1);
  assert.equal(styles.length, 1);
  assert.equal(linksContainer.hidden, true);

  // 2) Same note on a new paper tab (pinned): zero unmount, zero item reassign, tabID updated
  await bridge.mountNote({ doc, hostEl, noteItem: note1, tabID: "tab-b", onNoteSelectionChange: onSel });
  assert.equal(createdCount, 1);
  assert.equal(itemAssignCount, 1);
  assert.equal(editorEl.tabID, "tab-b");
  assert.equal(currentInst._tabID, "tab-b");

  // 3) Switching to a different note reuses the existing <note-editor> in place without duplicate style/listeners
  await bridge.mountNote({ doc, hostEl, noteItem: note2, tabID: "tab-c", onNoteSelectionChange: onSel });
  await Promise.resolve();
  assert.equal(createdCount, 1);
  assert.equal(savedCount, 1);
  assert.equal(itemAssignCount, 2);
  assert.equal(editorEl.tabID, "tab-c");
  assert.equal(bridge.getActiveNoteStableKey(), "1:NOTE0002");
  assert.equal(linksContainer.hidden, true);
  assert.equal(styles.length, 1);

  const previousStyle = styles[0];
  iframeWin.document = Object.assign(new EventTarget(), {
    head: iframeDoc.head, createElement: iframeDoc.createElement,
  });
  await bridge.mountNote({ doc, hostEl, noteItem: note2, tabID: "tab-d", onNoteSelectionChange: onSel });
  assert.equal(styles.length, 1);
  assert.notEqual(styles[0], previousStyle);
  assert.equal(getEventListeners(iframeDoc, "selectionchange").length, 0);
  assert.equal(getEventListeners(iframeWin.document, "selectionchange").length, 1);

  bridge.unmount();
  assert.equal(styles.length, 0);
});
