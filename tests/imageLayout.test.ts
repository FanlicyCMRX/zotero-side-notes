import assert from "node:assert/strict";
import { test } from "node:test";
import { CleanupManager } from "../src/lifecycle/cleanupManager";
import {
  attachImageLayoutController, computeResizedDimensions, formatTitleWithImageLayout,
  parseImageLayoutFromTitle, syncImageLayoutsInDom, type ResizeHandleDir,
} from "../src/notes/imageLayout";
import { attachImageNodeInteraction, replaceNoteImage, resolveClickedImage, type ImageTarget } from "../src/notes/imageNodeInteraction";

test("layout metadata round-trips all modes and keeps the user's title", () => {
  const title = "Fig. 1 [a]  数据";
  for (const mode of ["inline", "wrap-left", "wrap-right", "block-left", "block-center", "block-right"] as const) {
    const encoded = formatTitleWithImageLayout(title, mode);
    assert.equal(encoded, mode === "block-center" ? title : title + " [zsn:layout=" + mode + "]");
    assert.deepEqual(parseImageLayoutFromTitle(encoded), { layout: mode, cleanTitle: title });
    assert.equal(formatTitleWithImageLayout(encoded, mode), encoded);
    assert.equal(formatTitleWithImageLayout(encoded, "block-center"), title);
  }
  for (const empty of [null, undefined, "", "[zsn:layout=obsolete]"]) {
    assert.deepEqual(parseImageLayoutFromTitle(empty), { layout: "block-center", cleanTitle: "" });
    assert.equal(formatTitleWithImageLayout(empty, "block-center"), null);
    assert.equal(formatTitleWithImageLayout(empty, "inline"), "[zsn:layout=inline]");
  }
  assert.equal(formatTitleWithImageLayout("[zsn:layout=inline] caption [zsn:layout=wrap-left]", "block-right"),
    "caption [zsn:layout=block-right]");
  const spaced = "  Fig. 2   ";
  assert.equal(formatTitleWithImageLayout(formatTitleWithImageLayout(spaced, "inline"), "block-center"), spaced);
});

const start = { startWidth: 200, startHeight: 100, editorWidth: 800 };
test("all eight resize handles respect signs, aspect and dominant corner movement", () => {
  const deltas: [ResizeHandleDir, number, number][] = [
    ["nw", -40, -1], ["n", -100, -20], ["ne", 4, -20], ["e", 40, -100],
    ["se", 40, 2], ["s", 100, 20], ["sw", -4, 20], ["w", -40, 100],
  ];
  for (const [dir, dx, dy] of deltas) {
    assert.deepEqual(computeResizedDimensions({ ...start, dir, dx, dy }), { width: 240, height: 120 }, dir);
    assert.deepEqual(computeResizedDimensions({ ...start, dir, dx: -dx, dy: -dy }), { width: 160, height: 80 }, dir);
  }
});

test("resize limits account for editor, original resolution and height floor", () => {
  const resize = (dx: number, editorWidth = 0, naturalWidth?: number, naturalHeight?: number) =>
    computeResizedDimensions({ ...start, dir: "e", dx, dy: 0, editorWidth, naturalWidth, naturalHeight });
  assert.deepEqual(resize(-999), { width: 36, height: 20 });
  assert.deepEqual(resize(9999), { width: 1600, height: 800 });
  assert.deepEqual(resize(9999, 800, 900), { width: 1200, height: 600 });
  assert.deepEqual(resize(9999, 1900, 900), { width: 1900, height: 950 });
  assert.deepEqual(resize(9999, 800, 3000, 2000), { width: 2400, height: 1600 });
  assert.deepEqual(resize(1.2, 800, 100, 75), { width: 201, height: 151 });
});

// The project uses node:test without a browser DOM. Keep event targets real and
// model just the NodeView hierarchy, geometry and synchronous PM transactions.
function rect(left: number, top: number, width: number, height: number) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}
class ElementStub extends EventTarget {
  parent?: ElementStub;
  children: ElementStub[] = [];
  attrs = new Map<string, string>();
  style = { width: "", left: "", top: "", height: "", clipPath: "" };
  className = "";
  classList = { contains: (name: string) => this.className.split(" ").includes(name) };
  hidden = false;
  textContent = "";
  clientWidth = 840;
  naturalWidth = 1800;
  naturalHeight = 900;
  src = "data:image/png;base64,AQID";
  constructor(public localName: string) { super(); }
  appendChild(el: ElementStub) { el.parent = this; this.children.push(el); return el; }
  add(name: string, tag = "div") {
    const el = this.appendChild(new ElementStub(tag));
    el.className = name;
    return el;
  }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  contains(el?: ElementStub): boolean { return !!el && (el === this || this.contains(el.parent)); }
  getAttribute(name: string) { return this.attrs.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  hasAttribute(name: string) { return this.attrs.has(name); }
  removeAttribute(name: string) { this.attrs.delete(name); }
  matches(selector: string): boolean {
    return selector.split(",").some(part => {
      const path = part.trim().split(/\s+/);
      const s = path.pop()!;
      if (path.length && !this.parent?.closest(path.join(" "))) return false;
      if (s === "img:not(.ProseMirror-separator)") return this.localName === "img" && !this.matches(".ProseMirror-separator");
      if (s === "a[href]") return this.localName === "a" && this.hasAttribute("href");
      if (s.startsWith("[")) return this.hasAttribute(s.slice(1, -1));
      return s.startsWith(".") ? this.classList.contains(s.slice(1)) : this.localName === s;
    });
  }
  closest(s: string): ElementStub | undefined { return this.matches(s) ? this : this.parent?.closest(s); }
  querySelectorAll(s: string): ElementStub[] {
    return this.children.flatMap(c => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]);
  }
  querySelector(s: string) { return this.querySelectorAll(s)[0]; }
  getBoundingClientRect() { return rect(0, 0, 244, 390); }
  click() { this.dispatchEvent(new Event("click")); }
}

function fixture({ width = null, external = false, withStudio = false, denyObservers = false }:
    { width?: number | null; external?: boolean; withStudio?: boolean; denyObservers?: boolean } = {}) {
  const scope = new CleanupManager();
  const body = new ElementStub("body");
  const editor = body.add("ProseMirror");
  const wrapper = editor.add(external ? "external-image" : "regular-image");
  const inner = wrapper.add("resized-wrapper");
  inner.style.width = width ? width + "px" : "";
  const img = inner.add("image").add("", "img");
  let top = 125;
  img.getBoundingClientRect = () => {
    const w = parseFloat(inner.style.width) || 760;
    return rect(25, top, w, w / 2);
  };
  const doc: any = {
    body, querySelector: (s: string) => body.querySelector(s),
    querySelectorAll: (s: string) => body.querySelectorAll(s),
    createElement: (tag: string) => new ElementStub(tag),
    createElementNS: (_ns: string, tag: string) => new ElementStub(tag),
  };
  const attrs = { title: "图 1", width, height: width && width / 2, annotation: { page: 1 }, src: img.src };
  let node = { type: { name: "image" }, attrs, marks: ["link"] };
  const changes: any[] = [];
  const view = {
    editable: true, nodeDOM: () => wrapper, posAtDOM: () => 4,
    state: {
      doc: { nodeAt: (p: number) => p === 4 ? node : null, descendants: (visit: Function) => visit(node, 4) },
      tr: { setNodeMarkup: (pos: number, type: unknown, attrs: any, marks: unknown) => ({ pos, type, attrs, marks }) },
    },
    dispatch(tr: any) {
      changes.push(tr);
      node = { ...node, attrs: tr.attrs };
      if (!external) inner.style.width = tr.attrs.width ? tr.attrs.width + "px" : "";
    },
  };
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  function flush() {
    const jobs = [...frames.values()];
    frames.clear();
    for (const job of jobs) job(0);
  }
  const observers: Observer[] = [];
  class Observer {
    disconnected = false;
    targets = new Set<ElementStub>();
    constructor(public notify: () => void) {
      if (denyObservers) throw Error("Permission denied");
      observers.push(this);
    }
    observe(el: ElementStub) { this.targets.add(el); }
    unobserve(el: ElementStub) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); this.disconnected = true; }
  }
  const win: any = Object.assign(new EventTarget(), {
    document: doc, innerWidth: 820, innerHeight: 510,
    wrappedJSObject: { _currentEditorInstance: { _editorCore: { view } } },
    requestAnimationFrame(fn: FrameRequestCallback) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key: number) { frames.delete(key); },
    getComputedStyle: () => ({ paddingLeft: "20px", paddingRight: "20px" }),
    MutationObserver: Observer, ResizeObserver: Observer,
  });
  const note = { id: 1, isEditable: () => true };
  const inst = { _iframeWindow: win, _item: note };
  const edits: ImageTarget[] = [];
  const opts = {
    iframeWin: win, iframeDoc: doc, scope, getInstance: () => inst, getNote: () => note,
    readOnly: false, isReadOnly: () => opts.readOnly,
  };
  const studio = withStudio && attachImageNodeInteraction({
    ...opts, getFrameRect: () => null, onWarn: assert.fail, onRequestEdit: target => edits.push(target),
  });
  const controller = attachImageLayoutController({
    ...opts, onRequestEditImage: studio ? studio.openEditForImage : undefined,
  });
  function fire(type: string, target = img, props = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    Object.defineProperty(event, "target", { value: target });
    (type === "load" ? editor : win).dispatchEvent(event);
    return event;
  }
  const ui = (name: string) => body.querySelector(".zsn-img-" + name);
  const by = (attr: string, value: string) => body.querySelectorAll("[data-" + attr + "]")
    .find(el => el.getAttribute("data-" + attr) === value)!;
  function open() { fire("click"); ui("layout-trigger").click(); }
  function drag() {
    const handle = by("dir", "e");
    const event = fire("mousedown", handle, { button: 0, clientX: 100, clientY: 25 });
    // EventTarget stubs don't propagate from window capture to the handle.
    if (!event.cancelBubble) handle.dispatchEvent(event);
    assertIntercepted(event, true);
    fire("mousemove", img, { clientX: 120, clientY: 25 });
    fire("mousemove", img, { clientX: 155, clientY: 25 });
  }
  return { scope, controller, win, doc, editor, body, img, inner, wrapper, view, attrs, changes, edits, opts,
    frames, observers, flush, ui, by, fire, open, drag, move: (y: number) => top = y,
    replace: (patch = {}) => { node = { ...node, attrs: { ...node.attrs, ...patch } }; } };
}

const inside = { button: 0, detail: 1, clientX: 75, clientY: 150 };

function wrappedImage() {
  const f = fixture({ width: 300, withStudio: true });
  f.replace({ title: "图 1 [zsn:layout=wrap-left]" });
  f.controller.syncLayouts();
  return { ...f, li: f.editor.add("", "li") };
}

function assertIntercepted(event: Event, expected: boolean) {
  assert.equal(event.defaultPrevented, expected, event.type + " default");
  assert.equal(event.cancelBubble, expected, event.type + " propagation");
}

test("direct image and wrapper hits work without coordinates and take priority over geometry", () => {
  const f = fixture({ external: true });
  const hit = (target: ElementStub, props = {}) =>
    resolveClickedImage(f.doc, { target, ...props } as unknown as MouseEvent);
  for (const target of [f.img, f.inner, f.wrapper, f.inner.add("", "button")]) {
    const result = hit(target);
    assert.equal(result?.direct, true);
    assert.equal(result?.img, f.img);
    assert.equal(result?.wrapper, f.wrapper);
  }
  const bare = f.editor.add("", "img");
  assert.equal(hit(bare, inside)?.img, bare);
  assert.equal(hit(bare)?.wrapper, null);
  assert.equal(hit(f.editor, inside)?.direct, false);
  assert.equal(hit(f.editor, { ...inside, clientX: NaN }), null);
  assert.equal(hit(f.editor), null);
  f.img.className = "ProseMirror-separator";
  assert.equal(hit(f.inner, inside), null);
  assert.equal(hit(f.editor, inside), null);
  f.img.className = "";
  f.img.getBoundingClientRect = () => rect(75, 150, 0, 0);
  assert.equal(hit(f.editor, inside), null);
});

test("overlapping list item selects a float at mousedown, keeps selection on click and releases outside", () => {
  const f = wrappedImage();
  const overlay = f.ui("overlay");
  assertIntercepted(f.fire("mousedown", f.li, inside), true);
  assert.ok(!overlay.hidden);
  assert.equal(f.ui("box").style.width, "300px");
  assertIntercepted(f.fire("click", f.li, inside), true);
  assert.ok(!overlay.hidden);
  f.ui("layout-trigger").click();
  assertIntercepted(f.fire("mousedown", f.img, inside), true);
  assertIntercepted(f.fire("click", f.img, inside), true);
  assert.ok(!f.ui("popover").hidden, "same image keeps its existing controls");
  const outside = { ...inside, clientX: 326 };
  assertIntercepted(f.fire("mousedown", f.li, outside), false);
  assert.ok(overlay.hidden);
  assertIntercepted(f.fire("click", f.li, outside), false);
  assert.ok(overlay.hidden);
  assertIntercepted(f.fire("click", f.li, inside), true);
  assert.ok(!overlay.hidden);
  assert.equal(f.changes.length, 0);
});

test("direct non-floated hits allow native events while wrap-right intercepts wrapper hits", () => {
  const f = fixture();
  for (const type of ["mousedown", "click"]) assertIntercepted(f.fire(type, f.img, inside), false);
  assert.ok(!f.ui("overlay").hidden);
  f.ui("layout-trigger").click();
  f.by("layout", "wrap-right").click();
  f.move(77);
  f.flush();
  assert.equal(f.ui("box").style.top, "77px");
  for (const type of ["mousedown", "click"]) assertIntercepted(f.fire(type, f.inner, inside), true);
  f.controller.dismiss();
  assertIntercepted(f.fire("mousedown", f.img, { ...inside, button: 2 }), false);
  assert.ok(f.ui("overlay").hidden);
});

test("toolbar, popups, overlays and interactive controls over an image keep their own events", () => {
  const f = wrappedImage();
  const overlay = f.ui("overlay");
  const link = f.editor.add("", "a");
  link.setAttribute("href", "#note");
  const linkedImage = link.add("regular-image").add("", "img");
  const controls = [link, linkedImage, ...["button", "input", "select", "textarea"].map(tag => f.editor.add("", tag))];
  for (const cls of ["toolbar", "editor-toolbar", "popup", "popup-container", "zsn-img-overlay",
    "zsn-img-popover", "zsn-code-overlay-bar"]) controls.push(f.editor.add(cls).add("", "span"));
  for (const target of controls) {
    for (const type of ["mousedown", "click", "dblclick"]) {
      assertIntercepted(f.fire(type, target, inside), false);
      assert.ok(overlay.hidden);
    }
  }
  assert.equal(f.edits.length, 0);
});

test("second press through text dismisses selection and double click opens Image Studio once", async () => {
  const f = wrappedImage();
  const twice = { ...inside, detail: 2 };
  f.fire("mousedown", f.li, inside);
  f.fire("click", f.li, inside);
  assert.ok(!f.ui("overlay").hidden);
  assertIntercepted(f.fire("mousedown", f.li, twice), true);
  assert.ok(f.ui("overlay").hidden);
  f.fire("click", f.li, twice);
  assert.ok(f.ui("overlay").hidden);
  assertIntercepted(f.fire("dblclick", f.li, twice), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].node, f.view.state.doc.nodeAt(4));
  assert.ok(f.ui("overlay").hidden);
});

test("read-only notes and noneditable views never capture direct or overlapping image clicks", () => {
  const f = wrappedImage();
  for (const [readOnly, editable] of [[true, true], [false, false]]) {
    f.opts.readOnly = readOnly;
    f.view.editable = editable;
    for (const target of [f.img, f.li]) {
      for (const type of ["mousedown", "click", "dblclick"]) {
        assertIntercepted(f.fire(type, target, inside), false);
        assert.ok(f.ui("overlay").hidden);
      }
    }
  }
  assert.equal(f.edits.length, 0);
});

test("toolbar and viewport clip the overlay without discarding selection or popover state", () => {
  const f = fixture({ width: 300 });
  f.body.add("toolbar").getBoundingClientRect = () => rect(0, 0, 820, 60);
  const overlay = f.ui("overlay");
  f.open();
  function scroll(top: number) {
    f.move(top);
    f.fire("scroll");
    f.flush();
  }
  scroll(-88); // 150px tall, bottom lies at the toolbar's 2px threshold.
  assert.ok(overlay.hidden);
  assert.ok(f.observers[1].targets.has(f.img));
  scroll(-25);
  assert.ok(!overlay.hidden && !f.ui("popover").hidden);
  assert.equal(overlay.style.clipPath, "inset(60px 0 0)");
  assert.ok(parseFloat(f.ui("layout-trigger").style.top) >= 64);
  assert.ok(parseFloat(f.ui("popover").style.top) >= 64);
  scroll(508);
  assert.ok(overlay.hidden);
  scroll(120);
  assert.ok(!overlay.hidden);
  assert.equal(f.ui("box").style.top, "120px");
});

test("late image load restores layout metadata and repaints an initially empty image", () => {
  const f = wrappedImage();
  const loadedRect = f.img.getBoundingClientRect;
  f.img.getBoundingClientRect = () => rect(25, 125, 0, 0);
  f.fire("click");
  assert.ok(f.ui("overlay").hidden);
  f.wrapper.removeAttribute("data-zsn-layout");
  f.img.getBoundingClientRect = loadedRect;
  f.move(96);
  f.fire("load", f.li);
  assert.equal(f.frames.size, 0);
  f.fire("load", f.img);
  f.flush();
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "wrap-left");
  assert.ok(!f.ui("overlay").hidden);
  assert.equal(f.ui("box").style.top, "96px");
  f.scope.runAll();
  f.fire("load", f.img);
  assert.equal(f.frames.size, 0);
});

test("DOM sync mirrors default, fallback, external width and removal without resizing native wrappers", () => {
  const f = fixture();
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "block-center");
  f.replace({ title: "[zsn:layout=inline]", width: 200 });
  f.controller.syncLayouts();
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "inline");
  assert.equal(f.wrapper.getAttribute("data-zsn-has-width"), "true");
  assert.equal(f.inner.style.width, "");
  const g = fixture({ external: true });
  g.replace({ width: 321.7, title: "[zsn:layout=wrap-right]" });
  syncImageLayoutsInDom(g.doc, { state: g.view.state });
  assert.equal(g.wrapper.getAttribute("data-zsn-layout"), "wrap-right");
  assert.equal(g.inner.style.width, "322px");
  for (const width of [null, -1, 0, Infinity, NaN]) {
    g.replace({ width });
    g.controller.syncLayouts();
    assert.equal(g.inner.style.width, "");
    assert.equal(g.wrapper.hasAttribute("data-zsn-has-width"), false);
  }
});

test("selection, viewport bounds, wrap shrink, mode changes and reset preserve PM metadata", t => {
  const f = fixture();
  const env = globalThis as any;
  const previous = env.Components;
  let clones = 0;
  env.Components = { utils: { cloneInto(attrs: any, target: any) {
    assert.equal(target, f.win.wrappedJSObject);
    clones++;
    return structuredClone(attrs);
  } } };
  t.after(() => { if (previous) env.Components = previous; else delete env.Components; });
  const overlay = f.ui("overlay"), pop = f.ui("popover");
  assert.equal(overlay.parent, f.body);
  assert.ok(overlay.hidden && pop.hidden);
  assert.equal(overlay.querySelectorAll(".zsn-img-handle").length, 8);
  assert.equal(overlay.querySelectorAll(".zsn-img-mode-btn").length, 6);
  assert.equal(f.by("action", "edit"), undefined);
  f.open();
  assert.ok(!overlay.hidden && !pop.hidden);
  assert.equal(f.ui("layout-trigger").getAttribute("aria-expanded"), "true");
  assert.equal(f.by("layout", "block-center").getAttribute("aria-pressed"), "true");
  assert.ok(parseFloat(pop.style.left) >= 8 && parseFloat(pop.style.left) + 244 <= 812);
  assert.ok(parseFloat(pop.style.top) >= 8 && parseFloat(pop.style.top) + 390 <= 502);
  f.by("layout", "wrap-left").click();
  assert.deepEqual(f.changes, [{ pos: 4, type: undefined, marks: ["link"],
    attrs: { ...f.attrs, title: "图 1 [zsn:layout=wrap-left]", width: 360, height: 180 } }]);
  assert.equal(clones, 1);
  assert.equal(f.by("layout", "wrap-left").getAttribute("aria-pressed"), "true");
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "wrap-left");
  assert.equal(f.ui("size-meta").textContent, "360 px · 45%");
  f.by("layout", "inline").click();
  assert.equal(f.changes[1].attrs.title, "图 1 [zsn:layout=inline]");
  f.by("action", "reset").click();
  assert.deepEqual(f.changes[2].attrs, f.attrs);
  assert.equal(f.ui("size-meta").textContent, "760 px · 95%");
  f.ui("pop-close").click();
  assert.ok(pop.hidden && !overlay.hidden);
  f.fire("click", f.editor);
  assert.ok(overlay.hidden);
});

test("wrap preserves narrow custom widths and shrinks wide ones", () => {
  for (const [startWidth, expected] of [[200, 200], [576, 576], [577, 360]]) {
    const f = fixture({ width: startWidth });
    f.open();
    f.by("layout", "wrap-right").click();
    assert.equal(f.changes[0].attrs.width, expected);
    assert.equal(f.changes[0].attrs.height, expected / 2);
  }
});

test("selection and presets show read-only width relative to the editor content", () => {
  const f = fixture();
  f.fire("click");
  assert.equal(f.ui("width-input"), undefined);
  assert.equal(f.ui("section-head").querySelector(".zsn-img-pop-label").textContent, "大小缩放");
  const meta = f.ui("size-meta");
  assert.equal(meta.parent, f.ui("section-head"));
  assert.equal(meta.textContent, "760 px · 95%");
  f.ui("layout-trigger").click();
  for (const [key, width] of Object.entries({ 25: 200, 40: 320, 60: 480, 100: 800, natural: 1800 })) {
    f.by("size-preset", key).click();
    assert.equal(f.changes.at(-1).attrs.width, width);
    assert.equal(f.changes.at(-1).attrs.height, width / 2);
    assert.equal(meta.textContent, `${width} px · ${key === "natural" ? 225 : key}%`);
  }
  assert.equal(f.changes.length, 5);
});

test("popover presses preserve editor focus and only a real idle window blur dismisses", () => {
  const f = fixture();
  f.open();
  const pop = f.ui("popover"), overlay = f.ui("overlay");
  f.fire("blur");
  assert.ok(!overlay.hidden, "missing hasFocus is inconclusive");
  f.doc.activeElement = f.editor;
  for (const target of [pop, f.ui("size-meta"), f.by("layout", "inline"), f.by("size-preset", "40")]) {
    assertIntercepted(f.fire("mousedown", target, inside), true);
    f.doc.hasFocus = () => false;
    f.fire("blur");
    assert.ok(!overlay.hidden && !pop.hidden);
    f.fire("mouseup", target);
    f.doc.hasFocus = () => true;
    f.fire("blur");
    f.fire("click", target, inside);
    target.click();
    f.fire("dblclick", target, { ...inside, detail: 2 });
    assert.ok(!overlay.hidden && !pop.hidden);
    assert.equal(f.doc.activeElement, f.editor);
  }
  assert.equal(f.changes.length, 2);
  f.doc.hasFocus = () => false;
  f.doc.activeElement = f.by("size-preset", "40");
  f.fire("blur");
  assert.ok(!overlay.hidden && !pop.hidden);
  f.doc.activeElement = f.editor;
  f.fire("blur");
  assert.ok(overlay.hidden && pop.hidden);
});

test("drag previews in one frame, commits once, and Escape discards the next preview", () => {
  const f = fixture({ width: 300 });
  f.open();
  f.drag();
  f.doc.hasFocus = () => false;
  f.fire("blur");
  assert.equal(f.frames.size, 1);
  assert.equal(f.inner.style.width, "300px");
  f.flush();
  assert.equal(f.ui("box").style.width, "355px");
  assert.equal(f.inner.style.width, "355px");
  assert.match(f.ui("size-badge").textContent, /355 × 178/);
  assert.ok(!f.ui("popover").hidden);
  assert.equal(f.ui("size-meta").textContent, "355 px · 44%");
  assert.equal(f.changes.length, 0);
  f.fire("mouseup");
  assert.equal(f.changes.length, 1);
  assert.equal(f.changes[0].attrs.width, 355);
  assert.equal(f.ui("size-meta").textContent, "355 px · 44%");
  assert.ok(f.ui("size-badge").hidden);
  f.drag();
  f.flush();
  f.fire("keydown", f.img, { key: "Escape" });
  f.fire("mouseup");
  assert.equal(f.changes.length, 1);
  assert.equal(f.inner.style.width, "355px");
  assert.ok(f.ui("overlay").hidden);
});

test("release before repaint uses the final pointer and stale release rolls back the painted width", () => {
  const f = fixture({ width: 300 });
  f.fire("click");
  f.drag();
  f.fire("mouseup", f.img, { clientX: 160, clientY: 25 });
  f.flush();
  assert.equal(f.changes.length, 1);
  assert.equal(f.changes[0].attrs.width, 360);
  assert.equal(f.ui("size-meta").textContent, "360 px · 45%");
  f.drag();
  f.flush();
  f.replace();
  f.fire("mouseup", f.img, { clientX: 170, clientY: 25 });
  assert.equal(f.inner.style.width, "360px");
  assert.equal(f.changes.length, 1);
});

test("denied observers keep input sync and viewport listeners operational", () => {
  const f = fixture({ denyObservers: true });
  f.replace({ title: "[zsn:layout=block-right]" });
  f.fire("input");
  f.flush();
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "block-right");
  f.fire("click");
  f.move(66);
  f.fire("resize");
  f.flush();
  assert.equal(f.ui("box").style.top, "66px");
  f.scope.runAll();
});

test("read-only, separator images, stale node and permission changes prevent writes", () => {
  const f = fixture();
  f.img.className = "ProseMirror-separator";
  f.fire("click");
  assert.ok(f.ui("overlay").hidden);
  f.img.className = "";
  f.opts.readOnly = true;
  f.fire("click");
  assert.ok(f.ui("overlay").hidden);
  f.opts.readOnly = false;
  f.open();
  f.replace();
  f.by("layout", "inline").click();
  f.open();
  f.view.editable = false;
  f.by("size-preset", "40").click();
  f.view.editable = true;
  f.fire("click");
  f.drag();
  f.flush();
  f.opts.readOnly = true;
  f.fire("mouseup");
  assert.equal(f.inner.style.width, "");
  assert.equal(f.changes.length, 0);
});

test("Image Studio opens directly and on double click, both dismiss selection", async () => {
  const f = fixture({ withStudio: true });
  f.open();
  f.by("layout", "wrap-right").click();
  f.by("action", "edit").click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.edits.length, 1);
  assert.ok(f.ui("overlay").hidden);
  assert.ok((await replaceNoteImage(f.edits[0], new Uint8Array([1, 2, 3]))).ok);
  assert.equal(f.changes[1].attrs.title, "图 1 [zsn:layout=wrap-right]");
  assert.equal(f.changes[1].attrs.width, 360);
  assert.equal(f.changes[1].attrs.height, 180);
  f.fire("click");
  assert.ok(f.fire("dblclick").defaultPrevented);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.edits.length, 2);
  assert.ok(f.ui("overlay").hidden);
});

test("reflow, history and teardown release all listeners, pending preview, frames and observers", () => {
  const f = fixture({ external: true });
  f.fire("click");
  f.move(50);
  f.fire("scroll");
  f.fire("resize");
  f.observers[1].notify();
  assert.equal(f.frames.size, 1);
  f.flush();
  assert.equal(f.ui("box").style.top, "50px");
  f.fire("keydown", f.img, { key: "a" });
  assert.ok(f.ui("overlay").hidden);
  f.replace({ title: "[zsn:layout=inline]" });
  f.fire("keydown", f.img, { key: "z", ctrlKey: true });
  f.flush();
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "inline");
  f.replace({ title: null });
  f.observers[0].notify();
  f.flush();
  assert.equal(f.wrapper.getAttribute("data-zsn-layout"), "block-center");
  f.open();
  const chip = f.by("size-preset", "60");
  f.drag();
  f.flush();
  f.fire("scroll");
  assert.equal(f.frames.size, 1);
  f.scope.runAll();
  assert.equal(f.inner.style.width, "");
  assert.ok(!f.wrapper.hasAttribute("data-zsn-layout") && !f.wrapper.hasAttribute("data-zsn-has-width"));
  assert.equal(f.scope.size(), 0);
  assert.equal(f.ui("overlay"), undefined);
  assert.ok(f.observers.every(o => o.disconnected));
  f.fire("mouseup");
  f.fire("click");
  f.fire("scroll");
  chip.click();
  assert.equal(f.changes.length, 0);
  assert.equal(f.frames.size, 0);
});
