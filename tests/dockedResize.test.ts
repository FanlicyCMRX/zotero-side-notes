import test from "node:test";
import assert from "node:assert/strict";
import {
  attachDockedResizeController, computeDockedMaxWidth, measureOtherSiblingsWidth, measureReaderToolbarMinWidth,
} from "../src/pane/dockedResize";

test("docked budget reserves rail, context pane, reader and splitter without ratio caps", () => {
  const max = (containerWidth: number, otherSiblingsWidth: number, expanded = false, viewportWidth?: number) =>
    computeDockedMaxWidth({ containerWidth, viewportWidth, otherSiblingsWidth, expanded });
  assert.equal(max(1500, 50 + 360), 1500 - 50 - 360 - 560 - 8);
  assert.equal(max(1500, 50), 882);
  assert.equal(max(2000, 50, true), 1382);
  assert.equal(max(1500, 50, false, 1000), 382);
  assert.equal(max(0, -10, false, 1000), 432);
  assert.equal(max(0, 0), 712);
  assert.equal(max(240, 400), 290);
});

test("toolbar edge determines the drag limit with the context pane closed or open", () => {
  for (const expanded of [false, true]) {
    assert.equal(computeDockedMaxWidth({
      containerWidth: 1920, otherSiblingsWidth: 44, minReaderWidth: 740, expanded,
    }), 1128);
    assert.equal(computeDockedMaxWidth({
      containerWidth: 1536, otherSiblingsWidth: 44 + 380, minReaderWidth: 680, expanded,
    }), 424);
  }
});

test("150% DPI: a 1280px viewport with a 400px context pane leaves #tabs-deck at least 560px", () => {
  const viewportWidth = 1280;
  const otherSiblingsWidth = 400;
  for (const expanded of [false, true]) {
    const width = computeDockedMaxWidth({
      containerWidth: viewportWidth, viewportWidth, otherSiblingsWidth, expanded,
    });
    assert.equal(width, 312);
    assert.ok(viewportWidth - otherSiblingsWidth - width - 8 >= 560);
  }
});

class Target extends EventTarget {
  emit(type: string, properties = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), properties);
    this.dispatchEvent(event);
    return event;
  }
}

class Box extends Target {
  children: Box[] = [];
  parentElement: Box | null = null;
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  hidden = false;
  height = 500;
  constructor(public width = 0, public id = "") { super(); }
  matches(selector: string) { return selector.split(", ").includes("." + this.id); }
  get element() { return this as unknown as HTMLElement; }
  getBoundingClientRect() { return { width: this.width, height: this.height }; }
  getAttribute(key: string) { return this.attrs.get(key) ?? null; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  removeAttribute(key: string) { this.attrs.delete(key); }
  appendChild(child: Box) {
    child.remove();
    this.children.push(child);
    child.parentElement = this;
    return child;
  }
  remove() {
    const parent = this.parentElement;
    if (parent) parent.children.splice(parent.children.indexOf(this), 1);
    this.parentElement = null;
  }
}

const getComputedStyle = (box: Box) => box.style;

test("reader groups count controls, gaps and padding without empty flex space", () => {
  const bar = new Box(1100);
  bar.style.paddingLeft = "8px";
  bar.style.paddingRight = "6px";
  for (const name of ["start", "middle", "end"]) {
    const group = bar.appendChild(new Box(350, name));
    group.style.columnGap = "4px";
    group.style.paddingLeft = "3px";
    group.appendChild(new Box(90.2));
    group.appendChild(new Box(150, "spacer"));
    group.appendChild(new Box(100)).hidden = true;
    group.appendChild(new Box(80)).style.display = "none";
    group.appendChild(new Box(0));
    group.appendChild(new Box(70));
  }
  const document = { querySelector: () => bar, defaultView: { getComputedStyle } };
  const win = { reader: { _iframeWindow: { document } } };
  assert.equal(measureReaderToolbarMinWidth(win), 3 * (91 + 70 + 4 + 3) + 14 + 24);
});

test("deck fallback uses visible frames, flat controls and actual scroll overflow", () => {
  const bar = Object.assign(new Box(500), { scrollWidth: 500, clientWidth: 500 });
  bar.appendChild(new Box(200));
  bar.appendChild(new Box(180));
  const frame = Object.assign(new Box(500), { contentDocument: { querySelector: () => bar } });
  const deck = Object.assign(new Box(), { querySelectorAll: () => [frame] });
  const measure = () => measureReaderToolbarMinWidth({ getComputedStyle }, deck.element);
  assert.equal(measure(), 406);
  bar.scrollWidth = 703;
  assert.equal(measure(), 715);
  bar.scrollWidth = 1500;
  assert.equal(measure(), 1200);
  frame.hidden = true;
  assert.equal(measure(), null);
  assert.equal(measureReaderToolbarMinWidth({ reader: {
    _iframeWindow: { document: { querySelector: () => null } },
  } }), null);
});

test("only visible in-flow siblings count, rounded up individually", () => {
  const parent = new Box();
  const add = (width = 100, id = "") => parent.appendChild(new Box(width, id));
  const excluded = add();
  add().hidden = true;
  add().setAttribute("hidden", "true");
  add().setAttribute("collapsed", "true");
  add().style.display = "none";
  add().style.position = "fixed";
  add().style.position = "absolute";
  add().height = 0;
  add(0);
  add(45.1, "vertical-rail");
  add(300.2, "zotero-context-pane");
  add(5);
  const win = { getComputedStyle } as unknown as Window;
  assert.equal(measureOtherSiblingsWidth(parent.element, [null, excluded.element, undefined], win), 352);
  assert.equal(measureOtherSiblingsWidth(null, []), 0);
});

class Observer {
  targets = new Map<Box, MutationObserverInit | undefined>();
  constructor(public notify: () => void) {}
  observe(box: Box, options?: MutationObserverInit) { this.targets.set(box, options); }
  disconnect() { this.targets.clear(); }
}

function setup(withFrames = true) {
  const body = new Box();
  const parent = new Box(1500);
  const rail = parent.appendChild(new Box(50));
  const pane = parent.appendChild(new Box(340));
  const splitter = parent.appendChild(new Box(8));
  const anchor = parent.appendChild(new Box(900, "tabs-deck"));
  const right = new Box(350, "zotero-context-pane");
  const state = { visible: true, collapsed: false, floating: false, width: 340, expanded: false };
  const updates: [number, boolean][] = [];
  const frames = new Map<number, () => void>();
  let next = 0;
  function flush() {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(fn => fn());
  }
  let resize!: Observer;
  let mutation!: Observer;
  const win = Object.assign(new Target(), {
    innerWidth: 1500, getComputedStyle,
    document: {
      body, createElementNS: () => new Box(),
      getElementById: (id: string) => right.parentElement && right.id === id ? right : null,
    },
    requestAnimationFrame: withFrames ? (fn: () => void) => {
      frames.set(next, fn);
      return next++;
    } : undefined,
    cancelAnimationFrame: (id: number) => frames.delete(id),
    ResizeObserver: class extends Observer {
      constructor(fn: () => void) { super(fn); resize = this; }
    },
    MutationObserver: class extends Observer {
      constructor(fn: () => void) { super(fn); mutation = this; }
    },
  });
  const handle = attachDockedResizeController(win, {
    paneEl: pane.element, splitterEl: splitter.element, anchorEl: anchor.element,
    getState: () => state,
    onUpdateWidth(width, commit) {
      updates.push([width, commit]);
      state.width = width;
    },
  });
  const start = () => splitter.emit("mousedown", { button: 0, clientX: 100 });
  return { win, parent, anchor, pane, splitter, right, rail, body, shield: body.children[0],
    handle, state, updates, frames, flush, start, resize, mutation };
}

test("shield and window moves share a frame, mouseup uses final coordinate and commits once", () => {
  const { win, pane, splitter, shield, start, frames, flush, updates } = setup();
  assert.equal(shield.id, "zsn-splitter-shield");
  assert.ok(shield.hidden);
  assert.ok(start().defaultPrevented);
  assert.equal(shield.hidden, false);
  assert.equal(shield.style.cursor, "ew-resize");
  assert.equal(splitter.getAttribute("state"), "dragging");
  win.emit("mousemove", { clientX: 200 });
  shield.emit("mousemove", { clientX: 400 });
  assert.equal(frames.size, 1);
  flush();
  assert.deepEqual(updates, [[640, false]]);
  assert.equal(pane.style.flexBasis, "640px");
  win.emit("mousemove", { clientX: 420 });
  win.emit("mouseup", { clientX: 450 });
  win.emit("blur");
  assert.equal(frames.size, 0);
  assert.deepEqual(updates, [[640, false], [690, true]]);
  assert.ok(shield.hidden);
  assert.equal(shield.style.cursor, "");
  assert.equal(splitter.getAttribute("state"), null);
});

test("drag uses the latest sibling budget even without animation frames", () => {
  const { parent, right, rail, start, win, updates, pane } = setup(false);
  start();
  parent.appendChild(right);
  win.emit("mousemove", { clientX: 2000 });
  assert.equal(parseInt(pane.style.width) + rail.width + right.width + 560 + 8, parent.width);
  right.width += 100;
  win.emit("mouseup", { clientX: 2000 });
  assert.deepEqual(updates, [[532, false], [432, true]]);
});

for (const end of ["keydown", "blur"]) {
  test(end + " commits the last rendered width and discards pending moves", () => {
    const { start, win, shield, splitter, flush, updates } = setup();
    assert.equal(win.emit("keydown", { key: "Escape" }).defaultPrevented, false);
    start();
    win.emit("mousemove", { clientX: 300 });
    flush();
    win.emit("mousemove", { clientX: 400 });
    assert.equal(win.emit(end, { key: "Escape" }).defaultPrevented, end === "keydown");
    flush();
    assert.deepEqual(updates, [[540, false], [540, true]]);
    assert.ok(shield.hidden);
    assert.equal(splitter.getAttribute("state"), null);
  });
}

test("double click resets to single and split defaults within budget", () => {
  const { state, splitter, win, handle } = setup();
  state.width = 500;
  assert.ok(splitter.emit("dblclick").defaultPrevented);
  assert.equal(state.width, 340);
  state.expanded = true;
  splitter.emit("dblclick");
  assert.equal(state.width, 640);
  win.innerWidth = 900;
  splitter.emit("dblclick");
  assert.equal(state.width, 290);
  assert.equal(handle.clampWidth(0), 290);
  assert.equal(handle.clampWidth(-1), 290);
});

test("window and observer changes reclamp and follow late context pane and new parent", () => {
  const { state, parent, anchor, right, win, mutation, resize, flush, updates, frames } = setup();
  state.width = 1000;
  win.innerWidth = 1300;
  win.emit("resize");
  win.emit("resize");
  assert.equal(frames.size, 1);
  flush();
  assert.equal(state.width, 682);
  parent.appendChild(right);
  mutation.notify();
  flush();
  assert.ok(resize.targets.has(right));
  assert.deepEqual(mutation.targets.get(right)?.attributeFilter, ["hidden", "collapsed", "style"]);
  assert.equal(state.width, 332);
  right.width = 380;
  resize.notify();
  flush();
  assert.deepEqual(updates, [[682, false], [332, false], [302, false]]);
  const replacement = new Box(650);
  replacement.appendChild(anchor);
  mutation.notify();
  flush();
  for (const observer of [resize, mutation]) {
    assert.ok(observer.targets.has(replacement));
    assert.ok(!observer.targets.has(parent));
  }
  assert.equal(state.width, 290);
});

test("floating sync clears maxWidth and inactive panes ignore drag and resize", () => {
  const { handle, pane, state, start, win, frames } = setup();
  assert.deepEqual(handle.syncLayout(), { width: 340, maxWidth: 882 });
  assert.equal(pane.style.maxWidth, "882px");
  state.floating = true;
  state.width = 1200;
  assert.deepEqual(handle.syncLayout(), { width: 1200, maxWidth: 882 });
  assert.equal(pane.style.maxWidth, "");
  for (const [floating, visible, collapsed] of [[true, true, false], [false, false, false], [false, true, true]]) {
    Object.assign(state, { floating, visible, collapsed });
    assert.equal(start().defaultPrevented, false);
    win.emit("resize");
    assert.equal(frames.size, 0);
  }
});

test("destroy during drag removes shield, pending work, listeners and observers", () => {
  const { handle, body, win, start, splitter, resize, mutation, frames, updates } = setup();
  start();
  win.emit("mousemove", { clientX: 600 });
  handle.destroy();
  handle.destroy();
  assert.equal(body.children.length, 0);
  assert.equal(splitter.getAttribute("state"), null);
  assert.equal(resize.targets.size + mutation.targets.size, 0);
  assert.equal(start().defaultPrevented, false);
  splitter.emit("dblclick");
  win.emit("mouseup");
  win.emit("resize");
  assert.equal(frames.size, 0);
  assert.deepEqual(updates, []);
});
