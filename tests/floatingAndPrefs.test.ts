import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  attachFloatingController, clampFloatRect, DOCK_SNAP_THRESHOLD_X, resizeFloatRect, shouldSnapToDock,
} from "../src/pane/floatingController";
import {
  clearAllPrefs, DEFAULT_OCR_ENDPOINTS, flushPrefs, getPref, readBindings, readCustomCodeGrammars,
  readOcrProfiles, setPref, writeBindings,
} from "../src/prefs";
import { getFormulaOcrConfig } from "../src/math/formulaOcr";
import { PIX2TEXT_INSTALL_COMMAND, stopManagedPix2TextServer } from "../src/math/pix2textServer";
import { initPreferencesPane } from "../src/preferences";
import { PREFERENCES_CSS } from "../src/preferencesStyles";
import { listAvailableLanguages, registerCustomGrammars, SAMPLE_CUSTOM_GRAMMAR_JSON } from "../src/code/syntaxEngine";
import { PREF_BRANCH } from "../src/types";

const viewport = { width: 1000, height: 800 };
const start = { x: 150, y: 100, width: 400, height: 350 };

test("floating clamp and north resize respect the titlebar boundary", () => {
  const vp = { ...viewport, safeTop: 64.6 };
  assert.equal(clampFloatRect({ ...start, y: 0 }, vp).y, 65);
  assert.deepEqual(resizeFloatRect(start, "n", 0, -900, vp), { ...start, y: 65, height: 385 });
});

test("floating bounds include margins, rounded pixels and tiny windows", () => {
  assert.deepEqual(clampFloatRect({ x: -10, y: 0, width: 1, height: 1 }, viewport),
    { x: 8, y: 8, width: 300, height: 280 });
  assert.deepEqual(clampFloatRect({ x: 999, y: 999, width: 999, height: 999 }, viewport),
    { x: 112, y: 72, width: 880, height: 720 });
  assert.deepEqual(clampFloatRect({ x: 9.7, y: 10.2, width: 301.4, height: 300.6 }, viewport),
    { x: 10, y: 10, width: 301, height: 301 });
  assert.deepEqual(clampFloatRect(start, { width: 200, height: 150 }),
    { x: 8, y: 8, width: 300, height: 280 });
});

test("all eight resize directions preserve opposite edges at limits", () => {
  for (const edge of ["n", "s", "e", "w", "nw", "ne", "sw", "se"]) {
    const n = edge.includes("n"), w = edge.includes("w");
    const horizontal = /[ew]/.test(edge), vertical = /[ns]/.test(edge);
    assert.deepEqual(resizeFloatRect(start, edge, w ? 500 : -500, n ? 500 : -500, viewport), {
      x: w ? 250 : 150, y: n ? 170 : 100,
      width: horizontal ? 300 : 400, height: vertical ? 280 : 350,
    });
    assert.deepEqual(resizeFloatRect(start, edge, w ? -900 : 900, n ? -900 : 900, viewport), {
      x: w ? 8 : 150, y: n ? 8 : 100,
      width: w ? 542 : horizontal ? 842 : 400, height: n ? 442 : vertical ? 692 : 350,
    });
  }
});

test("snap depends only on the inclusive pointer threshold when enabled", () => {
  assert.equal(shouldSnapToDock(100, 20, true), false);
  for (const dockLeft of [0, 44, 48]) {
    const limit = dockLeft + DOCK_SNAP_THRESHOLD_X;
    assert.equal(shouldSnapToDock(limit + 1, 8, true, dockLeft), false);
    for (const x of [limit, dockLeft, 0, -10]) {
      assert.equal(shouldSnapToDock(x, 400, true, dockLeft), true);
      assert.equal(shouldSnapToDock(x, 8, false, dockLeft), false);
    }
  }
});

class FakeNode {
  listeners = new Map<string, Set<Function>>();
  children = new Set<FakeNode>();
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  classes = new Set<string>();
  classList = {
    contains: (c: string) => this.classes.has(c),
    add: (c: string) => this.classes.add(c),
    remove: (c: string) => this.classes.delete(c),
    toggle: (c: string, on: boolean) => on ? this.classes.add(c) : this.classes.delete(c),
  };
  hidden = false;
  id = "";
  checked = false;
  value = "";
  textContent = "";
  remove = () => {};
  append(node: FakeNode) {
    this.children.add(node);
    node.remove = () => { this.children.delete(node); };
  }
  setAttribute(k: string, v: string) { this.attributes.set(k, v); }
  hasAttribute(k: string) { return this.attributes.has(k); }
  getBoundingClientRect() { return { left: 0, top: 60, height: 700 }; }
  addEventListener(k: string, fn: Function) {
    if (!this.listeners.has(k)) this.listeners.set(k, new Set());
    this.listeners.get(k)!.add(fn);
  }
  removeEventListener(k: string, fn: Function) { this.listeners.get(k)?.delete(fn); }
  emit(k: string, clientX = 0, clientY = 0, selector = "") {
    let blocked = false;
    const target = { closest: (s: string) => selector && s.split(", ").includes(selector) };
    for (const fn of this.listeners.get(k) ?? []) fn({
      clientX, clientY, button: 0, target, preventDefault() {}, stopPropagation() {},
      stopImmediatePropagation() { blocked = true; },
    });
    return blocked;
  }
}

function fixture() {
  const pane = new FakeNode(), header = new FakeNode(), body = new FakeNode();
  const doc = Object.assign(new FakeNode(), {
    body, createElementNS: () => new FakeNode(),
    getElementById: (id: string) => id === "tabs-deck" ? body : null,
  });
  const win = Object.assign(new FakeNode(), { document: doc, innerWidth: 1000, innerHeight: 800 });
  const state = { visible: true, collapsed: false, floating: false, alwaysOnTop: true,
    rect: start, snapToDock: true, dockedWidth: 340, hides: 0, commits: 0 };
  const controller = attachFloatingController(win, {
    paneEl: pane as unknown as HTMLElement, headerEl: header as unknown as HTMLElement,
    getState: () => state,
    onSetFloating(floating, rect) {
      state.floating = floating;
      if (rect) state.rect = rect;
      controller.applyVisual();
    },
    onUpdateRect(rect, commit) { state.rect = rect; if (commit) state.commits++; },
    onAutoHide() { state.hides++; },
  });
  return { pane, header, body, win, doc, state, controller, preview: [...body.children][0] };
}

test("floating pane follows the deck boundary on init, drag and window resize", () => {
  const { header, win, body, doc, state, pane, controller } = fixture();
  state.floating = true;
  state.rect = { ...start, y: 0 };
  controller.applyVisual();
  assert.equal(pane.style.top, "60px");
  header.emit("mousedown", 200, 70);
  win.emit("mousemove", 200, 0);
  assert.equal(pane.style.top, "60px");
  // Internal resize without outer window dimension change must NOT cancel active drag/resize
  win.emit("resize");
  win.emit("mousemove", 250, 90);
  assert.equal(pane.style.left, "200px");
  // Real outer window resize re-clamps to updated deck boundary (capped at 96px)
  body.getBoundingClientRect = () => ({ left: 0, top: 400, height: 400 });
  win.innerHeight = 760;
  win.emit("resize");
  assert.equal(pane.style.top, "96px");
  // Vertical full-height tab-bar-container (Ethereal Style) must NOT inflate safeTop
  const origGetById = doc.getElementById;
  doc.getElementById = ((id: string) =>
    id === "tab-bar-container"
      ? { hidden: false, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 760, width: 44, height: 760 }) }
      : id === "tabs-deck"
        ? { hidden: false, getBoundingClientRect: () => ({ left: 44, top: 42, bottom: 760, width: 956, height: 718 }) }
        : origGetById(id)) as any;
  win.innerHeight = 750;
  state.rect = { ...start, y: 0 };
  win.emit("resize");
  assert.equal(pane.style.top, "42px");
  controller.destroy();
});

test("picker clicks survive through 8px, drag detaches, previews and docks, consuming one click", () => {
  const { header, win, doc, state, preview, pane, controller } = fixture();
  assert.equal(preview.id, "zsn-dock-preview");
  for (const dx of [4, 8, 9]) {
    header.emit("mousedown", 120, 80, ".zsn-note-picker-btn");
    win.emit("mousemove", 120 + dx, 80);
    if (dx > 8) break;
    win.emit("mouseup");
    assert.equal(state.floating, false);
    assert.equal(doc.emit("click"), false);
  }
  assert.equal(state.floating, true);
  win.emit("mousemove", 440, 200);
  assert.equal(pane.style.left, "320px");
  assert.equal(preview.hidden, true);
  win.emit("mousemove", 60, 200);
  assert.equal(preview.hidden, false);
  assert.equal(preview.style.left, "6px");
  assert.equal(preview.style.width, "328px");
  assert.equal(preview.style.top, "66px");
  assert.equal(preview.style.height, "688px");
  win.emit("mouseup");
  assert.equal(state.floating, false);
  assert.equal(preview.hidden, true);
  assert.equal(pane.style.left, "");
  assert.equal(doc.emit("click"), true);
  assert.equal(doc.emit("click"), false);
  controller.destroy();
});

test("a floating pane at the left margin docks only when the pointer reaches the snap zone", () => {
  const { header, win, state, pane, preview, controller } = fixture();
  state.floating = true;
  controller.applyVisual();

  header.emit("mousedown", 450, 110);
  win.emit("mousemove", 220, 110);
  assert.equal(pane.style.left, "8px");
  assert.equal(preview.hidden, true);
  win.emit("mouseup", 220, 110);
  assert.equal(state.floating, true);
  assert.equal(state.commits, 1);

  header.emit("mousedown", 220, 110);
  win.emit("mousemove", DOCK_SNAP_THRESHOLD_X + 1, 110);
  assert.equal(preview.hidden, true);
  win.emit("mousemove", DOCK_SNAP_THRESHOLD_X, 110);
  assert.equal(preview.hidden, false);
  win.emit("mouseup", DOCK_SNAP_THRESHOLD_X, 110);
  assert.equal(state.floating, false);
  assert.equal(preview.hidden, true);
  controller.destroy();
});

test("dock preview re-measures #tabs-deck after detaching from docked mode beside a vertical rail", () => {
  const { header, win, doc, state, preview, controller } = fixture();
  const origGetById = doc.getElementById;
  // While docked, #tabs-deck is pushed right to x=440; once detached to floating, it snaps back beside the 44px rail.
  doc.getElementById = ((id: string) =>
    id === "tabs-deck"
      ? {
          hidden: false,
          getBoundingClientRect: () => ({
            left: state.floating ? 44 : 440,
            top: 0,
            bottom: 760,
            width: state.floating ? 956 : 560,
            height: 760,
          }),
        }
      : origGetById(id)) as any;

  header.emit("mousedown", 160, 80);
  // Drag out right to detach from docked mode
  win.emit("mousemove", 360, 120);
  assert.equal(state.floating, true);
  assert.equal(preview.hidden, true);
  // Drag back near the 44px vertical rail; preview must anchor at 44 + 6 = 50px, NOT stale 440 + 6 = 446px
  win.emit("mousemove", 90, 120);
  assert.equal(preview.hidden, false);
  assert.equal(preview.style.left, "50px");
  assert.equal(preview.style.top, "6px");
  assert.equal(preview.style.width, "328px");
  assert.equal(preview.style.height, "748px");
  win.emit("mouseup");
  assert.equal(state.floating, false);
  controller.destroy();
});

test("floating move and resize commit once each, window resize clamps, teardown removes all listeners and nodes", () => {
  const { header, win, doc, body, state, pane, controller } = fixture();
  const handles = [...pane.children];
  assert.equal(handles.length, 8);
  header.emit("mousedown", 100, 80);
  win.emit("mousemove", 400, 170);
  win.emit("mouseup");
  assert.equal(state.commits, 1);
  handles.find(h => h.attributes.get("data-zsn-resize") === "se")!.emit("mousedown", 700, 500);
  win.emit("mousemove", 750, 530);
  assert.equal(pane.style.width, "450px");
  win.emit("mouseup");
  assert.equal(state.commits, 2);
  assert.deepEqual(state.rect, { x: 300, y: 150, width: 450, height: 380 });
  win.innerWidth = 400;
  win.emit("resize");
  assert.equal(pane.style.width, "352px");
  controller.destroy();
  controller.destroy();
  assert.equal(body.children.size + pane.children.size, 0);
  for (const node of [win, doc, header, pane, ...handles]) {
    for (const listeners of node.listeners.values()) assert.equal(listeners.size, 0);
  }
});

test("floating resize coalesces high-frequency mousemoves via rAF and activates iframe drag shield", () => {
  const { win, body, state, pane, controller } = fixture();
  const shield = [...body.children][1]!;
  assert.equal(shield.id, "zsn-drag-shield");
  assert.equal(shield.hidden, true);

  const frames: Array<() => void> = [];
  (win as any).requestAnimationFrame = (fn: () => void) => {
    frames.push(fn);
    return frames.length;
  };
  (win as any).cancelAnimationFrame = () => {};

  state.floating = true;
  controller.applyVisual();
  const se = [...pane.children].find(h => h.attributes.get("data-zsn-resize") === "se")!;
  se.emit("mousedown", 550, 450);
  assert.equal(shield.hidden, false);
  assert.equal(shield.style.cursor, "nwse-resize");

  // Rapid burst of 3 mousemoves only schedules 1 animation frame
  win.emit("mousemove", 570, 460);
  win.emit("mousemove", 600, 480);
  win.emit("mousemove", 630, 510);
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.equal(pane.style.width, "480px");
  assert.equal(pane.style.height, "410px");

  win.emit("mouseup");
  assert.equal(shield.hidden, true);
  assert.equal(state.commits, 1);
  controller.destroy();
});

test("outside clicks hide only unpinned floating panes and exempt related controls", () => {
  const { doc, state, controller } = fixture();
  state.floating = true;
  doc.emit("mousedown");
  state.alwaysOnTop = false;
  for (const selector of ["#zsn-left-pane", "#zsn-math-palette", ".zsn-card-ctx-menu", ".zsn-vtab-btn", "[data-zsn-toolbar-btn]"])
    doc.emit("mousedown", 0, 0, selector);
  assert.equal(state.hides, 0);
  doc.emit("mousedown");
  assert.equal(state.hides, 1);
  controller.destroy();
});

function mockPrefs(t: TestContext, snapshot?: Map<string, unknown>) {
  const env = globalThis as any;
  const { Zotero, Services, document } = env;
  t.after(() => { Object.assign(env, { Zotero, Services, document }); });
  const values = new Map<string, unknown>(snapshot);
  env.Services = undefined;
  env.Zotero = { Prefs: {
    get(key: string, global: boolean) { assert.equal(global, true); return values.get(key); },
    set(key: string, v: unknown, global: boolean) { assert.equal(global, true); values.set(key, v); },
    clear(key: string, global: boolean) { assert.equal(global, true); values.delete(key); },
  } };
  return values;
}

test("v0.5 preferences default, round-trip and clear on uninstall without branch API", t => {
  const values = mockPrefs(t);
  const defaults = {
    floating: false, floatX: 84, floatY: 72, floatWidth: 420, floatHeight: 560,
    alwaysOnTop: true, snapToDock: true, mathDisplayDefault: false,
    enableWordMathCopy: true,
    enableNoteToAiSync: true, enableAiCapture: true, enableNoteLinkPopover: true,
  };
  for (const key of Object.keys(defaults) as Array<keyof typeof defaults>) {
    const initial = defaults[key];
    assert.equal(getPref(key), initial);
    const changed = typeof initial === "number" ? initial + 42 : !initial;
    setPref(key, changed);
    assert.equal(values.get(PREF_BRANCH + key), changed);
    assert.equal(getPref(key), changed);
  }
  clearAllPrefs();
  assert.equal(values.size, 0);
});

test("flushPrefs saves the default file and tolerates unavailable preference services", t => {
  mockPrefs(t);
  const env = globalThis as any;
  const calls: unknown[] = [];
  flushPrefs();
  env.Services = { prefs: { savePrefFile(file: unknown) { calls.push(file); } } };
  flushPrefs();
  assert.deepEqual(calls, [null]);
  env.Services.prefs.savePrefFile = () => { throw Error("unavailable"); };
  assert.doesNotThrow(flushPrefs);
});

test("OCR preferences validate stored types, round-trip and reset on uninstall", t => {
  const values = mockPrefs(t);
  assert.equal(getPref("formulaOcrProfiles"), "{}");
  setPref("formulaOcrProfiles", "{");
  assert.deepEqual(readOcrProfiles(), {});
  setPref("formulaOcrProfiles", '{"openai":{"endpoint":false,"keys":{"x":42}},"unknown":{}}');
  assert.deepEqual(readOcrProfiles(), { openai: { keys: {} } });
  assert.equal(getPref("formulaOcrPix2TextAutoStart"), true);
  assert.equal(getPref("formulaOcrPix2TextPath"), "");
  setPref("formulaOcrPix2TextAutoStart", false);
  setPref("formulaOcrPix2TextPath", "/local/bin/p2t");
  assert.equal(getPref("formulaOcrPix2TextAutoStart"), false);
  assert.equal(getPref("formulaOcrPix2TextPath"), "/local/bin/p2t");
  const initial = { provider: "openai", endpoint: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini" };
  assert.deepEqual(getFormulaOcrConfig(), initial);
  values.set(PREF_BRANCH + "formulaOcrProvider", "unsupported");
  values.set(PREF_BRANCH + "formulaOcrApiKey", 42);
  values.set(PREF_BRANCH + "formulaOcrEndpoint", false);
  assert.deepEqual(getFormulaOcrConfig(), initial);
  setPref("formulaOcrProvider", "simpletex");
  setPref("formulaOcrEndpoint", "https://example.org/api");
  setPref("formulaOcrApiKey", "abc");
  setPref("formulaOcrModel", "vision");
  assert.deepEqual(getFormulaOcrConfig(), {
    provider: "simpletex", endpoint: "https://example.org/api", apiKey: "abc", model: "vision",
  });
  clearAllPrefs();
  assert.equal(values.size, 0);
  assert.deepEqual(getFormulaOcrConfig(), initial);
  assert.equal(getPref("formulaOcrPix2TextAutoStart"), true);
  assert.equal(getPref("formulaOcrPix2TextPath"), "");
});

test("Word math copy ignores malformed stored values and reads native booleans", t => {
  const values = mockPrefs(t);
  values.set(PREF_BRANCH + "enableWordMathCopy", "false");
  assert.equal(getPref("enableWordMathCopy"), true);
  setPref("enableWordMathCopy", false);
  assert.equal(getPref("enableWordMathCopy"), false);
  setPref("enableWordMathCopy", true);
  assert.equal(getPref("enableWordMathCopy"), true);
});

class PrefNode extends FakeNode {
  constructor(readonly tag = "div") { super(); }
  getAttribute(key: string) { return this.attributes.get(key) ?? null; }
  append(...nodes: FakeNode[]) { for (const node of nodes) super.append(node); }
  appendChild(node: FakeNode) { this.append(node); return node; }
  replaceChildren() { this.children.clear(); }
}

function paneFixture(t: TestContext, snapshot?: Map<string, unknown>) {
  const values = mockPrefs(t, snapshot);
  const root = new PrefNode("vbox"), head = new PrefNode("head");
  const nodes = new Map<string, PrefNode>();
  const add = (id: string) => {
    const node = new PrefNode();
    node.id = "zsn-pref-" + id;
    nodes.set(node.id, node);
    return node;
  };
  const names = ["workspace", "writing", "ocr", "code", "shortcuts"];
  const tabs = names.map(name => {
    const tab = add("tab-" + name);
    tab.setAttribute("data-tab", name);
    return tab;
  });
  const panels = names.map(name => {
    const panel = add("panel-" + name);
    panel.setAttribute("data-panel", name);
    return panel;
  });
  Object.assign(root, {
    querySelectorAll: (s: string) => s === ".zsn-pref-tab" ? tabs : s === ".zsn-pref-panel" ? panels : [],
  });
  const opened: string[] = [];
  const doc = {
    head, documentElement: root,
    defaultView: { open: (url: string) => opened.push(url) },
    getElementById: (id: string) => id === "zsn-prefpane" ? root : nodes.get(id) ??
      [...head.children, ...root.children].find(node => node.id === id) ?? null,
    createElementNS(ns: string, tag: string) {
      assert.equal(ns, "http://www.w3.org/1999/xhtml");
      return new PrefNode(tag);
    },
  } as unknown as Document;
  return { root, head, doc, add, names, tabs, panels, opened, values };
}

function ocrFixture(t: TestContext, snapshot?: Map<string, unknown>) {
  const { doc, add, root, values } = paneFixture(t, snapshot);
  const providers = {
    openai: add("ocr-provider-openai"),
    simpletex: add("ocr-provider-simpletex"),
    pix2text: add("ocr-provider-pix2text"),
  };
  const presets = add("ocr-presets");
  const chips = { ollama: new PrefNode("button"), zhipu: new PrefNode("button"), openai: new PrefNode("button") };
  for (const [name, chip] of Object.entries(chips)) chip.setAttribute("data-preset", name);
  Object.assign(presets, {
    querySelectorAll: (s: string) => s === ".zsn-pref-preset-chip" ? Object.values(chips) : [],
  });
  const endpoint = add("ocr-endpoint"), key = add("ocr-apikey");
  const model = add("ocr-model"), row = add("ocr-model-row");
  const button = add("ocr-test"), status = add("ocr-status");
  const p2t = {
    box: add("ocr-p2t-box"), auto: add("ocr-p2t-autostart"), path: add("ocr-p2t-path"),
    detect: add("ocr-p2t-detect"), badge: add("ocr-p2t-badge"), start: add("ocr-p2t-start"),
    stop: add("ocr-p2t-stop"), copy: add("ocr-p2t-copy-cmd"),
  };
  const win = {
    URL, AbortController, fetch: async () => ({ status: 503 }),
    IOUtils: { exists: async (path: string) => path === "/local/bin/p2t" },
  };
  (globalThis as any).Zotero.getMainWindow = () => win;
  const updates: ReturnType<typeof getFormulaOcrConfig>[] = [];
  (globalThis as any).Zotero.SideNotes = { syncPrefs() { updates.push(getFormulaOcrConfig()); } };
  initPreferencesPane(doc);
  initPreferencesPane(doc);
  function checkProvider(active: keyof typeof providers) {
    assert.equal(getPref("formulaOcrProvider"), active);
    for (const [name, radio] of Object.entries(providers)) {
      assert.equal(radio.listeners.get("click")?.size, 1);
      assert.equal(radio.classList.contains("zsn-active"), name === active);
      assert.equal(radio.getAttribute("aria-checked"), String(name === active));
    }
    assert.equal(row.hidden, active !== "openai");
    assert.equal(p2t.box.hidden, active !== "pix2text");
    assert.equal(presets.hidden, active !== "openai");
    assert.equal((key as any).disabled, active === "pix2text");
  }
  return { doc, win, p2t, providers, chips, endpoint, key, model, button, status, updates, checkProvider, root, values };
}

test("flushed OCR profiles survive a new pane and prefs store with credentials scoped by exact URL", async t => {
  const first = ocrFixture(t);
  let disk = new Map<string, unknown>();
  (globalThis as any).Services = { prefs: { savePrefFile() { disk = new Map(first.values); } } };
  first.key.value = "cloud";
  first.key.emit("input");
  first.chips.ollama.emit("click");
  first.key.value = "local";
  first.key.emit("input");
  first.providers.simpletex.emit("click");
  first.endpoint.value = "https://example.org/simple";
  first.endpoint.emit("change");
  first.key.value = "token";
  first.key.emit("input");
  first.providers.openai.emit("click");
  first.providers.pix2text.emit("click");
  first.endpoint.value = "http://127.0.0.1:18503/pix2text";
  first.endpoint.emit("input");
  await new Promise(resolve => setImmediate(resolve));

  const pane = ocrFixture(t, disk);
  pane.checkProvider("pix2text");
  assert.equal(pane.endpoint.value, "http://127.0.0.1:18503/pix2text");
  assert.equal(pane.key.value, "");
  pane.providers.openai.emit("click");
  pane.checkProvider("openai");
  const ollama = "http://127.0.0.1:11434/v1";
  assert.equal(pane.endpoint.value, ollama);
  assert.equal(pane.model.value, "qwen2.5vl:7b");
  assert.equal(pane.key.value, "local");
  for (const url of [ollama + "/", "https://another.example.org/v1"]) {
    pane.endpoint.value = url;
    pane.endpoint.emit("input");
    assert.equal(pane.key.value, "");
    assert.equal(getPref("formulaOcrApiKey"), "");
  }
  pane.chips.openai.emit("click");
  assert.equal(pane.key.value, "cloud");
  pane.providers.simpletex.emit("click");
  assert.equal(pane.endpoint.value, "https://example.org/simple");
  assert.equal(pane.key.value, "token");
  pane.key.value = "";
  pane.key.emit("input");
  assert.deepEqual(readOcrProfiles().simpletex?.keys, {});
});

test("showing refreshes active OCR controls and Pix2Text status after external changes", async t => {
  const pane = ocrFixture(t);
  setPref("formulaOcrProvider", "pix2text");
  setPref("formulaOcrEndpoint", DEFAULT_OCR_ENDPOINTS.pix2text);
  setPref("formulaOcrPix2TextPath", "/local/bin/p2t");
  pane.status.textContent = "old";
  pane.root.emit("showing");
  pane.checkProvider("pix2text");
  assert.equal(pane.status.textContent, "");
  assert.equal(pane.p2t.path.value, "/local/bin/p2t");
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(pane.p2t.badge.classList.contains("zsn-is-stopped"));
});

test("Pix2Text settings follow provider selection and bind detection, start, stop and clipboard actions once", async t => {
  const { doc, win, p2t, providers, checkProvider, status, endpoint } = ocrFixture(t);
  t.after(stopManagedPix2TextServer);
  const markup = readFileSync("chrome/content/preferences.xhtml", "utf8");
  assert.match(markup, /zsn-pref-ocr-fields[\s\S]*id="zsn-pref-ocr-p2t-box" class="zsn-pref-p2t-box" hidden="hidden"[\s\S]*zsn-pref-ocr-actions/);
  for (const node of Object.values(p2t)) assert.ok(markup.includes('id="' + node.id + '"'));
  for (const node of [p2t.detect, p2t.start, p2t.stop, p2t.copy]) assert.equal(node.listeners.get("click")?.size, 1);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  checkProvider("openai");
  providers.pix2text.emit("click");
  checkProvider("pix2text");
  await tick();
  assert.ok(p2t.badge.classList.contains("zsn-is-missing"));
  assert.equal(p2t.auto.checked, true);
  p2t.auto.checked = false;
  p2t.auto.emit("change");
  assert.equal(getPref("formulaOcrPix2TextAutoStart"), false);
  p2t.path.value = " /wrong/path ";
  p2t.path.emit("input");
  assert.equal(getPref("formulaOcrPix2TextPath"), "/wrong/path");
  p2t.path.emit("change");
  let kills = 0, running = false;
  Object.assign(win, { ChromeUtils: { import: () => ({ Subprocess: {
    pathSearch: async () => "/local/bin/p2t",
    call: async () => {
      running = true;
      return { wait: () => new Promise(() => {}), kill() { kills++; running = false; } };
    },
  } }) } });
  win.fetch = async () => ({ status: running ? 200 : 503 });
  const saved: unknown[] = [];
  (globalThis as any).Services = { prefs: { savePrefFile(file: unknown) {
    saved.push([file, getPref("formulaOcrPix2TextPath")]);
  } } };
  p2t.detect.emit("click");
  await tick();
  assert.deepEqual(saved, [[null, "/local/bin/p2t"]]);
  assert.equal(p2t.path.value, "/local/bin/p2t");
  assert.equal(getPref("formulaOcrPix2TextPath"), p2t.path.value);
  assert.ok(p2t.badge.classList.contains("zsn-is-stopped"));
  const click = (node: PrefNode) => [...node.listeners.get("click")!][0]();
  const started = click(p2t.start);
  assert.ok(p2t.badge.classList.contains("zsn-is-starting"));
  await started;
  await tick();
  assert.ok(p2t.badge.classList.contains("zsn-is-running"));
  assert.equal((p2t.stop as any).disabled, false);
  await click(p2t.stop);
  await tick();
  assert.equal(kills, 1);
  assert.ok(p2t.badge.classList.contains("zsn-is-stopped"));
  const copies: string[] = [];
  Object.assign(doc.defaultView!, {
    navigator: { clipboard: { writeText: (s: string) => copies.push(s) } },
    Components: {
      classes: { "@mozilla.org/widget/clipboardhelper;1": {
        getService: () => ({ copyString: (s: string) => copies.push(s) }),
      } },
      interfaces: { nsIClipboardHelper: {} },
    },
  });
  await click(p2t.copy);
  assert.match(status.textContent, /已复制/);
  Object.assign(doc.defaultView!, { navigator: {} });
  await click(p2t.copy);
  assert.deepEqual(copies, [PIX2TEXT_INSTALL_COMMAND, PIX2TEXT_INSTALL_COMMAND]);
  endpoint.value = "https://example.org/pix2text";
  endpoint.emit("change");
  await tick();
  assert.match(p2t.badge.textContent, /外部服务/);
  assert.equal((p2t.stop as any).disabled, true);
  providers.simpletex.emit("click");
  checkProvider("simpletex");
});

test("OCR provider buttons isolate Ollama, remember custom URLs and restore the OpenAI model", t => {
  const { providers, endpoint, key, model, updates, checkProvider } = ocrFixture(t);
  checkProvider("openai");
  assert.equal(endpoint.value, DEFAULT_OCR_ENDPOINTS.openai);
  assert.equal(model.value, "gpt-4o-mini");
  const ollama = "http://127.0.0.1:11434/v1";
  endpoint.value = ollama;
  endpoint.emit("input");
  endpoint.emit("change");
  model.value = "custom-vision";
  model.emit("change");
  key.value = "local";
  key.emit("input");
  assert.equal(updates.length, 3);
  assert.deepEqual(updates[2], getFormulaOcrConfig());

  for (const name of ["pix2text", "simpletex"] as const) {
    providers[name].emit("click");
    checkProvider(name);
    assert.equal(endpoint.value, DEFAULT_OCR_ENDPOINTS[name]);
    assert.equal(getPref("formulaOcrEndpoint"), DEFAULT_OCR_ENDPOINTS[name]);
    assert.equal(key.value, "");
    assert.match((key as any).placeholder, name === "simpletex" ? /Token/ : /无需/);
    assert.deepEqual(updates.at(-1), getFormulaOcrConfig());
    endpoint.value = "https://example.org/" + name;
    endpoint.emit("change");
    setPref("formulaOcrModel", "other");
    providers.openai.emit("click");
    checkProvider("openai");
    assert.equal(endpoint.value, ollama);
    assert.equal(model.value, "custom-vision");
    assert.equal(key.value, "local");
    assert.deepEqual(updates.at(-1), getFormulaOcrConfig());
  }
  for (const name of ["pix2text", "simpletex"] as const) {
    providers[name].emit("click");
    assert.equal(endpoint.value, "https://example.org/" + name);
    assert.equal(key.value, "");
  }
  endpoint.value = ollama;
  endpoint.emit("input");
  assert.equal(key.value, "");
  endpoint.value = "";
  endpoint.emit("input");
  providers.openai.emit("click");
  providers.simpletex.emit("click");
  assert.equal(endpoint.value, DEFAULT_OCR_ENDPOINTS.simpletex);
});

test("OCR keys follow the service address and edits clear connection test feedback", async t => {
  const { button, status, endpoint, key, updates } = ocrFixture(t);
  button.emit("click");
  assert.match(status.textContent, /测试连接中/);
  await Promise.resolve();
  assert.match(status.textContent, /未配置 API Key/);
  assert.ok(status.classList.contains("zsn-error"));
  key.value = " secret ";
  key.emit("input");
  assert.equal(updates.at(-1)?.apiKey, "secret");
  assert.equal(status.textContent, "");
  endpoint.value = "https://another.example.org/v1";
  endpoint.emit("input");
  assert.equal(key.value, "");
  assert.equal(updates.at(-1)?.apiKey, "");
  endpoint.value = DEFAULT_OCR_ENDPOINTS.openai;
  endpoint.emit("input");
  assert.equal(key.value, "secret");
  assert.equal(getPref("formulaOcrApiKey"), "secret");
});

test("OCR quick-fill presets sync endpoint and model together and isolate keys", t => {
  const { chips, providers, endpoint, model, key, status, updates, checkProvider } = ocrFixture(t);
  key.value = "openai-key";
  key.emit("input");
  for (const [name, url, vision] of [
    ["ollama", "http://127.0.0.1:11434/v1", "qwen2.5vl:7b"],
    ["zhipu", "https://open.bigmodel.cn/api/paas/v4", "glm-4v-flash"],
    ["openai", "https://api.openai.com/v1", "gpt-4o-mini"],
  ] as const) {
    const count = updates.length;
    status.textContent = "old result";
    chips[name].emit("click");
    checkProvider("openai");
    assert.equal(endpoint.value, url);
    assert.equal(model.value, vision);
    assert.equal(status.textContent, "");
    assert.equal(updates.length, count + 1);
    assert.deepEqual(updates.at(-1), {
      provider: "openai", endpoint: url, model: vision, apiKey: name === "openai" ? "openai-key" : "",
    });
    providers.pix2text.emit("click");
    checkProvider("pix2text");
    assert.equal(endpoint.value, DEFAULT_OCR_ENDPOINTS.pix2text);
    providers.openai.emit("click");
    checkProvider("openai");
    assert.equal(endpoint.value, url);
    assert.equal(model.value, vision);
  }
});

for (const hasHead of [true, false]) {
  test(`pane injects and reuses one XHTML style ${hasHead ? "with" : "without"} a document head`, t => {
    const { doc, head, root } = paneFixture(t);
    if (!hasHead) Object.assign(doc, { head: null });
    const host = hasHead ? head : root;
    initPreferencesPane(doc);
    const style = doc.getElementById("zsn-pref-inline-style") as unknown as PrefNode;
    assert.equal(style.tag, "style");
    assert.equal(style.textContent, PREFERENCES_CSS);
    initPreferencesPane(doc);
    assert.equal(host.children.size, 1);
    assert.ok(host.children.has(style));
  });
}

test("tabs keep selection, visibility and hidden classes in sync across repeated initialization", t => {
  const { doc, tabs, panels, names } = paneFixture(t);
  const markup = readFileSync("chrome/content/preferences.xhtml", "utf8");
  assert.deepEqual(Array.from(markup.matchAll(/data-tab="([^"]+)"/g), m => m[1]), names);
  assert.deepEqual(Array.from(markup.matchAll(/data-panel="([^"]+)"/g), m => m[1]), names);
  initPreferencesPane(doc);
  function check(active: string) {
    names.forEach((name, i) => {
      assert.equal(tabs[i].getAttribute("aria-selected"), String(name === active));
      assert.equal(panels[i].hidden, name !== active);
      assert.equal(panels[i].classList.contains("zsn-hidden"), name !== active);
    });
  }
  check("workspace");
  for (const i of [1, 2, 3, 4, 0]) {
    tabs[i].emit("click");
    initPreferencesPane(doc);
    check(names[i]);
    assert.equal(tabs[i].listeners.get("click")?.size, 1);
  }
  let focused = 0;
  tabs.forEach((tab, index) => Object.assign(tab, {
    focus() { focused = index; },
    click() { tab.emit("click"); },
  }));
  for (const [key, index] of [["ArrowLeft", 4], ["ArrowRight", 0], ["End", 4], ["Home", 0]] as const) {
    for (const handle of tabs[focused].listeners.get("keydown")!) handle({ key, preventDefault() {} });
    assert.equal(focused, index);
    check(names[index]);
  }
});

test("GitHub button prefers Zotero.launchURL and falls back to the pane window", t => {
  const { doc, add, opened } = paneFixture(t);
  const button = add("open-github");
  const launched: string[] = [];
  const zotero = (globalThis as any).Zotero;
  zotero.launchURL = (url: string) => launched.push(url);
  const url = "https://github.com/FanlicyCMRX/zotero-side-notes";
  initPreferencesPane(doc);
  button.emit("click");
  assert.deepEqual(launched, [url]);
  assert.deepEqual(opened, []);
  delete zotero.launchURL;
  button.emit("click");
  assert.deepEqual(opened, [url]);
});

test("language totals exclude auto and custom entries, and the LAMMPS sample can be saved and removed", t => {
  const { doc, add, root } = paneFixture(t);
  t.after(() => registerCustomGrammars([]));
  const count = add("builtin-count"), list = add("grammar-list"), select = add("code-lang");
  const sample = add("grammar-sample"), input = add("grammar-input"), status = add("grammar-status");
  const save = add("grammar-save");
  const expected = listAvailableLanguages().filter(l => !l.custom && l.id !== "auto").length;
  registerCustomGrammars([JSON.parse(SAMPLE_CUSTOM_GRAMMAR_JSON)]);
  initPreferencesPane(doc);
  assert.equal(count.textContent, `已内置 ${expected} 种语言`);
  assert.equal([...list.children][0].textContent, `暂未添加自定义语法（${count.textContent}）`);
  assert.equal(select.children.size, expected + 1);
  sample.emit("click");
  assert.equal(input.value, SAMPLE_CUSTOM_GRAMMAR_JSON);
  assert.equal(JSON.parse(input.value).id, "lammps");
  assert.match(status.textContent, /LAMMPS/);
  save.emit("click");
  assert.equal(readCustomCodeGrammars()[0].id, "lammps");
  assert.ok([...select.children].some(option => option.value === "lammps"));
  select.value = "python";
  select.emit("change");
  assert.equal(getPref("codeDefaultLang"), "python");
  select.value = "";
  root.emit("showing");
  assert.equal(select.value, "python");
  assert.equal(count.textContent, `已内置 ${expected} 种语言`);
  const row = [...list.children][0];
  [...row.children][1].emit("click");
  assert.deepEqual(readCustomCodeGrammars(), []);
  assert.equal(select.children.size, expected + 1);
  assert.equal([...list.children][0].textContent, `暂未添加自定义语法（${count.textContent}）`);
});

test("switching pin mode clears the pinned note and retains per-paper bindings", t => {
  const { doc, add } = paneFixture(t);
  const follow = add("pin-follow"), locked = add("pin-locked");
  const perPaperBindings = { paper: "note" };
  writeBindings({ pinMode: true, pinnedNoteStableKey: "note", perPaperBindings });
  initPreferencesPane(doc);
  assert.equal(locked.getAttribute("aria-checked"), "true");
  follow.emit("click");
  assert.deepEqual(readBindings(), { pinMode: false, pinnedNoteStableKey: null, perPaperBindings });
  assert.equal(follow.getAttribute("aria-checked"), "true");
  locked.emit("click");
  assert.deepEqual(readBindings(), { pinMode: true, pinnedNoteStableKey: null, perPaperBindings });
  assert.equal(follow.getAttribute("aria-checked"), "false");
});

test("native controls sync every change, re-sync on showing, and reset layout in a single notification", t => {
  mockPrefs(t);
  const nodes = new Map<string, FakeNode>();
  function getElementById(id: string) {
    if (!nodes.has(id)) {
      const n = new FakeNode();
      n.id = id;
      nodes.set(id, n);
    }
    return nodes.get(id)!;
  }
  const env = globalThis as any;
  let syncs = 0;
  env.Zotero.SideNotes = { syncPrefs() { syncs++; } };
  const doc = { getElementById } as unknown as Document;

  // Called by Zotero's <vbox id="zsn-prefpane" onload="..."> after XHTML insertion
  initPreferencesPane(doc);
  // Idempotent on repeat calls
  initPreferencesPane(doc);

  for (const [id, key] of [["always-on-top", "alwaysOnTop"], ["snap-to-dock", "snapToDock"],
    ["word-math-copy", "enableWordMathCopy"],
    ["note-link", "enableNoteLinkPopover"], ["note-to-ai", "enableNoteToAiSync"],
    ["ai-capture", "enableAiCapture"], ["code-autocomplete", "enableCodeAutocomplete"]] as const) {
    const input = getElementById("zsn-pref-" + id);
    assert.equal(input.checked, true);
    input.checked = false;
    input.emit("change");
    assert.equal(getPref(key), false);
  }
  const dockedBtn = getElementById("zsn-pref-floating-docked");
  const floatBtn = getElementById("zsn-pref-floating-float");
  const inlineBtn = getElementById("zsn-pref-math-inline");
  const blockBtn = getElementById("zsn-pref-math-block");
  assert.equal(dockedBtn.classList.contains("zsn-active"), true);
  assert.equal(inlineBtn.classList.contains("zsn-active"), true);
  floatBtn.emit("click");
  blockBtn.emit("click");
  assert.equal(getPref("floating"), true);
  assert.equal(getPref("mathDisplayDefault"), true);
  assert.equal(floatBtn.classList.contains("zsn-active"), true);
  assert.equal(blockBtn.classList.contains("zsn-active"), true);
  assert.equal(syncs, 9);

  // External change from main window re-syncs when Zotero dispatches 'showing' on #zsn-prefpane
  setPref("alwaysOnTop", true);
  getElementById("zsn-prefpane").emit("showing");
  assert.equal(getElementById("zsn-pref-always-on-top").checked, true);

  setPref("width", 401);
  setPref("folderListHeight", 220);
  getElementById("zsn-pref-reset-layout").emit("click");
  assert.equal(syncs, 10);
  assert.equal(dockedBtn.classList.contains("zsn-active"), true);
  assert.equal(blockBtn.classList.contains("zsn-active"), true);
  assert.equal(getPref("width"), 340);
  assert.equal(getPref("folderListHeight"), 0);
  assert.equal(getElementById("zsn-pref-reset-status").textContent, "已恢复默认窗口布局");
});

test("preferences pane version pill stays in sync with manifest.json and package.json", () => {
  const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const markup = readFileSync("chrome/content/preferences.xhtml", "utf8");
  assert.equal(manifest.version, pkg.version);
  const match = markup.match(/class="zsn-pref-version-pill">([^<]+)</);
  assert.ok(match, "preferences.xhtml should contain .zsn-pref-version-pill");
  assert.equal(match[1], `v${manifest.version}`);
});
