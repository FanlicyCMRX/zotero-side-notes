import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  computeContentHash,
  convertToNoteHtml,
  extractCleanTextWithMath,
  markdownToNoteHtml,
  sanitizeHtmlForZotero,
} from "../src/capture/contentConverter";
import {
  IdempotencyGuard,
  makeStableKey,
  parseStableKey,
  resolveTargetNote,
} from "../src/notes/bindingPolicy";
import type {
  BindingState,
  CapturePayload,
  NoteSummary,
  PaperContext,
  StableItemKey,
} from "../src/types";

/* -------------------------------------------------------------------------- */
/* Test helpers                                                               */
/* -------------------------------------------------------------------------- */

function makeNote(params: {
  itemID: number;
  stableKey: StableItemKey;
  kind: NoteSummary["kind"];
  parentStableKey?: StableItemKey | null;
  dateModified?: string;
  editable?: boolean;
  title?: string;
}): NoteSummary {
  const parsed = parseStableKey(params.stableKey);
  return {
    itemID: params.itemID,
    stableKey: params.stableKey,
    libraryID: parsed ? parsed.libraryID : 1,
    itemKey: parsed ? parsed.itemKey : params.stableKey,
    title: params.title ?? "Test Note",
    kind: params.kind,
    parentStableKey: params.parentStableKey ?? null,
    dateModified: params.dateModified ?? "2024-01-01T00:00:00Z",
    editable: params.editable ?? true,
  };
}

function makePaper(overrides: Partial<PaperContext> = {}): PaperContext {
  return {
    tabID: "tab-1",
    windowType: "reader",
    attachmentItemID: 10,
    targetItemID: 11,
    targetStableKey: "1:PAPER001",
    libraryID: 1,
    paperTitle: "Test Paper",
    editable: true,
    ...overrides,
  };
}

function makeState(overrides: Partial<BindingState> = {}): BindingState {
  return {
    perPaperBindings: {},
    pinMode: false,
    pinnedNoteStableKey: null,
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Hashing                                                                    */
/* -------------------------------------------------------------------------- */

describe("computeContentHash", () => {
  it("is deterministic and normalizes whitespace", () => {
    const a = computeContentHash("  Hello   world\n\nfrom Zotero  ");
    const b = computeContentHash("Hello world from Zotero");
    assert.equal(a, b);
    assert.match(a, /^[0-9a-f]{16}$/);
  });

  it("changes when normalized content changes", () => {
    assert.notEqual(computeContentHash("alpha beta"), computeContentHash("alpha gamma"));
  });
});

/* -------------------------------------------------------------------------- */
/* HTML sanitization                                                          */
/* -------------------------------------------------------------------------- */

describe("sanitizeHtmlForZotero", () => {
  it("extracts inline KaTeX annotation LaTeX before stripping rendering spans", () => {
    const raw =
      '<p>Before <span class="katex"><span class="katex-mathml">' +
      "<math><semantics><mrow><mi>x</mi></mrow>" +
      '<annotation encoding="application/x-tex">x^2 + 1</annotation>' +
      "</semantics></math></span>" +
      '<span class="katex-html" aria-hidden="true">x2+1</span></span> after</p>';

    const result = sanitizeHtmlForZotero(raw);
    assert.equal(result.hasMath, true);
    assert.ok(result.html.includes('<span class="math">$x^2 + 1$</span>'));
    assert.ok(result.html.includes("Before"));
    assert.ok(result.html.includes("after"));
    assert.ok(!result.html.includes("katex"));
    assert.ok(!result.html.includes("x2+1"));
  });

  it("extracts display KaTeX annotation LaTeX as a Zotero native pre.math display formula", () => {
    const raw =
      '<div class="math-wrapper"><span class="katex-display">' +
      '<span class="katex"><span class="katex-mathml">' +
      '<math><semantics><mrow></mrow>' +
      '<annotation encoding="application/x-tex">\\int_0^1 x\\,dx</annotation>' +
      "</semantics></math></span>" +
      '<span class="katex-html" aria-hidden="true">integral</span>' +
      "</span></span></div>";

    const result = sanitizeHtmlForZotero(raw);
    assert.equal(result.hasMath, true);
    assert.ok(result.html.includes('<pre class="math">$$\\int_0^1 x\\,dx$$</pre>'));
    assert.ok(!result.html.includes("katex"));
    assert.ok(!result.html.includes("integral"));
  });

  it("extracts [data-latex] elements (inline and display) and HTML-decodes them", () => {
    const inline = sanitizeHtmlForZotero(
      '<p>Inline <span data-latex="a^2 + b^2 = c^2">rendered a² + b² = c²</span></p>'
    );
    assert.equal(inline.hasMath, true);
    assert.ok(inline.html.includes('<span class="math">$a^2 + b^2 = c^2$</span>'));
    assert.ok(!inline.html.includes("rendered a²"));

    const display = sanitizeHtmlForZotero(
      '<div data-latex="\\sum_{i=1}^n i &lt; \\infty" data-display="block">rendered sum</div>'
    );
    assert.equal(display.hasMath, true);
    assert.ok(display.html.includes('<pre class="math">$$\\sum_{i=1}^n i &lt; \\infty$$</pre>'));
    assert.ok(!display.html.includes("rendered sum"));
  });

  it("detects valid dollar math in raw HTML without flagging currency", () => {
    const math = sanitizeHtmlForZotero("<p>$E = mc^2$</p>");
    assert.equal(math.hasMath, true);
    assert.ok(math.html.includes("$E = mc^2$"));

    const currency = sanitizeHtmlForZotero("<p>Costs $100 and $200 per unit, only $50 each.</p>");
    assert.equal(currency.hasMath, false);
    assert.ok(currency.html.includes("$100 and $200"));
  });

  it("upgrades raw inline and display math syntax into Zotero native math markup", () => {
    const inline = sanitizeHtmlForZotero(
      "<p>Energy $E=mc^2$ and \\(a+b\\) here.</p>"
    );
    assert.equal(inline.hasMath, true);
    assert.ok(inline.html.includes('<span class="math">$E=mc^2$</span>'));
    assert.ok(inline.html.includes('<span class="math">$a+b$</span>'));

    const displayBracket = sanitizeHtmlForZotero("<p>\\[x^2+y^2=1\\]</p>");
    assert.equal(displayBracket.hasMath, true);
    assert.ok(
      displayBracket.html.includes('<pre class="math">$$x^2+y^2=1$$</pre>')
    );
    assert.ok(!displayBracket.html.includes("<p>"));

    const displayDollar = sanitizeHtmlForZotero("<p>$$E=mc^2$$</p>");
    assert.equal(displayDollar.hasMath, true);
    assert.ok(
      displayDollar.html.includes('<pre class="math">$$E=mc^2$$</pre>')
    );
    assert.ok(!displayDollar.html.includes("<p>"));
  });

  it("keeps inline display math inside a paragraph without nesting pre inside p", () => {
    const result = sanitizeHtmlForZotero("<p>Before $$x^2$$ after</p>");
    assert.equal(result.hasMath, true);
    assert.ok(result.html.includes('<span class="math">$x^2$</span>'));
    assert.ok(result.html.includes("<p>"));
    assert.ok(!result.html.includes("<pre"));
  });

  it("never double-wraps already-valid Zotero math markup", () => {
    const raw =
      '<p>Keep <span class="math">$x^2$</span> and <span class="math">$a+b$</span></p>' +
      '<pre class="math">$$y = mx + b$$</pre>';
    const result = sanitizeHtmlForZotero(raw);
    assert.equal(result.hasMath, true);
    assert.ok(result.html.includes('<span class="math">$x^2$</span>'));
    assert.ok(result.html.includes('<span class="math">$a+b$</span>'));
    assert.ok(
      result.html.includes('<pre class="math">$$y = mx + b$$</pre>')
    );
    assert.ok(!result.html.includes("$$x^2$"));
    assert.ok(!result.html.includes("$<span"));
  });

  it("does not convert currency inside HTML into math", () => {
    const result = sanitizeHtmlForZotero(
      "<p>It costs $100 and $200, or $50.</p>"
    );
    assert.equal(result.hasMath, false);
    assert.ok(result.html.includes("$100 and $200"));
    assert.ok(result.html.includes("$50"));
    assert.ok(!result.html.includes('<span class="math">'));
  });

  it("extracts Zotero math-inline and math-display annotations", () => {
    const raw =
      '<p>Inline <math-inline><span class="katex"><span class="katex-mathml">' +
      "<math><semantics><mrow><mi>x</mi></mrow>" +
      '<annotation encoding="application/x-tex">x^2</annotation>' +
      "</semantics></math></span>" +
      '<span class="katex-html" aria-hidden="true">x2</span></span></math-inline> done</p>' +
      '<math-display><span class="katex"><span class="katex-mathml">' +
      "<math><semantics><mrow></mrow>" +
      '<annotation encoding="application/x-tex">\\sum_{i=1}^n i</annotation>' +
      "</semantics></math></span>" +
      '<span class="katex-html" aria-hidden="true">sum i</span></span></math-display>';

    const result = sanitizeHtmlForZotero(raw);
    assert.equal(result.hasMath, true);
    assert.ok(result.html.includes('<span class="math">$x^2$</span>'));
    assert.ok(
      result.html.includes('<pre class="math">$$\\sum_{i=1}^n i$$</pre>')
    );
    assert.ok(!result.html.includes("katex"));
    assert.ok(!result.html.includes("x2"));
    assert.ok(!result.html.includes("sum i"));
  });

  it("extracts math-inline from .math-src or plain inner text", () => {
    const src = sanitizeHtmlForZotero(
      '<p><math-inline><span class="math-src">a^2+b^2</span></math-inline></p>'
    );
    assert.equal(src.hasMath, true);
    assert.ok(src.html.includes('<span class="math">$a^2+b^2$</span>'));

    const plain = sanitizeHtmlForZotero(
      "<p><math-inline>x &lt; y</math-inline></p>"
    );
    assert.equal(plain.hasMath, true);
    assert.ok(plain.html.includes('<span class="math">$x &lt; y$</span>'));
  });

  it("wraps bare partial-selection list items in a ul", () => {
    const result = sanitizeHtmlForZotero("<li>one</li><li>two</li>");
    assert.ok(result.html.includes("<ul><li>one</li><li>two</li></ul>"));
  });

  it("wraps bare partial-selection table rows in table > tbody", () => {
    const result = sanitizeHtmlForZotero("<tr><td>A</td></tr>");
    assert.ok(
      result.html.includes("<table><tbody><tr><td>A</td></tr></tbody></table>")
    );
  });

  it("wraps bare partial-selection table cells in table > tbody > tr", () => {
    const result = sanitizeHtmlForZotero("<td>A</td><td>B</td>");
    assert.ok(
      result.html.includes(
        "<table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>"
      )
    );
  });

  it("strips empty p/span wrappers but keeps br and hr", () => {
    const result = sanitizeHtmlForZotero(
      "<p></p><span></span><p>   </p><p>keep<br></p><hr>"
    );
    assert.ok(result.html.includes("<p>keep<br></p>"));
    assert.ok(result.html.includes("<hr>"));
    assert.ok(!result.html.includes("<p></p>"));
    assert.ok(!result.html.includes("<span></span>"));
  });

  it("removes scripts, styles, dangerous embeds, UI noise buttons and event attributes", () => {
    const raw = [
      '<p onclick="alert(1)">Hello <a href="javascript:alert(2)">bad</a> ',
      '<a href="https://example.com/ok">good</a> ',
      '<a href="zotero://select/library/items/ABC">zotero</a> ',
      '<a href="mailto:test@example.com">mail</a></p>',
      '<script>window.evil = "xss";</script>',
      "<style>.x { color: red; }</style>",
      '<iframe src="https://evil.example/frame"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
      '<form action="https://evil.example"><input name="q"><textarea>bad</textarea></form>',
      '<svg><circle cx="1" cy="1" r="1"></circle></svg>',
      '<button class="gpt-latex-copy" onclick="steal()">Copy LaTeX</button>',
      '<button class="code-copy-btn">Copy code</button>',
      '<button class="zsn-gpt-insert-btn">Insert</button>',
      '<div class="gpt-html-copy"><span>HTML copy</span></div>',
      '<div ONCLICK=\'evil()\'>kept text</div>',
      '<img src="javascript:alert(3)" onerror="evil()">',
    ].join("\n");

    const result = sanitizeHtmlForZotero(raw);

    assert.ok(result.html.includes("Hello"));
    assert.ok(result.html.includes("kept text"));
    assert.ok(result.html.includes('<a href="https://example.com/ok">good</a>'));
    assert.ok(result.html.includes('<a href="zotero://select/library/items/ABC">zotero</a>'));
    assert.ok(result.html.includes('<a href="mailto:test@example.com">mail</a>'));

    for (const forbidden of [
      "<script",
      "</script",
      "<style",
      "<iframe",
      "<object",
      "<embed",
      "<form",
      "<input",
      "<textarea",
      "<svg",
      "onclick",
      "ONCLICK",
      "onerror",
      "javascript:",
      "gpt-latex-copy",
      "code-copy-btn",
      "zsn-gpt-insert-btn",
      "gpt-html-copy",
      "Copy LaTeX",
      "Copy code",
      "HTML copy",
      "window.evil",
    ]) {
      assert.ok(!result.html.includes(forbidden), `expected output not to contain ${forbidden}`);
    }
  });

  it("preserves allowed ProseMirror-compatible tags and strips unsupported ones", () => {
    const raw =
      "<section><h2>Title</h2><p><strong>B</strong> <em>I</em> <u>U</u> <s>S</s> " +
      "<code>c</code></p><pre><code>line</code></pre><blockquote><p>q</p></blockquote>" +
      "<ul><li>one</li></ul><ol><li>two</li></ol>" +
      "<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>D</td></tr></tbody></table>" +
      "<hr><p>a<br>b</p><font color=red>plain</font></section>";

    const result = sanitizeHtmlForZotero(raw);
    assert.ok(result.html.includes("<h2>Title</h2>"));
    assert.ok(result.html.includes("<strong>B</strong>"));
    assert.ok(result.html.includes("<em>I</em>"));
    assert.ok(result.html.includes("<code>c</code>"));
    assert.ok(result.html.includes("<blockquote><p>q</p></blockquote>"));
    assert.ok(result.html.includes("<ul><li>one</li></ul>"));
    assert.ok(result.html.includes("<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>D</td></tr></tbody></table>"));
    assert.ok(result.html.includes("<hr>"));
    assert.ok(result.html.includes("<br>"));
    assert.ok(result.html.includes("plain"));
    assert.ok(!result.html.includes("<section"));
    assert.ok(!result.html.includes("<font"));
  });
});

/* -------------------------------------------------------------------------- */
/* Clean selected text with math                                              */
/* -------------------------------------------------------------------------- */

describe("extractCleanTextWithMath", () => {
  it("extracts accurate $...$ and $$...$$ while dropping KaTeX visual glyphs", () => {
    const raw =
      "<note-editor>" +
      "<p>Energy is <math-inline>" +
      '<span class="katex"><span class="katex-mathml">' +
      "<math><semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi>" +
      "<msup><mi>c</mi><mn>2</mn></msup></mrow>" +
      '<annotation encoding="application/x-tex">E = mc^2</annotation>' +
      "</semantics></math></span>" +
      '<span class="katex-html" aria-hidden="true">E=mc2</span>' +
      "</span></math-inline> and matter.</p>" +
      '<pre class="math">$$\\int_0^1 x\\,dx$$</pre>' +
      '<p>See <span class="katex"><span class="katex-mathml"><math><semantics>' +
      '<annotation encoding="application/x-tex">\\alpha + \\beta</annotation>' +
      "</semantics></math></span>" +
      '<span class="katex-html" aria-hidden="true">α+β</span></span> below.</p>' +
      "<ul><li>first</li><li>second</li></ul>" +
      '<button class="gpt-latex-copy">Copy LaTeX</button>' +
      "<script>window.evil = 'xss';</script>" +
      "</note-editor>";

    const text = extractCleanTextWithMath(raw);
    assert.ok(text.includes("Energy is $E = mc^2$ and matter."));
    assert.ok(text.includes("$$\\int_0^1 x\\,dx$$"));
    assert.ok(text.includes("See $\\alpha + \\beta$ below."));
    assert.ok(text.includes("- first"));
    assert.ok(text.includes("- second"));
    assert.ok(!text.includes("E=mc2"));
    assert.ok(!text.includes("katex"));
    assert.ok(!text.includes("Copy LaTeX"));
    assert.ok(!text.includes("window.evil"));
    assert.ok(!/\n{3,}/.test(text));
  });

  it("handles display math tags, preserves native math spans, and falls back cleanly", () => {
    const raw =
      '<p>Before <span class="math">$x^2$</span> after</p>' +
      "<math-display>" +
      '<annotation encoding="application/x-tex">a^2+b^2=c^2</annotation>' +
      "</math-display>" +
      "<pre><code>const x = $y$;</code></pre>";

    const text = extractCleanTextWithMath(raw);
    assert.ok(text.includes("Before $x^2$ after"));
    assert.ok(text.includes("\n$$a^2+b^2=c^2$$\n"));
    assert.ok(text.includes("```"));
    assert.ok(text.includes("const x = $y$;"));

    assert.equal(
      extractCleanTextWithMath("   ", "  fallback text  "),
      "fallback text"
    );
    assert.equal(
      extractCleanTextWithMath("<script>bad()</script>", "fallback"),
      "fallback"
    );
    assert.equal(extractCleanTextWithMath("", undefined), "");
  });
});

/* -------------------------------------------------------------------------- */
/* Markdown conversion                                                        */
/* -------------------------------------------------------------------------- */

describe("markdownToNoteHtml", () => {
  it("converts headings, paragraphs, blockquotes, lists, rules and inline formatting", () => {
    const markdown = [
      "# Heading 1",
      "",
      "## Heading 2",
      "",
      "Paragraph with **bold**, *italic*, ~~strike~~, `inline code`, and [link](https://example.com).",
      "",
      "> quoted text",
      "",
      "- alpha",
      "- beta",
      "",
      "1. first",
      "2. second",
      "",
      "---",
    ].join("\n");

    const result = markdownToNoteHtml(markdown);

    assert.ok(result.html.includes("<h1>Heading 1</h1>"));
    assert.ok(result.html.includes("<h2>Heading 2</h2>"));
    assert.ok(result.html.includes("<strong>bold</strong>"));
    assert.ok(result.html.includes("<em>italic</em>"));
    assert.ok(result.html.includes("<del>strike</del>"));
    assert.ok(result.html.includes("<code>inline code</code>"));
    assert.ok(result.html.includes('<a href="https://example.com">link</a>'));
    assert.ok(result.html.includes("<blockquote><p>quoted text</p></blockquote>"));
    assert.ok(result.html.includes("<ul><li>alpha</li><li>beta</li></ul>"));
    assert.ok(result.html.includes("<ol><li>first</li><li>second</li></ol>"));
    assert.ok(result.html.includes("<hr/>"));
  });

  it("converts fenced code blocks, HTML-escapes content, and protects $ from math detection", () => {
    const markdown = [
      "Before",
      "",
      "```js",
      "const x = $E = mc^2$; // <tag> & stuff",
      "```",
      "",
      "After",
    ].join("\n");

    const result = markdownToNoteHtml(markdown);

    assert.ok(
      result.html.includes(
        "<pre><code>const x = $E = mc^2$; // &lt;tag&gt; &amp; stuff</code></pre>"
      )
    );
    assert.ok(result.html.includes("<p>Before</p>"));
    assert.ok(result.html.includes("<p>After</p>"));
    assert.equal(result.hasMath, false);
  });

  it("converts GFM pipe tables with header and body cells", () => {
    const markdown = [
      "| Name | Value |",
      "| --- | :---: |",
      "| A | 1 |",
      "| B | **2** |",
    ].join("\n");

    const result = markdownToNoteHtml(markdown);

    assert.ok(result.html.includes("<table>"));
    assert.ok(
      result.html.includes("<thead><tr><th>Name</th><th>Value</th></tr></thead>")
    );
    assert.ok(
      result.html.includes(
        "<tbody><tr><td>A</td><td>1</td></tr><tr><td>B</td><td><strong>2</strong></td></tr></tbody>"
      )
    );
    assert.ok(result.html.endsWith("</table>"));
  });

  it("converts single-line and multi-line display math blocks", () => {
    const multi = markdownToNoteHtml("$$\nE = mc^2\n$$");
    assert.equal(multi.hasMath, true);
    assert.ok(multi.html.includes('<pre class="math">$$E = mc^2$$</pre>'));

    const single = markdownToNoteHtml("$$a^2 + b^2 = c^2$$");
    assert.equal(single.hasMath, true);
    assert.ok(single.html.includes('<pre class="math">$$a^2 + b^2 = c^2$$</pre>'));
  });

  it("does not treat currency like $100 and $200 or $50 as math", () => {
    const currency = markdownToNoteHtml(
      "The price is $100 and $200 total, or just $50, maybe $100-$200."
    );
    assert.equal(currency.hasMath, false);
    assert.ok(currency.html.includes("$100 and $200"));
    assert.ok(currency.html.includes("$50"));
    assert.ok(currency.html.includes("$100-$200"));
  });

  it("recognizes real inline math and rejects whitespace-padded dollars", () => {
    const math = markdownToNoteHtml("Energy $E = mc^2$ and $x^2$ plus $a + b$.");
    assert.equal(math.hasMath, true);
    assert.ok(math.html.includes('<span class="math">$E = mc^2$</span>'));
    assert.ok(math.html.includes('<span class="math">$x^2$</span>'));

    const padded = markdownToNoteHtml("Not math: $ x$ or $x $ here.");
    assert.equal(padded.hasMath, false);
    assert.ok(padded.html.includes("$ x$"));
    assert.ok(padded.html.includes("$x $"));
  });

  it("escapes raw HTML in ordinary markdown paragraphs", () => {
    const result = markdownToNoteHtml("Use <script>alert(1)</script> & literal <tags>.");
    assert.ok(result.html.includes("&lt;script&gt;"));
    assert.ok(result.html.includes("&amp;"));
    assert.ok(!result.html.includes("<script>"));
  });
});

/* -------------------------------------------------------------------------- */
/* Payload conversion                                                         */
/* -------------------------------------------------------------------------- */

describe("convertToNoteHtml", () => {
  it("prefers rawHtml over rawMarkdown and computes preview/hash/hasMath", () => {
    const payload: CapturePayload = {
      source: "awesome-gpt",
      rawHtml: "<p>Hello <strong>world</strong></p>",
      rawMarkdown: "# Should be ignored",
    };

    const result = convertToNoteHtml(payload);

    assert.ok(result.html.includes("<strong>world</strong>"));
    assert.ok(!result.html.includes("Should be ignored"));
    assert.equal(result.previewText, "Hello world");
    assert.ok(result.previewText.length <= 80);
    assert.equal(result.contentHash, computeContentHash(result.html));
    assert.equal(result.hasMath, false);
  });

  it("falls back to rawMarkdown when rawHtml is empty or whitespace", () => {
    const payload: CapturePayload = {
      source: "selection",
      rawHtml: "   ",
      rawMarkdown: "# Title\n\nBody with $x^2$",
    };

    const result = convertToNoteHtml(payload);

    assert.ok(result.html.includes("<h1>Title</h1>"));
    assert.ok(result.html.includes("$x^2$"));
    assert.equal(result.hasMath, true);
    assert.equal(result.contentHash, computeContentHash(result.html));
  });

  it("prepends a clean source header without breaking lists or tables", () => {
    const payload: CapturePayload = {
      source: "awesome-gpt",
      sourceLabel: "Awesome GPT",
      rawMarkdown: "- one\n- two",
    };

    const result = convertToNoteHtml(payload, {
      includeSourceHeader: true,
      timestamp: "2026-01-02 03:04",
    });

    assert.ok(
      result.html.startsWith(
        "<p><strong>[AI 摘录 · Awesome GPT · 2026-01-02 03:04]</strong></p>"
      )
    );
    assert.ok(result.html.includes("<ul><li>one</li><li>two</li></ul>"));
  });

  it("truncates safely to maxLength without splitting tags", () => {
    const payload: CapturePayload = {
      source: "manual",
      rawMarkdown: "word ".repeat(500),
    };

    const result = convertToNoteHtml(payload, { maxLength: 120 });
    assert.equal(result.truncated, true);
    const rich = convertToNoteHtml({ source: "manual", rawHtml: "<p><strong>" + "x".repeat(500) + "</strong></p>" }, { maxLength: 120 });
    assert.equal(rich.truncated, true);
    assert.match(rich.html, /^<p><strong>x+<\/strong><\/p>$/);

    assert.ok(result.html.length <= 120);
    assert.ok(result.html.startsWith("<p>"));
    assert.ok(result.html.endsWith("</p>"));
    assert.ok(result.previewText.length <= 80);
  });

  it("handles empty payload content deterministically", () => {
    const payload: CapturePayload = { source: "manual" };
    const result = convertToNoteHtml(payload);

    assert.equal(result.html, "");
    assert.equal(result.previewText, "");
    assert.equal(result.hasMath, false);
    assert.match(result.contentHash, /^[0-9a-f]{16}$/);
  });
});

/* -------------------------------------------------------------------------- */
/* Binding policy                                                             */
/* -------------------------------------------------------------------------- */

describe("makeStableKey / parseStableKey", () => {
  it("round-trips libraryID and itemKey", () => {
    const key = makeStableKey(42, "ABCD1234");
    assert.equal(key, "42:ABCD1234");
    assert.deepEqual(parseStableKey(key), { libraryID: 42, itemKey: "ABCD1234" });
  });

  it("returns null for malformed stable keys", () => {
    assert.equal(parseStableKey("not-a-key"), null);
    assert.equal(parseStableKey("abc:ABCD1234"), null);
    assert.equal(parseStableKey("42:"), null);
    assert.equal(parseStableKey(":ABCD1234"), null);
    assert.equal(parseStableKey("1:2:3"), null);
    assert.equal(parseStableKey(""), null);
  });
});

describe("resolveTargetNote", () => {
  const paper = makePaper();
  const betterNotesMain = makeNote({
    itemID: 100,
    stableKey: "1:BNMAIN01",
    kind: "better-notes-main",
    title: "Better Notes Main Note",
  });
  const child = makeNote({
    itemID: 101,
    stableKey: "1:CHILD001",
    kind: "child",
    parentStableKey: "1:PAPER001",
  });

  it("1) prefers a pinned Better Notes Main Note when pinMode is enabled", () => {
    const resolution = resolveTargetNote(
      paper,
      [betterNotesMain, child],
      makeState({ pinMode: true, pinnedNoteStableKey: betterNotesMain.stableKey })
    );

    assert.equal(resolution.reason, "pinned");
    assert.equal(resolution.selectedNote?.stableKey, betterNotesMain.stableKey);
    assert.equal(resolution.staleBindingCleared, false);
    assert.equal(resolution.needsCreation, false);
  });

  it("ignores the pinned key when pinMode is disabled", () => {
    const resolution = resolveTargetNote(
      paper,
      [betterNotesMain, child],
      makeState({
        pinMode: false,
        pinnedNoteStableKey: betterNotesMain.stableKey,
      })
    );

    assert.equal(resolution.reason, "single-child");
    assert.equal(resolution.selectedNote?.stableKey, child.stableKey);
  });

  it("2) resolves a remembered per-paper binding", () => {
    const remembered = makeNote({
      itemID: 102,
      stableKey: "1:REMEM001",
      kind: "standalone",
    });
    const resolution = resolveTargetNote(
      paper,
      [remembered, child],
      makeState({
        perPaperBindings: { "1:PAPER001": remembered.stableKey },
      })
    );

    assert.equal(resolution.reason, "remembered");
    assert.equal(resolution.selectedNote?.stableKey, remembered.stableKey);
    assert.equal(resolution.staleBindingCleared, false);
    assert.equal(resolution.needsCreation, false);
  });

  it("clears a stale deleted binding and falls through to the next candidate", () => {
    const resolution = resolveTargetNote(
      paper,
      [child],
      makeState({
        perPaperBindings: { "1:PAPER001": "1:GONE0001" },
      })
    );

    assert.equal(resolution.selectedNote?.stableKey, child.stableKey);
    assert.equal(resolution.reason, "single-child");
    assert.equal(resolution.staleBindingCleared, true);
    assert.equal(resolution.needsCreation, false);
  });

  it("clears a stale binding and falls back to Better Notes Main Note when there are no children", () => {
    const resolution = resolveTargetNote(
      paper,
      [betterNotesMain],
      makeState({
        perPaperBindings: { "1:PAPER001": "1:GONE0001" },
      })
    );

    assert.equal(resolution.reason, "better-notes-main");
    assert.equal(resolution.selectedNote?.stableKey, betterNotesMain.stableKey);
    assert.equal(resolution.staleBindingCleared, true);
    assert.equal(resolution.needsCreation, false);
  });

  it("3) selects the single child note of the paper", () => {
    const resolution = resolveTargetNote(paper, [child, betterNotesMain], makeState());

    assert.equal(resolution.reason, "single-child");
    assert.equal(resolution.selectedNote?.stableKey, child.stableKey);
    assert.equal(resolution.staleBindingCleared, false);
    assert.equal(resolution.needsCreation, false);
  });

  it("picks the most recently modified child when multiple child notes exist", () => {
    const older = makeNote({
      itemID: 201,
      stableKey: "1:CHILD001",
      kind: "child",
      parentStableKey: "1:PAPER001",
      dateModified: "2024-01-01T10:00:00Z",
    });
    const newest = makeNote({
      itemID: 202,
      stableKey: "1:CHILD002",
      kind: "child",
      parentStableKey: "1:PAPER001",
      dateModified: "2024-03-01T10:00:00Z",
    });
    const middle = makeNote({
      itemID: 203,
      stableKey: "1:CHILD003",
      kind: "child",
      parentStableKey: "1:PAPER001",
      dateModified: "2024-02-01T10:00:00Z",
    });

    const resolution = resolveTargetNote(
      paper,
      [older, newest, middle, betterNotesMain],
      makeState()
    );

    assert.equal(resolution.reason, "latest-child");
    assert.equal(resolution.selectedNote?.stableKey, newest.stableKey);
    assert.equal(resolution.staleBindingCleared, false);
    assert.equal(resolution.needsCreation, false);
  });

  it("4) falls back to Better Notes Main Note when the paper has zero child notes", () => {
    const unrelated = makeNote({
      itemID: 301,
      stableKey: "1:OTHER001",
      kind: "child",
      parentStableKey: "1:OTHERPR1",
    });

    const resolution = resolveTargetNote(
      paper,
      [unrelated, betterNotesMain],
      makeState()
    );

    assert.equal(resolution.reason, "better-notes-main");
    assert.equal(resolution.selectedNote?.stableKey, betterNotesMain.stableKey);
    assert.equal(resolution.staleBindingCleared, false);
    assert.equal(resolution.needsCreation, false);
  });

  it("5) returns none and needsCreation=true when editable paper has no child or BN main note", () => {
    const resolution = resolveTargetNote(paper, [], makeState());

    assert.equal(resolution.reason, "none");
    assert.equal(resolution.selectedNote, null);
    assert.equal(resolution.staleBindingCleared, false);
    assert.equal(resolution.needsCreation, true);
  });

  it("5b) does not request creation when the paper is not editable", () => {
    const resolution = resolveTargetNote(
      makePaper({ editable: false }),
      [],
      makeState()
    );

    assert.equal(resolution.reason, "none");
    assert.equal(resolution.selectedNote, null);
    assert.equal(resolution.needsCreation, false);
  });

  it("handles missing pinned/remembered notes and null paper safely", () => {
    const pinnedMissing = resolveTargetNote(
      paper,
      [child],
      makeState({ pinMode: true, pinnedNoteStableKey: "1:MISSING1" })
    );
    assert.equal(pinnedMissing.reason, "single-child");
    assert.equal(pinnedMissing.selectedNote?.stableKey, child.stableKey);

    const noPaperNoMain = resolveTargetNote(null, [], makeState());
    assert.equal(noPaperNoMain.reason, "none");
    assert.equal(noPaperNoMain.selectedNote, null);
    assert.equal(noPaperNoMain.needsCreation, false);

    const noPaperWithMain = resolveTargetNote(null, [betterNotesMain], makeState());
    assert.equal(noPaperWithMain.reason, "better-notes-main");
    assert.equal(noPaperWithMain.selectedNote?.stableKey, betterNotesMain.stableKey);
  });
});

/* -------------------------------------------------------------------------- */
/* Idempotency guard                                                          */
/* -------------------------------------------------------------------------- */

describe("IdempotencyGuard", () => {
  const noteA = "1:CHILD001";
  const noteB = "1:CHILD002";

  it("blocks duplicate note+hash pairs within the 5s window", () => {
    const guard = new IdempotencyGuard(5000);

    assert.equal(guard.isDuplicate(noteA, "hash-1", 1000), false);
    guard.record(noteA, "hash-1", 1000);

    assert.equal(guard.isDuplicate(noteA, "hash-1", 1000), true);
    assert.equal(guard.isDuplicate(noteA, "hash-1", 4000), true);
    assert.equal(guard.isDuplicate(noteA, "hash-1", 5999), true);
  });

  it("allows the same content after the window expires, for a different hash, or for a different note", () => {
    const guard = new IdempotencyGuard(5000);
    guard.record(noteA, "hash-1", 1000);

    assert.equal(guard.isDuplicate(noteA, "hash-1", 6001), false);
    assert.equal(guard.isDuplicate(noteA, "hash-2", 2000), false);
    assert.equal(guard.isDuplicate(noteB, "hash-1", 2000), false);
  });

  it("refreshes timestamp on re-record and clears all state with clear()", () => {
    const guard = new IdempotencyGuard(5000);
    guard.record(noteA, "hash-1", 1000);
    guard.record(noteA, "hash-1", 5000);

    assert.equal(guard.isDuplicate(noteA, "hash-1", 9000), true);
    assert.equal(guard.isDuplicate(noteA, "hash-1", 10001), false);

    guard.clear();
    assert.equal(guard.isDuplicate(noteA, "hash-1", 9001), false);
    assert.equal(guard.isDuplicate(noteB, "hash-1", 9001), false);
  });
});
