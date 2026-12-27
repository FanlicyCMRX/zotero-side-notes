import assert from "node:assert/strict";
import test from "node:test";
import { attachDockOrderGuard, deferUntilFrame, repairDockOrder } from "../src/pane/dockOrderGuard";

function dock() {
  const children: Sibling[] = [];
  let notify = () => {};
  class Sibling {
    moves = 0;
    parentElement: object | null = children;
    constructor(readonly name: string) {}
    get nextSibling(): Sibling | null { return children[children.indexOf(this) + 1] ?? null; }
    get nextElementSibling(): Sibling | null {
      return children.slice(children.indexOf(this) + 1).find(n => n.name !== "#text") ?? null;
    }
    before(node: Sibling) { this.insert(node, 0); }
    after(node: Sibling) { this.insert(node, 1); }
    insert(node: Sibling, offset: number) {
      const index = children.indexOf(node);
      if (index >= 0) {
        children.splice(index, 1);
        node.moves++;
      }
      children.splice(children.indexOf(this) + offset, 0, node);
      notify();
    }
  }
  const pane = new Sibling("pane");
  const splitter = new Sibling("splitter");
  const anchor = new Sibling("deck");
  children.push(pane, splitter, anchor);
  const args = [anchor, pane, splitter] as unknown as [Element, Element, Element];
  return {
    pane, splitter, anchor, children, args, Sibling,
    order: () => children.map(n => n.name),
    onChange(callback: () => void) { notify = callback; },
  };
}

test("late vertical tabs move before the stationary editor exactly once", () => {
  const d = dock();
  d.anchor.before(new d.Sibling(".v-tab-container"));
  assert.equal(repairDockOrder(...d.args), 1);
  assert.deepEqual(d.order(), [".v-tab-container", "pane", "splitter", "deck"]);
  assert.equal(repairDockOrder(...d.args), 0);
  assert.equal(d.pane.moves, 0);
});

test("interlopers retain order across the splitter, including text nodes", () => {
  const d = dock();
  d.splitter.before(new d.Sibling("first"));
  d.anchor.before(new d.Sibling("#text"));
  d.anchor.before(new d.Sibling("last"));
  assert.equal(repairDockOrder(...d.args), 3);
  assert.deepEqual(d.order(), ["first", "#text", "last", "pane", "splitter", "deck"]);
  assert.equal(d.splitter.moves, 0);
  assert.equal(d.pane.moves, 0);
});

test("only a sibling splitter can be restored from beyond the deck", () => {
  const d = dock();
  d.anchor.after(d.splitter);
  d.splitter.parentElement = null;
  assert.equal(repairDockOrder(...d.args), 0);
  d.splitter.parentElement = d.children;
  assert.equal(repairDockOrder(...d.args), 1);
  assert.deepEqual(d.order(), ["pane", "splitter", "deck"]);
  assert.equal(d.pane.moves, 0);
});

test("guard repairs on mount and direct changes, ignores reentry and cancels on teardown", () => {
  const d = dock();
  let disconnected = 0;
  let cancelled = 0;
  let frame!: () => void;
  let fire!: () => number;
  const win = {
    MutationObserver: class {
      constructor(callback: () => number) { fire = callback; }
      observe(parent: object, options: MutationObserverInit) {
        assert.equal(parent, d.children);
        assert.deepEqual(options, { childList: true });
      }
      disconnect() { disconnected++; }
    },
    requestAnimationFrame(callback: () => void) { frame = callback; return 42; },
    cancelAnimationFrame(id: number) { assert.equal(id, 42); cancelled++; },
  };
  d.anchor.before(new d.Sibling("early"));
  const guard = attachDockOrderGuard(win, ...d.args);
  assert.deepEqual(d.order(), ["early", "pane", "splitter", "deck"]);
  d.anchor.before(new d.Sibling(".v-tab-container"));
  d.anchor.before(new d.Sibling("extra"));
  // Simulate synchronous delivery while the second interloper still needs moving.
  let nested = 0;
  d.onChange(() => { nested++; assert.equal(fire(), 0); });
  assert.equal(fire(), 2);
  assert.equal(nested, 2);
  assert.equal(fire(), 0);
  assert.deepEqual(d.order(), ["early", ".v-tab-container", "extra", "pane", "splitter", "deck"]);
  assert.equal(d.pane.moves, 0);
  guard.destroy();
  guard.destroy();
  assert.equal(disconnected, 1);
  assert.equal(cancelled, 1);
  d.anchor.before(new d.Sibling("late"));
  frame();
  assert.equal(guard.repair(), 0);
  assert.equal(d.splitter.nextSibling?.name, "late");
});

test("protected Ethereal Style vertical rail is never detached/moved; pane moves instead", () => {
  const d = dock();
  const rail = Object.assign(new d.Sibling("style-rail"), {
    nodeType: 1,
    id: "tab-bar-container",
    classList: { contains: (c: string) => c === "v-tab-container" },
  });
  d.anchor.before(rail);
  assert.equal(repairDockOrder(...d.args), 1);
  assert.deepEqual(d.order(), ["style-rail", "pane", "splitter", "deck"]);
  // Ethereal Style's sidebar must NEVER be detached/re-inserted (moves === 0)!
  assert.equal(rail.moves, 0);
  assert.equal(d.pane.moves, 1);
});

test("pane move notifications follow splitter placement and allow immediate repair", () => {
  const d = dock();
  const win = {
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  };
  let moves = 0;
  const guard = attachDockOrderGuard(win, ...d.args, () => {
    moves++;
    assert.equal(d.pane.nextSibling, d.splitter);
    assert.equal(d.splitter.nextSibling, d.anchor);
    d.anchor.after(d.splitter);
    assert.equal(guard.repair(), 1);
  });
  d.anchor.before(new d.Sibling("ordinary"));
  guard.repair();
  d.anchor.after(d.splitter);
  guard.repair();
  assert.equal(moves, 0);

  d.anchor.before(Object.assign(new d.Sibling("style-rail"), { nodeType: 1, id: "tab-bar-container" }));
  guard.repair();
  assert.equal(moves, 1);
  guard.destroy();

  d.pane.parentElement = null;
  Object.assign(d.pane, { querySelector: () => null });
  d.anchor.after(d.splitter);
  assert.equal(repairDockOrder(...d.args, () => {
    assert.equal(d.pane.nextSibling, d.splitter);
    assert.equal(d.splitter.nextSibling, d.anchor);
    moves++;
  }), 1);
  assert.equal(moves, 2);
});

test("empty pane without live editor moves itself rather than detaching late siblings", () => {
  const d = dock();
  (d.pane as any).querySelector = () => null;
  const sibling = new d.Sibling("late-node");
  d.anchor.before(sibling);
  assert.equal(repairDockOrder(...d.args), 1);
  assert.deepEqual(d.order(), ["late-node", "pane", "splitter", "deck"]);
  assert.equal(sibling.moves, 0);
  assert.equal(d.pane.moves, 1);
});

test("startup fallback defers work and allows cancellation without animation frames", async () => {
  const calls: string[] = [];
  const cancel = deferUntilFrame({}, () => calls.push("cancelled"));
  cancel();
  const done = new Promise<void>(resolve => {
    deferUntilFrame({}, () => { calls.push("active"); resolve(); });
  });
  assert.deepEqual(calls, []);
  await done;
  assert.deepEqual(calls, ["active"]);
});
