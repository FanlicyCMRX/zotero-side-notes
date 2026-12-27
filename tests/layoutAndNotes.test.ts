import assert from "node:assert/strict";
import { test } from "node:test";
import { getPref, readFloatRect, resetLayoutPrefs, setPref, writeFloatRect } from "../src/prefs";
import { betterNotesMain, listNotes } from "../src/notes/noteResolver";
import { attachReaderToolbarButton } from "../src/pane/readerToolbarButton";

const env = globalThis as any;

test("layout reset restores geometry and preserves bindings and sync preferences", (t) => {
  const old = env.Zotero;
  t.after(() => { env.Zotero = old; });
  const values = new Map();
  env.Zotero = { Prefs: { get: values.get.bind(values), set: values.set.bind(values) } };
  const rect = { x: 10, y: 20, width: 300, height: 400 };
  writeFloatRect(rect);
  assert.deepEqual(readFloatRect(), rect);
  setPref("floating", true);
  setPref("width", 500);
  setPref("bindings", '{"pinMode":true}');
  setPref("enableNoteToAiSync", false);
  resetLayoutPrefs();
  assert.deepEqual(readFloatRect(), { x: 84, y: 72, width: 420, height: 560 });
  assert.equal(getPref("floating"), false);
  assert.equal(getPref("width"), 340);
  assert.equal(getPref("bindings"), '{"pinMode":true}');
  assert.equal(getPref("enableNoteToAiSync"), false);
});

test("missing parent and a workspace note from another library give no automatic target", async (t) => {
  const old = env.Zotero;
  t.after(() => { env.Zotero = old; });
  const note = { libraryID: 2, key: "OTHER", isNote: () => true };
  env.Zotero = {
    getMainWindow: () => ({ Zotero_Tabs: { _tabs: [{ type: "note", data: { itemID: 5 } }] } }),
    Items: { get: () => null, getAsync: async (id: unknown) => id === 5 ? note : [] },
    DB: { columnQueryAsync: async () => [] },
  };
  assert.equal(await betterNotesMain(), note);
  assert.equal(await betterNotesMain(1), null);
  assert.deepEqual(await listNotes({
    libraryID: 1, tabID: "tab", windowType: "main", targetStableKey: "1:A",
    targetItemID: 1, attachmentItemID: 2, editable: true, paperTitle: "A",
  }, { pinMode: false, pinnedNoteStableKey: null, perPaperBindings: {} }), []);
});

test("reader button gets an accessible state and SVG before toolbar append", (t) => {
  const old = env.Zotero;
  t.after(() => { env.Zotero = old; });
  let render: any;
  env.Zotero = { Reader: { registerEventListener: (_: string, fn: unknown) => { render = fn; } } };
  const doc = {
    querySelector: () => null,
    createElementNS: (_: string, tag: string): any => ({
      tag, ownerDocument: doc, isConnected: false, style: {}, dataset: {}, classList: { toggle() {} },
      addEventListener() {}, appendChild() {}, remove() {},
      setAttribute(name: string, value: string) { this[name] = value; },
      replaceChildren(icon: unknown) { this.icon = icon; },
    }),
  };
  const reader = {};
  const toolbar = attachReaderToolbarButton({ reader, document: doc }, () => {}, false);
  let button: any;
  render({ reader, doc, append(btn: any) { button = btn; } });
  assert.equal(button.icon.tag, "svg");
  assert.equal(button["aria-pressed"], "false");
  button.isConnected = true;
  toolbar.sync(true, true);
  assert.equal(button["aria-pressed"], "true");
  toolbar.destroy();
});

function toolbarFixture(t: import("node:test").TestContext) {
  const old = env.Zotero;
  t.after(() => { env.Zotero = old; });
  let moves = 0;
  const insert = (anchor: any, node: any, offset: number) => {
    moves++;
    if (node.parentElement) node.remove();
    node.isConnected = true;
    node.parentElement = anchor.parentElement;
    const siblings = node.parentElement.children;
    siblings.splice(siblings.indexOf(anchor) + offset, 0, node);
  };
  const element = (): any => Object.defineProperty(Object.assign(new EventTarget(), {
    children: [] as any[], style: {}, dataset: {}, isConnected: true,
    classList: {
      classes: new Set<string>(),
      contains(name: string) { return this.classes.has(name); },
      toggle(name: string, force?: boolean) {
        force ??= !this.contains(name);
        if (force) this.classes.add(name);
        else this.classes.delete(name);
        return force;
      },
    },
    setAttribute(this: any, key: string, value: string) { this[key] = value; },
    append(...nodes: any[]) { nodes.forEach(node => this.appendChild(node)); },
    appendChild(node: any) { node.parentElement = this; this.children.push(node); },
    before(node: any) { insert(this, node, 0); },
    after(node: any) { insert(this, node, 1); },
    replaceChildren(...nodes: any[]) { this.children = nodes; },
    contains(node: any) { return this.children.includes(node); },
    remove(this: any) {
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.isConnected = false;
    },
    querySelector: () => null,
  }), "nextElementSibling", {
    get(this: any) {
      const siblings = this.parentElement.children;
      return siblings[siblings.indexOf(this) + 1] ?? null;
    },
  });
  const body = element(), bar = element(), rail = element();
  const start = element(), sidebar = element(), custom = element();
  start.append(sidebar, element());
  start.querySelector = (selector: string) => selector === ".sidebar-toggle" ? sidebar : null;
  rail.closest = (selector: string) => selector === "#tab-bar-container" ? bar : null;
  const rect = { top: 60, height: 500, width: 40 };
  rail.getBoundingClientRect = () => rect;
  const readerDoc = {
    createElementNS: () => Object.assign(element(), { ownerDocument: readerDoc }),
    querySelector(selector: string) {
      if (selector === ".toolbar .start") return start;
      if (selector === ".toolbar .custom-sections") return custom;
      if (selector === '[data-zsn-toolbar-btn="true"]') return readerButton();
      return null;
    },
  };
  const readerButton = () => start.children.find((el: any) => el["data-zsn-toolbar-btn"] === "true");
  const reader = { _iframeWindow: { document: readerDoc } };
  let render: any;
  env.Zotero = { Reader: {
    _readers: [] as unknown[],
    registerEventListener(_: string, fn: unknown) { render = fn; },
    unregisterEventListener(_: string, fn: unknown) { if (render === fn) render = undefined; },
  } };
  const observed = new Map<any, MutationObserverInit>();
  const resizeTargets = new Set<HTMLElement>();
  let notifyResize: () => void;
  let notify: () => void;
  const win = Object.assign(new EventTarget(), {
    reader,
    document: {
      body, createElementNS: element,
      querySelector: (s: string) => s === ".v-tab-container" && bar.contains(rail) ? rail : null,
      getElementById: (id: string) => id === "tab-bar-container" ? bar
        : id === "tabs-deck" ? { getBoundingClientRect: () => rect } : null,
    },
    getComputedStyle: (el: any) => el.style,
    ResizeObserver: class {
      constructor(callback: () => void) { notifyResize = callback; }
      observe(target: HTMLElement) { resizeTargets.add(target); }
      disconnect() { resizeTargets.clear(); }
    },
    MutationObserver: class {
      constructor(callback: () => void) { notify = callback; }
      observe(target: any, options: MutationObserverInit) { observed.set(target, options); }
      disconnect() { observed.clear(); }
    },
  });
  let clicks = 0;
  const toolbar = attachReaderToolbarButton(win, () => { clicks++; }, false);
  t.after(() => toolbar.destroy());
  const handle = body.children.find((el: any) => el.id === "zsn-edge-handle");
  return {
    toolbar, bar, rail, body, handle, win, rect, start, custom, readerButton, observed,
    element, moves: () => moves, resizeTargets, resize: () => notifyResize(),
    clicks: () => clicks, registered: () => !!render,
    open: () => env.Zotero.Reader._readers.push(reader),
    render: () => render({ reader, append: () => assert.fail("unexpected official append") }),
    mutate(target: any, attribute?: string) {
      const options = observed.get(target);
      if (attribute) assert.ok(options?.attributes && options.attributeFilter?.includes(attribute));
      else assert.ok(options?.childList);
      notify();
    },
  };
}

test("vertical slot stays above the library after rail reordering without repeated moves", (t) => {
  const f = toolbarFixture(t);
  const chevron = f.element(), library = f.element(), paper = f.element();
  f.rail.append(chevron, library, paper);
  f.rail.querySelector = (s: string) => s === ".v-library-tab" ? library : null;
  f.bar.append(f.rail);
  f.mutate(f.bar);
  const slot = f.rail.children[1];
  assert.equal(slot.id, "zsn-vtab-toggle-slot");
  const checkPosition = () => {
    assert.equal(f.rail.children.length, 4);
    assert.equal(chevron.nextElementSibling, slot);
    assert.equal(slot.nextElementSibling, library);
    assert.equal(library.nextElementSibling, paper);
  };
  checkPosition();
  paper.after(slot);
  assert.equal(paper.nextElementSibling, slot);
  f.mutate(f.rail);
  checkPosition();
  const moves = f.moves();
  f.mutate(f.rail);
  assert.equal(f.moves(), moves);
});

test("vertical slot tracks rail width independently of note status and releases resize observation", (t) => {
  const f = toolbarFixture(t);
  f.rect.width = 46;
  f.bar.append(f.rail);
  f.toolbar.sync(true, false);
  const slot = f.rail.children[0];
  const status = slot.children[0].children.find((el: any) => el.className === "zsn-vtab-status");
  assert.ok(f.resizeTargets.has(f.rail));
  assert.equal(slot.classList.contains("zsn-vtab-expanded"), false);
  assert.equal(status.textContent, "已收起");

  f.rect.width = 220;
  f.resize();
  assert.equal(slot.classList.contains("zsn-vtab-expanded"), true);
  assert.equal(status.textContent, "已收起");
  f.rect.width = 46;
  f.resize();
  assert.equal(slot.classList.contains("zsn-vtab-expanded"), false);

  f.rect.width = 220;
  f.toolbar.sync(true, true);
  assert.equal(slot.classList.contains("zsn-vtab-expanded"), true);
  assert.equal(status.textContent, "已展开");
  f.toolbar.sync(true, false);
  assert.equal(status.textContent, "已收起");

  f.rect.width = 46;
  for (const name of ["expanded", "hover-expanded"]) {
    f.rail.classList.toggle(name, true);
    f.mutate(f.rail, "class");
    assert.equal(slot.classList.contains("zsn-vtab-expanded"), true);
    f.rail.classList.toggle(name, false);
    f.mutate(f.rail, "class");
    assert.equal(slot.classList.contains("zsn-vtab-expanded"), false);
  }

  f.rail.remove();
  f.mutate(f.bar);
  assert.equal(f.resizeTargets.size, 0);
  f.rail.isConnected = true;
  f.bar.append(f.rail);
  f.rect.width = 96;
  f.mutate(f.bar);
  assert.ok(f.resizeTargets.has(f.rail));
  assert.equal(f.rail.children[0].classList.contains("zsn-vtab-expanded"), true);
  f.toolbar.destroy();
  assert.equal(f.resizeTargets.size, 0);
});

test("late library wrapper anchors the existing slot and supplies its flex order", (t) => {
  const f = toolbarFixture(t);
  const chevron = f.element(), paper = f.element(), wrapper = f.element(), library = f.element();
  f.rail.append(chevron, paper);
  f.bar.append(f.rail);
  f.mutate(f.bar);
  const slot = chevron.nextElementSibling;
  assert.equal(slot.id, "zsn-vtab-toggle-slot");
  f.mutate(f.rail);
  assert.equal(f.moves(), 1);
  wrapper.style.order = "-1";
  wrapper.append(library);
  f.rail.append(wrapper);
  f.rail.querySelector = (s: string) => s === '[data-id="zotero-pane"]' ? library : null;
  f.mutate(f.rail);
  assert.equal(slot.nextElementSibling, wrapper);
  assert.equal(slot.style.order, "-1");
  assert.equal(f.rail.children.length, 4);
  wrapper.style.order = "0";
  f.toolbar.sync(true, false);
  assert.equal(slot.style.order, "");
});

test("native sidebar toggle takes priority over official append and custom sections", (t) => {
  const f = toolbarFixture(t);
  f.render();
  f.render();
  assert.ok(f.readerButton());
  assert.equal(f.start.children[1], f.readerButton());
  assert.equal(f.start.children.length, 3);
  assert.equal(f.custom.children.length, 0);
  f.toolbar.destroy();
  assert.equal(f.start.children.length, 2);
  assert.equal(f.registered(), false);
});

test("edge handle follows collapsed visibility, resize, click and teardown", (t) => {
  const f = toolbarFixture(t);
  assert.equal(f.handle.hidden, true);
  f.toolbar.sync(true, true);
  assert.equal(f.handle.hidden, true);
  f.toolbar.sync(true, false);
  assert.equal(f.handle.hidden, false);
  assert.equal(f.handle.style.top, "130px");
  f.rect.top = -100;
  f.win.dispatchEvent(new Event("resize"));
  assert.equal(f.handle.style.top, "52px");
  for (const type of ["mousedown", "click"]) {
    assert.equal(f.handle.dispatchEvent(new Event(type, { cancelable: true })), false);
  }
  assert.equal(f.clicks(), 1);
  f.toolbar.sync(false, false);
  assert.equal(f.handle.hidden, true);
  f.toolbar.sync(true, false);
  f.bar.append(f.rail);
  f.mutate(f.bar);
  assert.equal(f.handle.hidden, true);
  f.toolbar.destroy();
  assert.equal(f.body.contains(f.handle), false);
  assert.equal(f.rail.children.length, 0);
  assert.equal(f.observed.size, 0);
});

test("rail visibility changes and removal switch open readers live", (t) => {
  const f = toolbarFixture(t);
  f.open();
  f.toolbar.sync(true, false);
  f.bar.append(f.rail);
  f.mutate(f.bar);
  const check = (fallback: boolean) => {
    assert.equal(f.rail.children.length, fallback ? 0 : 1);
    assert.equal(!!f.readerButton(), fallback);
    assert.equal(f.handle.hidden, !fallback);
  };
  check(false);
  f.rail.hidden = true;
  f.mutate(f.rail, "hidden");
  check(true);
  f.rail.hidden = false;
  f.mutate(f.rail, "hidden");
  check(false);
  f.bar.style.display = "none";
  f.mutate(f.bar, "style");
  check(true);
  f.bar.style.display = "";
  f.rect.width = 0;
  f.mutate(f.bar, "style");
  check(true);
  f.rect.width = 40;
  f.mutate(f.rail, "class");
  check(false);
  f.rail.remove();
  f.mutate(f.bar);
  check(true);
});
