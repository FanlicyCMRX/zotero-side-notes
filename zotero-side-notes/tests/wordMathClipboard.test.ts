import assert from "node:assert/strict";
import test from "node:test";
import { CleanupManager } from "../src/lifecycle/cleanupManager";
import { buildWordFormulaHtml, mathmlNodeToOmml, OMML_NAMESPACE } from "../src/notes/mathmlToOmml";
import { attachWordMathClipboard, buildWordClipboardPayload } from "../src/notes/wordMathClipboard";

// The Node test runner has no DOM. Model only the tree operations used by
// the converter and the detached clipboard fragment.
class Part {
  parentElement: Part | null = null;
  childNodes: Part[] = [];
  constructor(readonly localName: string, readonly attrs: Record<string, string> = {}, readonly data = "") {}
  get nodeType() { return this.localName === "#text" ? 3 : 1; }
  get children() { return this.childNodes.filter(c => c.nodeType === 1); }
  get firstElementChild() { return this.children[0] ?? null; }
  get nextSibling(): Part | undefined { return this.parentElement?.childNodes[this.index + 1]; }
  get index() { return this.parentElement!.childNodes.indexOf(this); }
  get textContent(): string { return this.data + this.childNodes.map(c => c.textContent).join(""); }
  get innerHTML(): string {
    return this.childNodes.map(c => c.nodeType === 3
      ? c.data.replace(/&/g, "&amp;").replace(/</g, "&lt;")
      : `<${c.localName}>${c.innerHTML}</${c.localName}>`).join("");
  }
  get classList() { return { contains: (s: string) => this.attrs.class?.split(" ").includes(s) ?? false }; }
  getAttribute(key: string) { return this.attrs[key] ?? null; }
  hasAttribute(key: string) { return key in this.attrs; }
  hasChildNodes() { return !!this.childNodes.length; }
  contains(c: Part): boolean { return c === this || !!c.parentElement && this.contains(c.parentElement); }
  matches(selector: string) {
    return selector.split(",").some(s => {
      if (s.startsWith(".")) return this.classList.contains(s.slice(1));
      if (s === 'annotation[encoding="application/x-tex"]')
        return this.localName === "annotation" && this.attrs.encoding === "application/x-tex";
      return this.localName === s;
    });
  }
  closest(s: string): Part | null { return this.matches(s) ? this : this.parentElement?.closest(s) ?? null; }
  querySelectorAll(s: string): Part[] {
    return this.children.flatMap(c => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]);
  }
  querySelector(s: string) { return this.querySelectorAll(s)[0] ?? null; }
  remove() {
    this.parentElement?.childNodes.splice(this.index, 1);
    this.parentElement = null;
  }
  appendChild(c: Part) {
    if (c.localName === "#fragment") {
      for (const child of [...c.childNodes]) this.appendChild(child);
      return;
    }
    c.remove();
    this.childNodes.push(c);
    c.parentElement = this;
  }
  after(c: Part) {
    c.remove();
    this.parentElement!.childNodes.splice(this.index + 1, 0, c);
    c.parentElement = this.parentElement;
  }
  replaceWith(c: Part) { this.after(c); this.remove(); }
  cloneNode(deep = false): Part {
    const result = new Part(this.localName, { ...this.attrs }, this.data);
    if (deep) for (const c of this.childNodes) result.appendChild(c.cloneNode(true));
    return result;
  }
  asElement() { return this as unknown as Element; }
}

const text = (s: string) => new Part("#text", {}, s);
function el(name: string, ...args: (Part | string | Record<string, string>)[]) {
  const node = new Part(name);
  for (const arg of args) {
    if (typeof arg === "string") node.appendChild(text(arg));
    else if (arg instanceof Part) node.appendChild(arg);
    else Object.assign(node.attrs, arg);
  }
  return node;
}
const id = (s: string) => el("mi", s);
const op = (s: string) => el("mo", s);
const num = (n: number) => el("mn", String(n));
const convert = (...nodes: Part[]) => mathmlNodeToOmml(el("math", el("mrow", ...nodes)).asElement());
const run = (s: string) => `<m:r><m:t>${s}</m:t></m:r>`;

test("semantics selects presentation only, escapes XML, and emits the exact inline and display envelopes", () => {
  const math = el("math", el("semantics", el("mrow", id("&<>\"'"), el("span", { class: "katex-html" }, id("duplicate"))),
    el("annotation", "TeX"), el("annotation-xml", id("source"))));
  const escaped = "&amp;&lt;&gt;&quot;&apos;";
  const inline = mathmlNodeToOmml(math.asElement());
  const display = mathmlNodeToOmml(math.asElement(), { display: true });
  assert.equal(inline, `<m:oMath xmlns:m="${OMML_NAMESPACE}">${run(escaped)}</m:oMath>`);
  assert.equal(display, `<m:oMathPara xmlns:m="${OMML_NAMESPACE}"><m:oMath>${run(escaped)}</m:oMath></m:oMathPara>`);
  assert.equal(buildWordFormulaHtml(inline, "&<>\"'", false),
    `<!--[if gte msEquation 12]>${inline}<![endif]--><!--[if !msEquation]--><span class="math">$${escaped}$</span><!--[endif]-->`);
  assert.equal(buildWordFormulaHtml(display, "x", true),
    `<!--[if gte msEquation 12]><p class="MsoNormal">${display}</p><![endif]--><!--[if !msEquation]--><pre class="math">$$x$$</pre><!--[endif]-->`);
});

test("fractions, bevelled fractions and binomials retain both arguments", () => {
  for (const thickness of ["0", "0px", "0em", "0pt", "1px", ""]) {
    const result = convert(el("mfrac", { linethickness: thickness }, num(1), num(2)));
    assert.ok(result.includes(`<m:type m:val="${thickness.startsWith("0") ? "noBar" : "bar"}"/>`));
    assert.ok(result.includes(`<m:num>${run("1")}</m:num><m:den>${run("2")}</m:den>`));
  }
  assert.match(convert(el("mfrac", { bevelled: "true" }, id("a"), id("b"))), /<m:type m:val="skw"/);
});

test("radical degrees and script slots", () => {
  assert.ok(convert(el("msqrt", id("a"), id("b"))).includes(
    `<m:radPr><m:degHide m:val="on"/></m:radPr><m:deg/><m:e>${run("a")}${run("b")}</m:e>`));
  assert.ok(convert(el("mroot", id("x"), num(3))).includes(`<m:deg>${run("3")}</m:deg><m:e>${run("x")}</m:e>`));
  for (const [tag, word] of [["msub", "sSub"], ["msup", "sSup"], ["msubsup", "sSubSup"]]) {
    const result = convert(el(tag, id("x"), num(1), ...(tag === "msubsup" ? [num(2)] : [])));
    assert.ok(result.includes(`<m:${word}><m:e>${run("x")}</m:e>`));
    if (tag.includes("sub")) assert.ok(result.includes(`<m:sub>${run("1")}</m:sub>`));
    if (tag.includes("sup")) assert.ok(result.includes(`<m:sup>${run(tag === "msup" ? "1" : "2")}</m:sup>`));
  }
});

test("n-ary operators keep limits and consume adjacent factors exactly once, stopping at separators", () => {
  for (const [tag, symbol, location] of [["munderover", "∑", "undOvr"], ["msubsup", "∫", "subSup"]]) {
    const result = convert(el(tag, op(symbol), num(0), id("n")), id("x"), id("y"), op("+"), num(2));
    assert.ok(result.includes(`<m:naryPr><m:chr m:val="${symbol}"/><m:limLoc m:val="${location}"/>`));
    assert.ok(result.includes(`<m:sub>${run("0")}</m:sub><m:sup>${run("n")}</m:sup><m:e>${run("x")}${run("y")}</m:e></m:nary>${run("+")}${run("2")}`));
  }
  for (const tag of ["msub", "munder", "msup", "mover"]) {
    const result = convert(el(tag, op("∏"), id("i")), op("("), id("x"), op("+"), num(1), op(")"), op("="), id("z"));
    const hidden = tag === "msup" || tag === "mover" ? "sub" : "sup";
    assert.ok(result.includes(`<m:${hidden}Hide m:val="on"/>`));
    assert.ok(result.includes(`</m:d></m:e></m:nary>${run("=")}`));
  }
  assert.match(convert(el("mstyle", { displaystyle: "true" }, op("∑"), id("x"))), /limLoc m:val="undOvr"/);
});

test("Word combining accents, bars, braces and generic lower and upper limits", () => {
  for (const [glyph, mark] of [["^", "\u0302"], ["ˆ", "\u0302"], ["→", "\u20d7"], ["¯", "\u0305"],
    ["ˉ", "\u0305"], ["ˊ", "\u0301"], ["⃗", "\u20d7"], ["˚", "\u030a"],
    ["˜", "\u0303"], ["˙", "\u0307"], ["¨", "\u0308"], ["ˇ", "\u030c"], ["´", "\u0301"], ["ˋ", "\u0300"], ["˘", "\u0306"]]) {
    const result = convert(el("mover", { accent: "true" }, id("x"), op(glyph)));
    assert.ok(result.includes(`<m:acc><m:accPr><m:chr m:val="${mark}"/>`));
  }
  for (const [tag, glyph, brace, pos] of [["mover", "‾", "⏞", "top"], ["munder", "_", "⏟", "bot"]]) {
    assert.ok(convert(el(tag, id("x"), op(glyph))).includes(`<m:bar><m:barPr><m:pos m:val="${pos}"/>`));
    assert.ok(convert(el(tag, id("x"), op(brace))).includes(`<m:groupChr><m:groupChrPr><m:chr m:val="${brace}"/>`));
  }
  assert.match(convert(el("munderover", op("lim"), id("x"), id("y"))), /<m:limUpp><m:e><m:limLow>/);
});

test("KaTeX nested operator tokens preserve overset, underset and stretchy underline", () => {
  const result = convert(el("mo", el("mover", el("mo", op("=")), op("!"))),
    el("mi", el("munder", el("mo", id("y")), id("x"))),
    el("munder", { accentunder: "true" }, id("z"), el("mo", { stretchy: "true" }, "‾")));
  assert.ok(result.includes(`<m:limUpp><m:e>${run("=")}</m:e><m:lim>${run("!")}</m:lim>`));
  assert.ok(result.includes(`<m:limLow><m:e>${run("y")}</m:e><m:lim>${run("x")}</m:lim>`));
  assert.ok(result.includes('<m:bar><m:barPr><m:pos m:val="bot"/>'));
});

test("inherited styles, overrides, text whitespace, phantom and padded content", () => {
  for (const variant of ["double-struck", "script", "fraktur", "sans-serif", "monospace"]) {
    assert.ok(convert(el("mstyle", { mathvariant: variant }, el("mpadded", id("x")))).includes(`<m:scr m:val="${variant}"/>`));
  }
  for (const [variant, val] of [["normal", "p"], ["bold", "b"], ["bold-italic", "bi"]]) {
    assert.ok(convert(el("mi", { mathvariant: variant }, "x")).includes(`<m:sty m:val="${val}"/>`));
  }
  const result = convert(el("mtext", "  if  "), el("mspace"), el("mphantom", id("a")));
  assert.ok(result.includes('<m:nor/></m:rPr><m:t xml:space="preserve">  if  </m:t>'));
  assert.ok(result.includes('<m:t xml:space="preserve"> </m:t>'));
  assert.match(result, /<m:phant>.*<m:show m:val="off"/);
});

test("delimiters, cases with an invisible close, ragged matrices, and enclosures", () => {
  for (const pair of ["()", "[]", "{}", "||", "‖‖", "⟨⟩", "⌈⌉", "⌊⌋"]) {
    const result = convert(op(pair[0]), id("x"), op(pair[1]));
    assert.ok(result.includes(`<m:d><m:dPr><m:begChr m:val="${pair[0]}"/>`));
    assert.ok(result.includes(`<m:endChr m:val="${pair[1]}"/>`));
  }
  const table = el("mtable", el("mtr", el("mtd", id("x")), el("mtd", num(1))), el("mtr", el("mtd", id("y"))));
  const result = convert(op("{"), table);
  assert.match(result, /<m:endChr m:val=""\/>.*<m:m><m:mPr>.*<m:mcs>.*<m:count m:val="2"/);
  assert.equal(result.match(/<m:mr>/g)?.length, 2);
  assert.match(result, /<m:e><\/m:e><\/m:mr>/);
  assert.match(convert(el("mfenced", { open: '"&', close: ">" }, id("x"), id("y"))), /&quot;&amp;.*&gt;/);
  assert.match(convert(el("menclose", { notation: "box" }, id("a"))), /<m:borderBox>/);
  assert.match(convert(el("menclose", { notation: "updiagonalstrike" }, id("a"))), /<m:strikeBLTR m:val="on"/);
});

class SelectionRange {
  collapsed = false;
  get commonAncestorContainer() {
    let node: Part | null = this.startContainer;
    while (node && !node.contains(this.endContainer)) node = node.parentElement;
    return node;
  }
  constructor(public startContainer: Part, public endContainer = startContainer,
              private start = 0, private end = endContainer.childNodes.length) {}
  cloneRange() { return new SelectionRange(this.startContainer, this.endContainer, this.start, this.end); }
  setStartBefore(node: Part) { this.startContainer = node.parentElement!; this.start = node.index; }
  setEndAfter(node: Part) { this.endContainer = node.parentElement!; this.end = node.index + 1; }
  cloneContents() {
    assert.equal(this.startContainer, this.endContainer);
    return el("#fragment", ...this.startContainer.childNodes.slice(this.start, this.end).map(c => c.cloneNode(true)));
  }
}

function formula(latex: string, presentation: Part, display = false) {
  return el(display ? "math-display" : "math-inline",
    el("span", { class: "math-src" }, "inactive"),
    el("math", el("semantics", presentation, el("annotation", { encoding: "application/x-tex" }, latex))),
    el("span", { class: "katex-html" }, "rendered"));
}

function fixture(...blocks: Part[]) {
  const root = el("div", { class: "ProseMirror" }, ...blocks);
  const doc = {
    createElement: (name: string) => el(name),
    createTextNode: text,
    querySelector: (s: string) => root.matches(s) ? root : null,
  } as unknown as Document;
  const range = new SelectionRange(root);
  const payload = (r = range) => buildWordClipboardPayload(doc, root.asElement(), r as unknown as Range);
  return { doc, root, range, payload };
}

test("mixed Chinese and English clipboard retains prose, actual line breaks, two Word equations and Zotero fallbacks", () => {
  const ui = ["ProseMirror-separator", "ProseMirror-trailingBreak", "zsn-code-overlay-bar", "zsn-img-overlay",
    "zsn-img-popover", "zsn-staged-layer", "zsn-anchor-flash-layer"].map(name => el("span", { class: name }, "UI"));
  const { payload, root } = fixture(
    el("p", "设 ", formula("x<y", el("mrow", id("x"), op("<"), id("y"))), " then", el("br"), "得到", ...ui),
    formula("\\frac{1}{2}", el("mfrac", num(1), num(2)), true), el("p", "Done."));
  const original = root.innerHTML;
  const value = payload()!;
  assert.equal(value.formulaCount, 2);
  assert.equal(value.text, "设 $x<y$ then\n得到\n$$\\frac{1}{2}$$\nDone.");
  assert.ok(value.html.includes(`xmlns:m="${OMML_NAMESPACE}"`));
  assert.match(value.html, /<body><!--StartFragment--><p>设 /);
  assert.match(value.html, /<!--EndFragment--><\/body><\/html>$/);
  assert.equal(value.html.match(/<!--\[if gte msEquation 12\]>/g)?.length, 2);
  assert.ok(value.html.includes('<!--[if !msEquation]--><span class="math">$x&lt;y$</span><!--[endif]-->'));
  assert.ok(value.html.includes('<p class="MsoNormal"><m:oMathPara'));
  assert.ok(value.html.includes('<pre class="math">$$\\frac{1}{2}$$</pre>'));
  assert.doesNotMatch(value.html, /katex|math-src|ZSN_MATH|&lt;!--|UI|rendered|inactive/);
  assert.equal(root.innerHTML, original);
});

test("partial KaTeX selection expands on a clone without changing either live boundary", () => {
  const math = formula("x", id("x"));
  const { payload } = fixture(el("p", "before", math, "after"));
  const a = math.querySelector("mi")!.childNodes[0];
  const b = math.querySelector(".katex-html")!.childNodes[0];
  const range = new SelectionRange(a, b);
  assert.equal(payload(range)?.text, "$x$");
  assert.equal(range.startContainer, a);
  assert.equal(range.endContainer, b);
});

test("display inside a paragraph splits surrounding prose without nested paragraphs", () => {
  const { payload } = fixture(el("p", "before", formula("x", id("x"), true), "after"));
  const value = payload()!;
  assert.equal(value.text, "before\n$$x$$\nafter");
  assert.ok(value.html.includes('<p>before</p><!--[if gte msEquation 12]><p class="MsoNormal">'));
  assert.ok(value.html.includes('<!--[endif]--><p>after</p>'));
});

test("ordinary, collapsed, out-of-root and source selections stay native", () => {
  const ordinary = fixture(el("p", "ordinary"));
  ordinary.range.cloneRange = () => assert.fail("plain text should bypass the clipboard converter");
  assert.equal(ordinary.payload(), null);
  const math = formula("x", id("x"));
  const { payload, range, root } = fixture(math);
  range.collapsed = true;
  assert.equal(payload(), null);
  assert.equal(payload(new SelectionRange(root, el("div"))), null);
  assert.equal(payload(new SelectionRange(math.querySelector(".math-src")!.childNodes[0])), null);
});

test("missing MathML uses escaped LaTeX for the Word run and raw text for plain copy", () => {
  const source = "a&<>\"'$&";
  const value = fixture(el("math-inline", { "data-latex": source })).payload()!;
  assert.ok(value.html.includes(run("a&amp;&lt;&gt;&quot;&apos;$&amp;")));
  assert.equal(value.text, "$" + source + "$");
  const error = el("math-inline", el("span", { class: "math-src" }), el("span", { class: "katex-error" }, "\\bad"));
  assert.equal(fixture(error).payload()?.text, "$\\bad$");
});

test("capture listener writes both formats only when enabled and releases on cleanup", () => {
  const { doc, range } = fixture(formula("x", id("x")));
  const scope = new CleanupManager();
  let enabled = false, ranges = 1, propagated = 0;
  const win = Object.assign(new EventTarget(), {
    getSelection: () => ({ rangeCount: ranges, getRangeAt: () => range }),
  });
  const add = win.addEventListener.bind(win);
  win.addEventListener = (name, handler, options) => {
    assert.equal(name, "copy");
    assert.equal(typeof options === "boolean" ? options : options?.capture, true);
    add(name, handler, options);
  };
  attachWordMathClipboard({ iframeWin: win as unknown as Window, iframeDoc: doc, scope, isEnabled: () => enabled });
  add("copy", () => propagated++);
  const writes = new Map<string, string>();
  function copy(withData = true) {
    const event = new Event("copy", { cancelable: true });
    if (withData) Object.assign(event, { clipboardData: { setData: (k: string, v: string) => writes.set(k, v) } });
    win.dispatchEvent(event);
    return event.defaultPrevented;
  }
  assert.equal(copy(), false);
  enabled = true;
  assert.equal(copy(false), false);
  ranges = 0;
  assert.equal(copy(), false);
  assert.equal(writes.size, 0);
  ranges = 1;
  assert.equal(copy(), true);
  assert.equal(propagated, 3);
  assert.equal(writes.get("text/plain"), "$x$");
  assert.match(writes.get("text/html")!, /<m:oMath /);
  writes.clear();
  scope.runAll();
  assert.equal(copy(), false);
  assert.equal(writes.size, 0);
  assert.equal(propagated, 4);
});
