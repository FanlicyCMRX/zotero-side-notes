import { validateMathLatex, latexToInteractiveMathML, latexToMathML } from "../src/image/formula";
import { createInteractiveMathPreview } from "../src/ui/mathPreview";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  applyMathTemplate, buildMathNoteHtml, MATH_STRUCTURE_CATEGORIES, MATH_SYMBOL_GROUPS,
} from "../src/ui/mathCatalog";
import { EditorBridge } from "../src/notes/editorBridge";
import type { MathEditSession } from "../src/types";
import { normalizeMathLatex } from "../src/ui/mathCatalog";
import { readMathLatex, canChangeMathDisplayMode } from "../src/notes/mathNodeInteraction";
import { trashNoteByKey } from "../src/pane/windowController";

test("Word symbol groups and structure categories are complete", () => {
  assert.deepEqual(MATH_SYMBOL_GROUPS.map(group => group.id), ["basic", "greek", "arrows"]);
  assert.deepEqual(MATH_SYMBOL_GROUPS.map(group => group.items.map(i => i.glyph).join("")), [
    "±∞=≠~×÷!∝<≪>≫≤≥∓≅≈≡∀∃∄∂∇√∪∩∅∈∉⊂⊆°℃Δ·∘⊗⊕′",
    "αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΦΨΩ",
    "→←↔⇒⇐⇔↑↓↦⟹⟺¬∧∨∴∵⊥∥∠⟨⟩",
  ]);
  for (const group of MATH_SYMBOL_GROUPS) {
    assert.ok(group.label.trim());
    for (const item of group.items) assert.ok(item.label.trim() && item.latex.trim());
  }
  assert.deepEqual(MATH_STRUCTURE_CATEGORIES.map(c => c.id), [
    "fraction", "script", "radical", "integral", "largeop",
    "bracket", "func", "accent", "limit", "matrix",
  ]);
  assert.deepEqual(MATH_STRUCTURE_CATEGORIES.map(c => c.items.length), [5,5,3,4,4,6,9,10,4,5]);
  for (const category of MATH_STRUCTURE_CATEGORIES) {
    assert.ok(category.label.trim() && category.badge.trim());
    for (const item of category.items) {
      assert.ok(item.preview.trim() && item.label.trim() && item.template.includes("$1"));
      if (item.template.startsWith("\\begin")) assert.equal(item.preferDisplay, true);
    }
  }
});

test("template expansion preserves surrounding text and positions both caret offsets", () => {
  const frac = "\\frac{$1}{$2}";
  const check = (a: number, b: number, template: string, value: string, pos: number) =>
    assert.deepEqual(applyMathTemplate("abc", a, b, template),
      { value, selectionStart: pos, selectionEnd: pos });
  check(1, 2, "\\alpha ", "a\\alpha c", 8);
  check(1, 1, frac, "a\\frac{}{}bc", 7);
  check(1, 3, frac, "a\\frac{bc}{}", 11);
  check(3, 1, "\\sqrt{$1}", "a\\sqrt{bc}", 10);
  check(99, -1, "\\sqrt[$2]{$1}", "\\sqrt[]{abc}", 6);
  check(NaN, Infinity, "+", "+", 1);
  assert.equal(applyMathTemplate("$2", 0, 2, frac).value, "\\frac{$2}{}");
});

test("math HTML normalizes delimiters and escapes only HTML text metacharacters", () => {
  assert.equal(buildMathNoteHtml(" x ", false), '<span class="math">$x$</span>');
  assert.equal(buildMathNoteHtml(" $x$ ", true), '<pre class="math">$$x$$</pre>');
  assert.equal(buildMathNoteHtml("$$ x $$", false), '<span class="math">$x$</span>');
  assert.equal(buildMathNoteHtml('\\alpha < "&" >', true),
    '<pre class="math">$$\\alpha &lt; "&amp;" &gt;$$</pre>');
  for (const empty of ["  ", "$ $", "$$ $$"]) assert.equal(buildMathNoteHtml(empty, true), "");
});

const key = "1:NOTE";
function fixture() {
  let body = '<div data-schema-version="9"><p>old</p></div>';
  const item = {
    id: 7, libraryID: 1, key: "NOTE", isNote: () => true, isEditable: () => true,
    getNoteTitle: () => "测试", getNote: () => body, setNote: (v: string) => { body = v; },
    saveTx: async () => {},
  };
  const initial = { pinMode: true, pinnedNoteStableKey: key,
    perPaperBindings: { a: key, b: key, c: "1:OTHER" } };
  let prefs = JSON.stringify(initial);
  const calls: string[] = [];
  const env = globalThis as any;
  const z = env.Zotero = {
    Prefs: { get: () => prefs, set: (_: string, value: string) => { prefs = value; } },
    Items: {
      getByLibraryAndKey: () => item,
      trashTx: async (id: number) => { calls.push("trash " + id); },
    },
  };
  const actions = {
    warn: (msg: string) => calls.push(msg), isClosed: () => false,
    beforeTrash: () => calls.push("unmount"),
  };
  return { item, z, initial, bindings: () => JSON.parse(prefs), calls, actions };
}

const env = globalThis as any;
const original = { Zotero: env.Zotero, Services: env.Services };
afterEach(() => Object.assign(env, original));

test("mounted editor accepts repeated formulas while blocking concurrent writes", async () => {
  const { item } = fixture();
  const messages: unknown[] = [];
  let focused = 0;
  const instance = {
    _item: item, _initPromise: Promise.resolve(), focus: () => focused++,
    _postMessage: (message: unknown) => messages.push(message),
  };
  const bridge = new EditorBridge();
  await bridge.mountNote({
    doc: { createXULElement: () => ({
      setAttribute() {}, getCurrentInstance: () => instance, remove() {},
    }) } as any,
    hostEl: { appendChild() {} } as any, noteItem: item, tabID: "tab",
  });
  const first = bridge.insertMathFormula("x", false);
  assert.equal((await bridge.insertMathFormula("x", false)).ok, false);
  const expectedInline = { ok: true, method: "editor-postmessage", noteStableKey: key, message: "已插入行内公式" };
  const expectedDisplay = { ok: true, method: "editor-postmessage", noteStableKey: key, message: "已插入块级公式" };
  assert.deepEqual(await first, expectedInline);
  assert.deepEqual(await bridge.insertMathFormula("x", false), expectedInline);
  assert.deepEqual(await bridge.insertMathFormula("y", true), expectedDisplay);
  const inlinePost = { action: "insertHTML", html: '<p><span class="math">$x$</span></p>' };
  const displayPost = { action: "insertHTML", html: '<p></p><pre class="math">$$y$$</pre><p></p>' };
  assert.deepEqual(messages, [inlinePost, inlinePost, displayPost]);
  assert.equal(focused, 3);
  bridge.unmount();
});

test("fallback respects editability, schema, escaping and save rollback", async () => {
  const { item } = fixture();
  const bridge = new EditorBridge();
  const insert = () => bridge.insertMathFormula("a&b", true, key);
  const old = item.getNote();
  assert.equal((await bridge.insertMathFormula(" ", false)).message, "请输入公式内容");
  item.isEditable = () => false;
  assert.equal((await insert()).ok, false);
  assert.equal(item.getNote(), old);
  item.isEditable = () => true;
  item.saveTx = async () => { throw Error("save"); };
  assert.equal((await insert()).ok, false);
  assert.equal(item.getNote(), old);
  item.saveTx = async () => {};
  assert.deepEqual(await insert(), {
    ok: true, method: "item-fallback", noteStableKey: key, message: "已插入块级公式",
  });
  assert.equal(item.getNote(), '<div data-schema-version="9"><p>old</p><pre class="math">$$a&amp;b$$</pre></div>');
  item.setNote(old.slice(0, -6));
  assert.equal((await insert()).ok, false);
});

test("trash requires edit permission and explicit confirmation", async () => {
  const { item, calls, actions, initial, bindings } = fixture();
  for (const confirm of [undefined, () => false, () => 1]) {
    env.Services = { prompt: { confirm } };
    assert.equal(await trashNoteByKey({}, key, actions), "cancelled");
  }
  item.isEditable = () => false;
  env.Services = { prompt: { confirm: () => true } };
  assert.equal(await trashNoteByKey({}, key, actions), "cancelled");
  assert.deepEqual(calls, ["当前文库为只读，无法删除笔记"]);
  assert.deepEqual(bindings(), initial);
});

test("confirmed trash clears only matching bindings and restores them on failure", async () => {
  const { z, calls, actions, initial, bindings } = fixture();
  env.Services = { prompt: { confirm: () => true } };
  const trash = z.Items.trashTx;
  z.Items.trashTx = async () => { throw Error("trash failed"); };
  await assert.rejects(trashNoteByKey({}, key, actions), /trash failed/);
  assert.deepEqual(bindings(), initial);
  z.Items.trashTx = trash;
  assert.equal(await trashNoteByKey({}, key, actions), "trashed");
  assert.deepEqual(calls, ["unmount", "unmount", "trash 7"]);
  assert.deepEqual(bindings(), {
    pinMode: true, pinnedNoteStableKey: null, perPaperBindings: { c: "1:OTHER" },
  });
});

test("math delimiters are stripped in matching pairs only", () => {
  for (const input of [" x ", "$ x $", "$$ x $$", "\\[ x \\]", "\\( x \\)"]) {
    assert.equal(normalizeMathLatex(input), "x");
    assert.equal(buildMathNoteHtml(input, false), '<span class="math">$x$</span>');
  }
  for (const input of ["$x", "\\(x\\]", "x$"]) assert.equal(normalizeMathLatex(input), input);
});

// Node's test runner has no DOM. Model the node, range and capture APIs used by the bridge.
async function mathFrame(display = false, readOnly = false) {
  const { item } = fixture();
  class Part {
    parentNode: Part | null = null;
    childNodes: Part[] = [];
    attrs = new Map<string, string>();
    className = "";
    data = "";
    constructor(public localName: string) {}
    get ownerDocument(): any { return doc; }
    get nodeType() { return this.localName === "#text" ? 3 : 1; }
    get length() { return this.data.length; }
    get textContent(): string { return this.data + this.childNodes.map(c => c.textContent).join(""); }
    set textContent(text: string) { this.data = text; }
    deleteData(start: number, count: number) { this.data = this.data.slice(0, start) + this.data.slice(start + count); }
    get parentElement() { return this.parentNode; }
    get index(): number { return this.parentNode!.childNodes.indexOf(this); }
    get previousSibling(): Part | null { return this.parentNode?.childNodes[this.index - 1] ?? null; }
    get previousElementSibling() { return this.previousSibling; }
    get nextElementSibling(): Part | null { return this.parentNode?.childNodes[this.index + 1] ?? null; }
    get isConnected(): boolean { return root.contains(this); }
    get classList() { return { contains: (name: string) => this.className.split(" ").includes(name) }; }
    setAttribute(name: string, value: string) { this.attrs.set(name, value); }
    getAttribute(name: string) { return this.attrs.get(name) ?? null; }
    hasAttribute(name: string) { return this.attrs.has(name); }
    contains(node: Part | null): boolean { return node === this || !!node?.parentNode && this.contains(node.parentNode); }
    matches(selector: string): boolean {
      return selector.split(",").some(s => {
        if (s === 'annotation[encoding="application/x-tex"]') return this.localName === "annotation" && this.attrs.get("encoding") === "application/x-tex";
        if (s === "img:not(.ProseMirror-separator)") return this.localName === "img" && !this.matches(".ProseMirror-separator");
        if (s.startsWith("[")) return this.attrs.has(s.slice(1, -1));
        const [tag, cls] = s.split(".");
        return (!tag || tag === this.localName) && (!cls || this.classList.contains(cls));
      });
    }
    closest(s: string): Part | null { return this.matches(s) ? this : this.parentNode?.closest(s) ?? null; }
    querySelectorAll(s: string): Part[] {
      return this.childNodes.flatMap(c => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]);
    }
    querySelector(s: string) { return this.querySelectorAll(s)[0] ?? null; }
    appendChild(node: Part) {
      const children = node.localName === "#fragment" ? node.childNodes : [node];
      for (const c of children) { this.childNodes.push(c); c.parentNode = this; }
      return node;
    }
    add(tag: string, text = "", cls = "") {
      const node = this.appendChild(new Part(tag));
      node.data = text;
      node.className = cls;
      return node;
    }
    remove() { this.parentNode?.childNodes.splice(this.index, 1); this.parentNode = null; }
    replaceWith(node: Part) {
      const nodes = node.localName === "#fragment" ? node.childNodes : [node];
      this.parentNode!.childNodes.splice(this.index, 1, ...nodes);
      for (const child of nodes) child.parentNode = this.parentNode;
      this.parentNode = null;
    }
    cloneNode(deep = false): Part {
      const copy = new Part(this.localName);
      copy.className = this.className;
      copy.data = this.data;
      if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
      return copy;
    }
    focus() { doc.activeElement = this; }
    getBoundingClientRect() { return { left: 10, top: 20, width: 40, height: 15 }; }
  }
  const root = new Part("div");
  root.className = "ProseMirror";
  const p = display ? root : root.add("p");
  if (!display) p.add("#text", "left");
  const math = p.add(display ? "math-display" : "math-inline");
  const render = math.add("span", "garbage", "math-render");
  const annotation = render.add("annotation", "$x$");
  annotation.setAttribute("encoding", "application/x-tex");
  const src = math.add("span", "\\(y\\)", "math-src");
  const following = display ? root.add("p") : p;
  class Caret {
    collapsed = true;
    startContainer = following;
    startOffset = 0;
    end = 0;
    setStart(node: Part, offset: number) { this.startContainer = node; this.startOffset = offset; }
    setStartBefore(node: Part) { this.setStart(node.parentNode!, node.index); }
    setStartAfter(node: Part) { this.setStart(node.parentNode!, node.index + 1); }
    setEndBefore(node: Part) { this.end = node.index; }
    selectNodeContents(node: Part) { this.setStart(node, 0); this.end = node.childNodes.length; }
    collapse(start: boolean) { this.collapsed = true; if (!start) this.startOffset = this.end; }
    cloneContents() {
      const frag = new Part("#fragment");
      for (const child of this.startContainer.childNodes.slice(this.startOffset, this.end)) frag.appendChild(child.cloneNode(true));
      return frag;
    }
  }
  let range = new Caret();
  const selection = {
    rangeCount: 1, get isCollapsed() { return range.collapsed; }, get anchorNode() { return range.startContainer; },
    getRangeAt: () => range, removeAllRanges() {}, addRange(r: Caret) { range = r; },
  };
  const changes: unknown[] = [];
  const doc = {
    head: new Part("head"), activeElement: root, createElement: (tag: string) => new Part(tag),
    querySelector: (selector: string) => root.matches(selector) ? root : null,
    createRange: () => new Caret(), createDocumentFragment: () => new Part("#fragment"),
    getSelection: () => selection, createEvent: (type: string) => ({
      initEvent: (...args: unknown[]) => changes.push([type, ...args]),
    }), dispatchEvent() {},
  };
  const win = Object.assign(new EventTarget(), { document: doc, getSelection: () => selection });
  const host = { appendChild() {} };
  let inst = { _iframeWindow: win, _item: item };
  const editor = {
    parentElement: host, getCurrentInstance: () => inst, setAttribute() {}, remove() {},
    getBoundingClientRect: () => ({ left: 100, top: 200 }),
    set item(value: typeof item) { inst = { ...inst, _item: value }; },
  };
  const bridge = new EditorBridge();
  const edits: Array<MathEditSession & { rect?: DOMRect | null }> = [];
  const mount = (noteItem = item, prefix = "") => bridge.mountNote({
    doc: { createXULElement: () => editor } as any, hostEl: host as any,
    noteItem, readOnly, tabID: "tab",
    onEditMathFormula: (session, rect) => edits.push({ ...session, rect, latex: prefix + session.latex }),
  });
  await mount();
  function fire(type: string, props = {}, target = type.startsWith("key") ? root : render) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      button: 0, detail: 1, clientX: 15, key: "Backspace", ...props,
    });
    Object.defineProperty(event, "target", { value: target });
    let propagated = false;
    const listener = () => { propagated = true; };
    win.addEventListener(type, listener);
    win.dispatchEvent(event);
    win.removeEventListener(type, listener);
    assert.equal(propagated, !event.defaultPrevented);
    return event.defaultPrevented;
  }
  return { root, p, math, annotation, src, bridge, fire, edits, mount, item, following, changes, doc,
    get range() { return range; } };
}

test("readMathLatex prefers active source, then annotation, source and data; never rendered text", async () => {
  const f = await mathFrame();
  const read = () => readMathLatex(f.math as unknown as Element);
  assert.equal(read(), "x");
  f.math.className = "ProseMirror-selectednode";
  f.src.focus();
  assert.equal(read(), "y");
  f.root.focus();
  f.annotation.remove();
  assert.equal(read(), "y");
  f.src.remove();
  assert.equal(read(), null);
  f.math.setAttribute("data-latex", "\\[z\\]");
  assert.equal(read(), "z");
});

test("single click guards both halves, second press stays put, native source stays editable", async () => {
  const f = await mathFrame();
  assert.ok(f.fire("mousedown"));
  assert.equal(f.range.startContainer, f.p);
  assert.equal(f.range.startOffset, 1);
  assert.ok(f.fire("click"));
  assert.ok(f.fire("mousedown", { clientX: 49 }));
  assert.equal(f.range.startOffset, 2);
  assert.ok(f.fire("mousedown", { detail: 2 }));
  assert.equal(f.range.startOffset, 2);
  assert.equal(f.doc.activeElement, f.root);
  assert.deepEqual(f.changes, Array(2).fill(["Event", "selectionchange", false, false]));
  assert.equal(f.edits.length, 0);
  assert.equal(f.fire("mousedown", { shiftKey: true }), false);
  f.math.className = "ProseMirror-selectednode";
  assert.equal(f.fire("mousedown", {}, f.src), false);
  f.src.focus();
  assert.equal(f.fire("dblclick"), false);
  f.root.focus();
  f.range.setStart(f.src, 0);
  assert.equal(f.fire("click"), false);
  const d = await mathFrame(true);
  assert.ok(d.fire("mousedown"));
  assert.equal(d.range.startContainer, d.following);
  assert.equal(d.range.startOffset, 0);
  assert.equal(d.root.childNodes.length, 2);
});

test("double click uses current callback and translates iframe coordinates after note reuse", async () => {
  const f = await mathFrame();
  await f.mount({ ...f.item, id: 9, key: "NEW" }, "new:");
  assert.ok(f.fire("dblclick"));
  assert.equal(f.edits.length, 1);
  const { token, rect, ...session } = f.edits[0];
  assert.ok(token);
  assert.deepEqual(session, { noteKey: "1:NEW", latex: "new:x", displayMode: false, canChangeDisplayMode: true });
  assert.deepEqual([rect?.left, rect?.top, rect?.right, rect?.bottom], [110, 220, 150, 235]);
  f.bridge.unmount();
  assert.equal(f.fire("dblclick"), false);
});

for (const from of [false, true]) for (const to of [false, true]) {
  test("replace math displayMode " + from + " -> " + to, async () => {
    const f = await mathFrame(from);
    f.following.add("#text", "right");
    f.following.add("img", "", "ProseMirror-separator");
    f.following.add("br", "", "ProseMirror-trailingBreak");
    f.fire("dblclick");
    const session = f.edits[0];
    assert.equal(session.displayMode, from);
    assert.equal(session.canChangeDisplayMode, true);
    assert.deepEqual(await f.bridge.replaceMathFormula(session.token, "\\[a<b\\]", to), {
      ok: true, method: "editor-postmessage", noteStableKey: key, message: "已更新公式",
    });
    const node = f.root.querySelector(".math")!;
    assert.equal(node.localName, to ? "pre" : "span");
    assert.equal(node.textContent, to ? "$$a<b$$" : "$a<b$");
    assert.equal(node.parentNode!.localName, to ? "div" : "p");
    assert.equal(f.range.collapsed, true);
    assert.equal(f.range.startContainer, to ? node.nextElementSibling : node.parentNode);
    assert.equal(f.range.startOffset, to ? 0 : node.index + 1);
    if (!from && to) {
      assert.deepEqual(f.root.childNodes.map(n => [n.localName, n.textContent]), [
        ["p", "left"], ["pre", "$$a<b$$"], ["p", "right"],
      ]);
      assert.equal(f.root.querySelector("br,img"), null);
    }
    assert.equal((await f.bridge.replaceMathFormula(session.token, "duplicate", to)).ok, false);
  });
}

test("splitting at paragraph end drops an artifact-only right side and leaves the caret after the display", async () => {
  const f = await mathFrame();
  f.p.add("#text", "\u200B");
  f.p.add("br", "", "ProseMirror-trailingBreak");
  f.fire("dblclick");
  assert.ok((await f.bridge.replaceMathFormula(f.edits[0].token, "z", true)).ok);
  assert.deepEqual(f.root.childNodes.map(n => n.localName), ["p", "pre"]);
  assert.equal(f.range.startContainer, f.root);
  assert.equal(f.range.startOffset, 2);
});

test("complex NodeView siblings prevent paragraph splitting", async () => {
  for (const tag of ["math-inline", "img", "data-citation", "data-annotation"]) {
    const f = await mathFrame();
    if (tag.startsWith("data")) f.p.add("span").setAttribute(tag, "1");
    else f.p.add(tag);
    assert.equal(canChangeMathDisplayMode(f.math as any, f.root as any), false);
    f.fire("dblclick");
    assert.equal(f.edits[0].canChangeDisplayMode, false);
    const result = await f.bridge.replaceMathFormula(f.edits[0].token, "z", true);
    assert.equal(result.message, "当前位置暂不支持转换为块级公式");
    assert.ok(f.math.isConnected);
  }
});

test("stale or cancelled edits never insert a duplicate", async () => {
  for (const reason of ["switch", "detach", "modified", "locked", "cancel", "invalid", "unmount"]) {
    const f = await mathFrame();
    f.fire("dblclick");
    const { token } = f.edits[0];
    if (reason === "switch") await f.mount({ ...f.item, id: 10, key: "OTHER" });
    if (reason === "detach") f.math.remove();
    if (reason === "modified") f.annotation.data = "changed";
    if (reason === "locked") f.item.isEditable = () => false;
    if (reason === "cancel") f.bridge.cancelMathEdit(token);
    if (reason === "invalid") assert.equal((await f.bridge.replaceMathFormula("wrong", "z", false)).ok, false);
    if (reason === "unmount") f.bridge.unmount();
    assert.deepEqual(await f.bridge.replaceMathFormula(token, "z", false), {
      ok: false, method: "failed", message: "原公式已变化或已切换笔记，请重新双击编辑",
    }, reason);
    assert.equal(f.root.querySelector(".math"), null);
  }
});

test("Backspace deletes a whole inline formula through editor artifacts and inline wrappers", async () => {
  for (const mode of ["parent", "text", "wrapper", "artifacts", "prefix"]) {
    const f = await mathFrame();
    if (mode === "artifacts") {
      f.p.add("#text", "\u200B\uFEFF");
      f.p.add("img", "", "ProseMirror-separator");
      f.p.add("br", "", "ProseMirror-trailingBreak");
      f.p.add("#text");
    }
    const parent = mode === "wrapper" ? f.p.add("strong").add("em") : f.p;
    if (mode === "parent") f.range.setStart(f.p, 2);
    else if (mode === "prefix") f.range.setStart(parent.add("#text", "\uFEFFright"), 1);
    else f.range.setStart(parent.add("#text", "right"), 0);
    assert.ok(f.fire("keydown"), mode);
    assert.equal(f.math.isConnected, false);
    assert.equal(f.p.textContent, mode === "parent" ? "left" : "leftright");
    assert.equal(f.range.startContainer, f.p);
    assert.equal(f.range.startOffset, 1);
    assert.deepEqual(f.changes, [["Event", "selectionchange", false, false]]);
  }
});

test("display Backspace preserves the following paragraph and locks repeats until keyup or blur", async () => {
  for (const unlock of ["keyup", "blur"]) {
    const f = await mathFrame(true);
    f.range.setStart(f.following.add("#text", "right"), 0);
    assert.ok(f.fire("keydown"));
    assert.equal(f.range.startContainer, f.following);
    assert.equal(f.range.startOffset, 0);
    assert.equal(f.math.isConnected, false);
    assert.ok(f.fire("keydown", { repeat: true }));
    f.fire(unlock);
    assert.equal(f.fire("keydown", { repeat: true }), false);
  }
});

test("Backspace respects real content, selection, read-only, IME, modifiers and raw editing", async () => {
  for (const mode of [" ", "x", "br", "selection", "readonly", "ime", "229", "src", "ctrl"]) {
    const f = await mathFrame(false, mode === "readonly");
    if (mode === "br") f.p.add("br");
    f.range.setStart(f.p, f.p.childNodes.length);
    if (mode.length === 1) f.range.setStart(f.p.add("#text", mode), 1);
    if (mode === "selection") f.range.collapsed = false;
    if (mode === "readonly") assert.equal(f.fire("dblclick"), false);
    assert.equal(f.fire("keydown", {
      isComposing: mode === "ime", keyCode: mode === "229" ? 229 : 8, ctrlKey: mode === "ctrl",
    }, mode === "src" ? f.src : f.root), false, mode);
    assert.ok(f.math.isConnected);
  }
});

const hamiltonian = String.raw`\left[-\frac{1}{2}\sum_{j=1}^{N}\nabla_j^2+V(\mathbf{r}_1,\ldots,\mathbf{r}_N)\right]\Psi`;

test("math syntax diagnostics distinguish grouping, scripts and missing arguments", () => {
  for (const raw of [" ", hamiltonian + "=i\\hbar\\frac{\\partial\\Psi}{\\partial t}", "\\{x\\}", "\\frac12", "\\frac{}{}"]) {
    assert.deepEqual(validateMathLatex(raw), { ok: true }, raw);
  }
  for (const [raw, warning] of [
    ["x_{i", "缺少右花括号 }"], ["x}", "多余的右花括号 }"],
    ["\\left(x", "\\left 与 \\right 未配对"], ["x\\right)", "\\left 与 \\right 未配对"],
    ["\\begin{cases}a", "环境 \\begin{cases} 未闭合"],
    ["\\begin{cases}a\\end{matrix}", "环境 \\end{matrix} 不匹配"],
    ["x^ ", "上下标缺少参数"], ["{x_}", "上下标缺少参数"],
    ["\\frac{a}", "分式缺少参数"], ["\\dfrac", "分式缺少参数"],
    ["\\tfrac{a_{b}}", "分式缺少参数"], ["\\binom n", "分式缺少参数"],
  ]) {
    assert.deepEqual(validateMathLatex(raw), { ok: false, warning }, raw);
    assert.equal(latexToInteractiveMathML(raw).warning, warning);
  }
});

test("interactive MathML maps raw UTF-16 offsets and preserves clean export markup", () => {
  for (const prefix of ["", " $ ", "  $$ 𝛹+"]) {
    const raw = prefix + hamiltonian + (prefix.includes("$$") ? " $$ " : prefix ? " $ " : "");
    const { mathml, ok } = latexToInteractiveMathML(raw, false);
    assert.ok(ok);
    assert.match(mathml, /display="inline" displaystyle="false"/);
    function check(tag: string, source: string, glyph?: string) {
      const a = raw.indexOf(source), b = a + source.length;
      let expected = "<" + tag + ' data-zsn-start="' + a + '" data-zsn-end="' + b + '"';
      if (source.startsWith("{")) expected += ' data-zsn-inner-start="' + (a + 1) + '" data-zsn-inner-end="' + (b - 1) + '"';
      if (glyph) expected += ' data-zsn-leaf="1">' + glyph;
      assert.ok(mathml.includes(expected), expected);
    }
    check("mfrac", "\\frac{1}{2}");
    for (const group of ["{1}", "{2}", "{j=1}", "{N}", "{r}"]) check("mrow", group);
    check("munderover", "\\sum_{j=1}^{N}");
    check("msubsup", "\\nabla_j^2");
    check("mo", "\\nabla", "∇");
    check("mo", "\\ldots", "…");
    check("mi", "\\Psi", "Ψ");
    assert.doesNotMatch(latexToMathML(raw), /data-zsn-/);
  }
});

// Minimal DOM for the delegated preview events. Read the actual emitted tag
// hierarchy so expansion and rerendering exercise the parser's source spans.
function previewFixture(value = "\\frac{x+y}{2}") {
  class Part extends EventTarget {
    children: Part[] = [];
    parentElement: Part | null = null;
    attrs = new Map<string, string>();
    style = { left: "", top: "", height: "" };
    hidden = false;
    scrollLeft = 0;
    scrollTop = 0;
    rect = { left: 40, top: 20, width: 10, height: 22 };
    getBoundingClientRect() { return this.rect; }
    className = "";
    classes = new Set<string>();
    classList = {
      add: (s: string) => this.classes.add(s),
      remove: (s: string) => this.classes.delete(s),
      toggle: (s: string, on: boolean) => on ? this.classes.add(s) : this.classes.delete(s),
    };
    selectionStart = 0;
    selectionEnd = 0;
    value = "";
    constructor(public localName: string) { super(); }
    set textContent(_: string) { this.children = []; }
    setAttribute(k: string, v: string) { this.attrs.set(k, v); }
    getAttribute(k: string) { return this.attrs.get(k) ?? null; }
    hasAttribute(k: string) { return this.attrs.has(k); }
    appendChild(node: Part) { this.children.push(node); node.parentElement = this; return node; }
    remove() { this.parentElement = null; }
    contains(node: Part): boolean { return node === this || !!node.parentElement && this.contains(node.parentElement); }
    matches(s: string) {
      if (s.startsWith(".")) return this.className.split(" ").includes(s.slice(1)) || this.classes.has(s.slice(1));
      const attr = /^\[([\w-]+)(?:="(.*?)")?\]$/.exec(s);
      return attr ? this.attrs.has(attr[1]) && (!attr[2] || this.attrs.get(attr[1]) === attr[2]) : s === this.localName;
    }
    closest(s: string): Part | null { return this.matches(s) ? this : this.parentElement?.closest(s) ?? null; }
    querySelectorAll(s: string): Part[] {
      return this.children.flatMap(c => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]);
    }
    focus() {
      if (doc.activeElement === this) return;
      doc.activeElement.fire("blur");
      doc.activeElement = this;
      this.fire("focus");
    }
    blur() { this.fire("blur"); doc.activeElement = new Part("body"); }
    setSelectionRange(a: number, b: number) { this.selectionStart = a; this.selectionEnd = b; }
    select() { this.setSelectionRange(0, this.value.length); }
    fire(type: string, target = this, props = {}) {
      const event = Object.assign(new Event(type, { cancelable: true }), props);
      Object.defineProperty(event, "target", { value: target });
      this.dispatchEvent(event);
      return event.defaultPrevented;
    }
  }
  class DOMParser {
    parseFromString(xml: string, mime: string) {
      assert.equal(mime, "application/xml");
      const root = new Part("document");
      let node = root;
      for (const [tag, close, name] of xml.matchAll(/<(\/?)(\w+)[^>]*>/g)) {
        if (close) {
          assert.equal(node.localName, name);
          node = node.parentElement!;
        } else {
          const child = node.appendChild(new Part(name));
          for (const [, k, v] of tag.matchAll(/([\w-]+)="([^"]*)"/g)) child.setAttribute(k, v);
          if (!tag.endsWith("/>")) node = child;
        }
      }
      assert.equal(node, root);
      return { documentElement: root.children[0] };
    }
  }
  const composer = new Part("textarea");
  composer.value = value;
  const doc = {
    activeElement: composer, createElementNS: (_: string, name: string) => new Part(name),
    importNode: (node: Part) => node,
  };
  const changes: string[] = [];
  const preview = createInteractiveMathPreview({
    doc: doc as any, win: { DOMParser }, composer: composer as any,
    onComposerChange: () => changes.push(composer.value),
  });
  const find = (s: string) => (preview.el as unknown as Part).querySelectorAll(s)[0];
  const stage = find(".zsn-mp-preview-stage");
  const key = (key: string, props = {}) => stage.fire("keydown", stage, { key, ...props });
  const selection = () => [composer.selectionStart, composer.selectionEnd];
  const click = (node = stage, clientX = 41) => stage.fire("click", node, { clientX });
  return { preview, composer, changes, doc, find, stage, key, selection, click };
}

test("visual caret hits both halves, empty slots and margins using stage scroll coordinates", t => {
  const { preview, doc, stage, find, click, selection, key, composer } = previewFixture("\\frac{x}{}");
  t.after(preview.destroy);
  assert.equal(find("input"), undefined);
  assert.equal(stage.getAttribute("role"), "textbox");
  assert.equal(stage.getAttribute("aria-label"), "可视化公式编辑区");
  const caret = find(".zsn-mp-visual-caret");
  assert.ok(caret.hidden);
  stage.rect = { left: 5, top: 10, width: 120, height: 40 };
  stage.scrollLeft = 3;
  stage.scrollTop = 1;
  const x = find("mi");
  stage.fire("mouseover", x);
  assert.equal(x.getAttribute("title"), "x");
  assert.ok(x.classes.has("zsn-mp-node-hover"));
  click(x);
  assert.equal(doc.activeElement, stage);
  assert.deepEqual(selection(), [6, 6]);
  assert.equal(caret.hidden, false);
  assert.deepEqual(caret.style, { left: "38px", top: "11px", height: "22px" });
  click(x, 49);
  assert.deepEqual(selection(), [7, 7]);
  assert.equal(caret.style.left, "48px");
  click(stage, 8);
  assert.deepEqual(selection(), [0, 0]);
  click(stage, 115);
  assert.deepEqual(selection(), [10, 10]);
  click(find('[data-zsn-inner-start="9"]'));
  assert.deepEqual(selection(), [9, 9]);
  key("2");
  assert.equal(composer.value, "\\frac{x}{2}");
});

test("double click selects one token, action chips expand to the parent and delete the range", t => {
  const { preview, changes, composer, find, stage, selection, doc } = previewFixture("x+\\sqrt{a}");
  t.after(preview.destroy);
  const actions = find(".zsn-mp-preview-actions");
  assert.ok(actions.hidden);
  const x = find("mi");
  stage.fire("dblclick", x);
  assert.deepEqual(selection(), [0, 1]);
  assert.equal(find(".zsn-mp-node-selected"), x);
  assert.equal(actions.hidden, false);
  const expand = find(".zsn-mp-preview-act-btn");
  assert.ok(expand.fire("mousedown", expand, { button: 0 }));
  expand.fire("click");
  assert.deepEqual(selection(), [0, 10]);
  assert.equal(find(".zsn-mp-node-selected").localName, "mrow");
  find(".zsn-danger").fire("click");
  assert.equal(composer.value, "");
  assert.deepEqual(selection(), [0, 0]);
  assert.ok(actions.hidden);
  assert.equal(doc.activeElement, stage);
  assert.deepEqual(changes, [""]);
});

test("visual typing, wrapping, paste, IME and Escape preserve the correct selection", t => {
  const { preview, composer, stage, click, find, key, selection } = previewFixture("x+y");
  t.after(preview.destroy);
  assert.equal(preview.applyTemplate("z"), false);
  click(find("mi"), 49);
  assert.equal(key("a", { isComposing: true }), false);
  assert.equal(key("a", { keyCode: 229 }), false);
  assert.equal(key("s", { altKey: true }), false);
  assert.ok(key("i"));
  assert.equal(composer.value, "xi+y");
  assert.ok(preview.applyTemplate("\\alpha"));
  assert.equal(composer.value, "xi\\alpha+y");
  stage.fire("dblclick", find("mi"));
  assert.ok(preview.applyTemplate("\\sqrt{$1}"));
  assert.equal(composer.value, "\\sqrt{x}i\\alpha+y");
  stage.fire("dblclick", find("mi"));
  const paste = (data: object) => stage.fire("paste", stage, { clipboardData: { getData: () => "ab", ...data } });
  assert.equal(paste({ files: [{ type: "image/png" }] }), false);
  assert.equal(paste({ items: [{ type: "image/jpeg" }] }), false);
  assert.deepEqual(selection(), [6, 7]);
  assert.ok(paste({}));
  assert.equal(composer.value, "\\sqrt{ab}i\\alpha+y");
  assert.deepEqual(selection(), [8, 8]);
  stage.fire("dblclick", find("mi"));
  key("r");
  assert.equal(composer.value, "\\sqrt{rb}i\\alpha+y");
  stage.fire("dblclick", find("mi"));
  assert.ok(key("Escape"));
  assert.ok(preview.isInlineEditing());
  assert.deepEqual(selection(), [7, 7]);
  assert.equal(key("Escape"), false);
  assert.equal(preview.isInlineEditing(), false);
  assert.ok(find(".zsn-mp-visual-caret").hidden);
  assert.equal(preview.applyTemplate("x"), false);
});

test("IME commits once and the legacy closeInlineEditor(true) restores the initial draft", t => {
  const { composer, changes, stage, click, key, preview } = previewFixture("x");
  t.after(preview.destroy);
  click();
  assert.equal(key("w", { isComposing: true }), false);
  stage.fire("compositionend", stage, { data: "文" });
  assert.ok(stage.fire("beforeinput", stage, { data: "文" }));
  assert.deepEqual(changes, ["x文"]);
  preview.closeInlineEditor(true);
  assert.equal(preview.isInlineEditing(), false);
  assert.equal(composer.value, "x");
});

test("atomic deletion handles commands, empty pairs, astral characters and selected ranges", t => {
  for (const token of ["\\alpha", "{}", "[]", "()", "𝛹", "3"]) {
    const { preview, composer, click, key } = previewFixture(token);
    t.after(preview.destroy);
    click();
    key("Backspace");
    assert.equal(composer.value, "", token);
    key("z", { ctrlKey: true });
    key("Home");
    key("Delete");
    assert.equal(composer.value, "", token);
  }
  const { preview, composer, stage, click, find, key } = previewFixture("a{}b");
  t.after(preview.destroy);
  click(find('[data-zsn-inner-start="2"]'));
  key("Backspace");
  assert.equal(composer.value, "ab");
  stage.fire("dblclick", find("mi"));
  key("Delete");
  assert.equal(composer.value, "b");
});

test("arrows, Shift ranges and Tab navigate visual tokens and empty arguments in source order", t => {
  const { preview, selection, click, key, find } = previewFixture("\\alpha+\\frac{}{}");
  t.after(preview.destroy);
  click(find("mi"));
  key("ArrowRight");
  assert.deepEqual(selection(), [6, 6]);
  key("ArrowLeft", { shiftKey: true });
  assert.deepEqual(selection(), [0, 6]);
  key("ArrowRight", { shiftKey: true });
  assert.deepEqual(selection(), [6, 6]);
  key("Tab");
  assert.deepEqual(selection(), [13, 13]);
  key("Tab");
  assert.deepEqual(selection(), [15, 15]);
  key("Tab", { shiftKey: true });
  assert.deepEqual(selection(), [13, 13]);
  key("ArrowLeft");
  assert.deepEqual(selection(), [7, 7]);
  key("End", { shiftKey: true });
  assert.deepEqual(selection(), [7, 16]);
  key("Home");
  assert.deepEqual(selection(), [0, 0]);
  key("End");
  assert.equal(key("Tab"), false);
  key("Home", { shiftKey: true });
  assert.deepEqual(selection(), [0, 16]);
});

test("composer and visual history share snapshots, selection sync and undo/redo", t => {
  const { preview, composer, selection, click, find, key } = previewFixture();
  t.after(preview.destroy);
  composer.setSelectionRange(11, 11);
  composer.fire("keyup");
  assert.equal(find(".zsn-mp-node-active").localName, "mn");
  click(find("mi"));
  key("Tab");
  assert.deepEqual(selection(), [7, 7]);
  key("a");
  assert.equal(composer.value, "\\frac{xa+y}{2}");
  composer.focus();
  assert.ok(find(".zsn-mp-visual-caret").hidden);
  composer.fire("beforeinput");
  composer.value = "b";
  composer.setSelectionRange(1, 1);
  composer.fire("input");
  click();
  key("z", { metaKey: true });
  assert.equal(composer.value, "\\frac{xa+y}{2}");
  assert.deepEqual(selection(), [8, 8]);
  key("z", { ctrlKey: true });
  assert.equal(composer.value, "\\frac{x+y}{2}");
  key("y", { ctrlKey: true });
  assert.equal(composer.value, "\\frac{xa+y}{2}");
  key("Z", { metaKey: true, shiftKey: true });
  assert.equal(composer.value, "b");
  composer.focus();
  composer.fire("keydown", composer, { key: "z", ctrlKey: true });
  assert.equal(composer.value, "\\frac{xa+y}{2}");
});

test("destroy clears blink timer and removes delegated and composer listeners", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { preview, composer, stage, click, find, key } = previewFixture("x");
  click();
  const caret = find(".zsn-mp-visual-caret");
  assert.ok(caret.classes.has("zsn-mp-caret-moving"));
  t.mock.timers.tick(200);
  assert.equal(caret.classes.has("zsn-mp-caret-moving"), false);
  key("Home");
  const clear = t.mock.method(globalThis, "clearTimeout");
  preview.destroy();
  assert.equal(clear.mock.callCount(), 1);
  click(find("mi"));
  assert.equal(preview.isInlineEditing(), false);
  assert.equal(key("x"), false);
  assert.equal(composer.value, "x");
  assert.equal(composer.fire("keydown", composer, { key: "z", ctrlKey: true }), false);
  assert.equal(stage.fire("mousedown", stage, { button: 0 }), false);
});
