import assert from "node:assert/strict";
import test from "node:test";
import { attachNoteSelectionSync } from "../src/capture/noteToAiBridge";
import { CleanupManager } from "../src/lifecycle/cleanupManager";
import type { NoteSelectionOptions } from "../src/types";

function selection(html: string, protectedEnd = "", popup?: { hidden: boolean; width: number }) {
  const editor = { nodeType: 1, closest: (s: string) => s.includes(".primary-editor") ? {} : null };
  const end = { nodeType: 1, closest: (s: string) => s.split(", ").includes(protectedEnd) ? {} : null };
  const range = {
    commonAncestorContainer: editor, startContainer: editor, endContainer: end,
    cloneRange() { return this; }, setEndAfter() {}, cloneContents: () => html, toString: () => " selected ",
  };
  const doc = Object.assign(new EventTarget(), {
    createElementNS: () => ({ innerHTML: html, append() {}, querySelector: () => null, querySelectorAll: () => [] }),
    querySelectorAll: (s: string) => popup && s.includes(".popup-container .popup")
      ? [{ hidden: popup.hidden, getBoundingClientRect: () => ({ width: popup.width, height: 12 }) }] : [],
  });
  let flush = () => {};
  const win = Object.assign(new EventTarget(), {
    getSelection: () => ({ rangeCount: 1, getRangeAt: () => range }),
    setTimeout(fn: () => void) { flush = fn; return 1; }, clearTimeout() {},
  });
  const cleanup = new CleanupManager();
  const seen: NoteSelectionOptions[] = [];
  attachNoteSelectionSync(win as unknown as Window, doc as unknown as Document, cleanup, (text, opts) => {
    if (text && opts) {
      assert.match(text, /selected/);
      seen.push(opts);
    }
  });
  doc.dispatchEvent(Object.assign(new Event("mousedown"), { altKey: true }));
  win.dispatchEvent(new Event("blur"));
  for (const key of ["Escape", "Control", "Alt", "Meta", "Shift", "Tab"]) {
    doc.dispatchEvent(Object.assign(new Event("keyup"), { key }));
    flush();
  }
  assert.equal(seen.length, 0);
  win.dispatchEvent(new Event("mouseup"));
  flush();
  cleanup.runAll();
  assert.equal(seen.length, 1);
  assert.ok(!seen[0].append);
  return seen[0].suppressPdfLink;
}

test("protected endpoints keep AI text but suppress PDF linking while normal text and lists allow linking", () => {
  for (const selector of ["span.highlight[data-annotation]", "span.underline[data-annotation]",
    "[data-citation]", ".citation", "a[href]", "span.math", ".katex", "[data-latex]", "img", "pre", "code"]) {
    assert.equal(selection(" selected ", selector), true, selector);
  }
  for (const html of ['<span class="highlight" data-annotation="x">selected</span>',
    '<span class="underline" data-annotation="x">selected</span>', '<span class="citation">selected</span>',
    '<a href="x">selected</a>', '<span class="math">selected</span>', "<code>selected</code>"]) {
    assert.equal(selection(html), true, html);
  }
  // Single or multi-line paragraphs, bullet items, headings, and blockquotes allow PDF linking
  assert.equal(selection("<p>selected<br>more</p>"), false);
  assert.equal(selection("<p>selected</p><p>more</p>"), false);
  assert.equal(selection("<ul><li>selected</li><li>more</li></ul>"), false);
  assert.equal(selection("selected", "li"), false);
  assert.equal(selection("selected", "h2"), false);
  assert.equal(selection("selected", "blockquote"), false);
});

test("mixed bullet selections keep normal prose linkable", () => {
  for (const protectedHtml of [
    '<span class="underline" data-annotation="x">linked</span>',
    '<span class="math">x</span>', "<code>code</code>", '<span class="citation">cite</span>',
  ]) {
    assert.equal(selection(`<ul><li>selected ${protectedHtml}</li><li>more</li></ul>`), false);
  }
});

test("drag release outside the frame and lost mouseup recover a clipped multi-bullet selection", () => {
  const host = new EventTarget();
  const linked = { nodeType: 3, nodeValue: "linked", parentElement: {
    closest: (s: string) => s.includes("[data-annotation]") ? {} : null,
  } };
  const text = { nodeType: 3, nodeValue: "more" };
  const root = { nodeType: 1, childNodes: [linked, text], closest: (s: string) => s.includes(".primary-editor") ? {} : null };
  const range = {
    commonAncestorContainer: root, startContainer: linked, startOffset: 0, endContainer: text, endOffset: 4,
    cloneRange() { return this; }, cloneContents: () => "linked more", toString: () => "linked more",
    getBoundingClientRect: () => ({ left: 5, right: 35, top: -60, bottom: 600, width: 30, height: 660 }),
  };
  const doc = Object.assign(new EventTarget(), {
    createElementNS: () => ({ innerHTML: "linked more", append() {}, querySelector: () => null, querySelectorAll: () => [] }),
  });
  let pending: (() => void) | undefined;
  const win = Object.assign(new EventTarget(), {
    getSelection: () => ({ rangeCount: 1, getRangeAt: () => range }),
    setTimeout(fn: () => void) { pending = fn; return 1; }, clearTimeout() { pending = undefined; },
  });
  const cleanup = new CleanupManager();
  const seen: NoteSelectionOptions[] = [];
  attachNoteSelectionSync(win as unknown as Window, doc as unknown as Document, cleanup,
    (_, opts) => { if (opts) seen.push(opts); }, () => ({ left: 10, top: 80, height: 250 }), host as Window);
  const flush = () => { const fn = pending; pending = undefined; fn?.(); };
  for (const [target, type] of [[host, "mouseup"], [host, "pointerup"], [win, "pointerup"], [doc, "mousemove"]] as const) {
    doc.dispatchEvent(new Event("mousedown"));
    doc.dispatchEvent(new Event("selectionchange"));
    assert.equal(pending, undefined);
    if (target === host && type === "pointerup") win.dispatchEvent(new Event("blur"));
    target.dispatchEvent(Object.assign(new Event(type), { buttons: 0 }));
    flush();
    doc.dispatchEvent(new Event("selectionchange"));
    flush();
  }
  assert.equal(seen.length, 8);
  host.dispatchEvent(new Event("mouseup"));
  assert.equal(pending, undefined);
  assert.equal(seen[0].suppressPdfLink, false);
  assert.deepEqual(seen[0].viewportRect, { left: 15, right: 45, top: 80, bottom: 330, width: 30, height: 250 });
  cleanup.runAll();
});

test("only a visible native popup suppresses PDF linking for plain text", () => {
  assert.equal(selection("selected", "", { hidden: false, width: 40 }), true);
  assert.equal(selection("selected", "", { hidden: true, width: 40 }), false);
  assert.equal(selection("selected", "", { hidden: false, width: 0 }), false);
});
